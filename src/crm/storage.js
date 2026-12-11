"use strict";
const copy = value => JSON.parse(JSON.stringify(value));

const {
  COLLECTION:revisionCollection,
  ID:revisionId,
  touchesProtectedDependencies,
  readDependencyRevision,
  prepareCoordinatedWrites
}=require("./dependencyRevision");

const {
  prepareAuthenticationWrites
}=require("./authenticationGenerationWrites");

const {
  COLLECTION:authenticationGenerationCollection
}=require("./authenticationGeneration");

const {
  prepareAuthenticationGenerationGuard
}=require("./authenticationGenerationGuard");

const {
  operationalCoordinationOptions
}=require("./operationalCoordination");

const {
  retentionFields,
  retentionUpdateMask
}=require("./prospectRetention");

class StoreConflict extends Error {
  constructor(message = "Concurrent modification") {
    super(message);
    this.name = "StoreConflict";
  }
}


// Validate the entire batch before applying any write.
function validateCommit(writes) {
  if (!Array.isArray(writes) ||
      writes.length < 1 || writes.length > 100) {
    throw new Error("Invalid atomic write batch");
  }

  const seen = new Set();

  return writes.map(write => {
    if (!write ||
        !["create", "replace", "delete", "assertAbsent", "assertVersion"].includes(write.operation) ||
        typeof write.collection !== "string" ||
        typeof write.id !== "string" ||
        !/^[a-z][a-z0-9-]{2,40}$/.test(write.collection) ||
        !/^[a-zA-Z0-9_-]{8,120}$/.test(write.id) ||
        (["create","replace"].includes(write.operation) &&
         (
           !write.value ||
           typeof write.value !== "object" ||
           Array.isArray(write.value)
         )) ||
        (["delete","assertAbsent","assertVersion"].includes(write.operation) &&
         Object.hasOwn(write,"value")) ||
        (write.operation==="assertAbsent" &&
         Object.hasOwn(write,"expectedVersion"))) {
      throw new Error("Invalid atomic write");
    }

    if (["replace","delete","assertVersion"].includes(write.operation) &&
        (typeof write.expectedVersion !== "string" ||
         !write.expectedVersion)) {
      throw new StoreConflict();
    }

    const key = write.collection + "/" + write.id;

    if (seen.has(key)) {
      throw new Error("Duplicate document in atomic batch");
    }

    seen.add(key);

    return ["delete","assertAbsent","assertVersion"].includes(write.operation)
      ? {...write}
      : {...write, value: copy(write.value)};
  });
}

const MAX_DEPENDENCY_COMMIT_ATTEMPTS=3;

async function commitWithDependencyRetry(
  store,writes,options,attemptCommit
){
  const validated=validateCommit(writes);

  const eligible=
    store.dependencyCoordination===true &&
    Reflect.ownKeys(options).length===0 &&
    touchesProtectedDependencies(validated);

  for(let attempt=1; ; attempt++){
    let rejectedRevisionWrite=null;

    try{
      return await attemptCommit(
        validated,
        options,
        operations=>{
          rejectedRevisionWrite=operations.find(write=>
            write.collection===revisionCollection &&
            write.id===revisionId
          ) || null;
        }
      );
    }catch(error){
      if(!eligible ||
         !(error instanceof StoreConflict) ||
         !rejectedRevisionWrite ||
         attempt>=MAX_DEPENDENCY_COMMIT_ATTEMPTS){
        throw error;
      }

      // Retry only after a definitive atomic rejection
      // and observed dependency revision movement.
      const current=await readDependencyRevision(store);

      const revisionChanged=
        rejectedRevisionWrite.operation==="create"
          ?current!==null
          :current!==null &&
           current.version!==rejectedRevisionWrite.expectedVersion;

      if(!revisionChanged){
        throw error;
      }

      // Never update application-supplied versions or
      // absence assertions. Reprepare only storage guards.
      await new Promise(resolve=>
        setTimeout(resolve,10*attempt)
      );
    }
  }
}

// Only for unit tests and local demonstrations. Never use in production.
class MemoryStore {
  constructor({dependencyCoordination=false,
    authenticationGenerationCoordination=false,
    scope=""}={}) {
    this.scope=scope;
    this.authenticationGenerationCoordination=
      authenticationGenerationCoordination===true;
    this.rows = new Map();
    this.dependencyCoordination=dependencyCoordination===true;
  }
  key(collection, id) { return collection + "/" + id; }
  async get(collection, id) {
    const row = this.rows.get(this.key(collection, id));
    return row ? { value: copy(row.value), version: String(row.version) } : null;
  }
  async create(collection, id, value) {
    if(collection===revisionCollection && id===revisionId){
      throw Error("Dependency revision is storage-managed");
    }
    if(this.authenticationGenerationCoordination &&
       collection===authenticationGenerationCollection){
      throw Error("Authentication generations are storage-managed");
    }
    if((this.dependencyCoordination &&
        touchesProtectedDependencies([{collection,operation:"create"}])) ||
       (this.authenticationGenerationCoordination &&
        collection==="contacts")){
      try{
        await this.commit([{
          operation:"create",collection,id,value
        }]);
        return true;
      }catch(error){
        if(error instanceof StoreConflict){
          if(await this.get(collection,id)) return false;
        }
        throw error;
      }
    }
    const key = this.key(collection, id);
    if (this.rows.has(key)) return false;
    this.rows.set(key, { value: copy(value), version: 1 });
    return true;
  }
  async replace(collection, id, value, expectedVersion) {
    if(collection===revisionCollection && id===revisionId){
      throw Error("Dependency revision is storage-managed");
    }
    if(this.authenticationGenerationCoordination &&
       collection===authenticationGenerationCollection){
      throw Error("Authentication generations are storage-managed");
    }
    if((this.dependencyCoordination &&
        touchesProtectedDependencies([{collection,operation:"replace"}])) ||
       (this.authenticationGenerationCoordination &&
        collection==="contacts")){
      await this.commit([{
        operation:"replace",collection,id,value,
        expectedVersion:String(expectedVersion || "")
      }]);
      return;
    }
    const key = this.key(collection, id);
    const current = this.rows.get(key);
    if (!current || String(current.version) !== String(expectedVersion)) throw new StoreConflict();
    this.rows.set(key, { value: copy(value), version: current.version + 1 });
  }

  async commit(writes,options={}) {
    return commitWithDependencyRetry(
      this,writes,options,
      (validated,settings,markRejected)=>
        this.commitOnce(validated,settings,markRejected)
    );
  }

  async commitOnce(validated,options,markRejected) {
    const authenticationWrites=await prepareAuthenticationWrites(
      this,validated,StoreConflict
    );
    const guarded=await prepareAuthenticationGenerationGuard(
      this,authenticationWrites,options,StoreConflict
    );
    const coordinated=await prepareCoordinatedWrites(
      this,guarded,options,StoreConflict
    );
    const operations=validateCommit(coordinated);
    const prepared = [];

    // Do not yield between checking and applying the batch.
    for (const write of operations) {
      const key = this.key(write.collection, write.id);
      const current = this.rows.get(key);

      if (["create","assertAbsent"].includes(
        write.operation
      ) && current) {
        if(write.collection===revisionCollection &&
           write.id===revisionId){
          markRejected(operations);
        }

        throw new StoreConflict();
      }

      if (["replace","delete","assertVersion"].includes(write.operation) &&
          (!current ||
           String(current.version) !== write.expectedVersion)) {
        if(write.collection===revisionCollection &&
           write.id===revisionId){
          markRejected(operations);
        }

        throw new StoreConflict();
      }

      // Absence assertions do not create or modify records.
      if(write.operation==="assertAbsent" ||
         write.operation==="assertVersion"){
        continue;
      }

      prepared.push([
        key,
        write.operation==="delete"
          ? null
          : {
              value: write.value,
              version: current ? current.version + 1 : 1
            }
      ]);
    }

    for (const [key, row] of prepared) {
      if(row===null){
        this.rows.delete(key);
      }else{
        this.rows.set(key, row);
      }
    }
  }

  async list(collection, limit = 200) {
    return [...this.rows.entries()]
      .filter(([key]) => key.startsWith(collection + "/"))
      .slice(0, limit)
      .map(([, row]) => copy(row.value));
  }
}

// Firestore REST uses the Cloud Run service account via the metadata server.
// Documents store one JSON payload to avoid implicit schema migration surprises.
class FirestoreStore {
  constructor({ projectId, scope, databaseId = "(default)", emulatorHost = "", fetchFn = globalThis.fetch, dependencyCoordination = false,
    authenticationGenerationCoordination = false }) {
    if (typeof fetchFn !== "function") throw new Error("Firestore requires Node.js 18 or newer");
    if (!/^[a-z0-9-]{5,63}$/.test(projectId || "")) throw new Error("Invalid project");
    if (!/^[a-z0-9-]{2,40}$/.test(scope || "")) throw new Error("Invalid CRM scope");
    // Reject unsafe and empty names before constructing a Firestore request URL.
    if (databaseId !== "(default)" &&
        (typeof databaseId !== "string" ||
         !/^[a-z][a-z0-9-]{2,60}[a-z0-9]$/.test(databaseId))) {
      throw new Error("Invalid Firestore database ID");
    }
    this.dependencyCoordination=dependencyCoordination===true;
    this.scope=scope;
    this.authenticationGenerationCoordination=
      authenticationGenerationCoordination===true;
    this.databaseId = databaseId;
    this.fetchFn = fetchFn;
    this.token = null;
    this.tokenUntil = 0;
    this.base = (emulatorHost ? "http://" + emulatorHost : "https://firestore.googleapis.com") +
      "/v1/projects/" + projectId + "/databases/" + databaseId + "/documents/scopes/" + scope;
    this.emulator = Boolean(emulatorHost);
  }
  async bearer() {
    if (this.emulator) return "";
    if (this.token && Date.now() < this.tokenUntil) return this.token;
    const response = await this.fetchFn(
      "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token",
      { headers: { "Metadata-Flavor": "Google" } }
    );
    if (!response.ok) throw new Error("Cloud Run credentials unavailable");
    const data = await response.json();
    this.token = data.access_token;
    this.tokenUntil = Date.now() + Math.max(60, (data.expires_in || 3600) - 120) * 1000;
    return this.token;
  }
  path(collection, id = "") {
    if (!/^[a-z][a-z0-9-]{2,40}$/.test(collection) ||
        (id && !/^[a-zA-Z0-9_-]{8,120}$/.test(id))) throw new Error("Invalid document path");
    return this.base + "/" + collection + (id ? "/" + id : "");
  }
  async request(method, url, body) {
    const token = await this.bearer();
    const response = await this.fetchFn(url, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {})
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    if (response.status === 404) return { missing: true };
    if (response.status === 409 || response.status === 412) throw new StoreConflict();
    if (response.status === 400 &&
        url.endsWith("/documents:commit")) {
      const details = await response.json().catch(() => null);

      if (["FAILED_PRECONDITION", "ABORTED", "ALREADY_EXISTS"]
          .includes(details?.error?.status)) {
        throw new StoreConflict();
      }

      throw new Error("Firestore atomic commit failed with 400");
    }
    if (!response.ok) throw new Error("Firestore " + method + " failed with " + response.status);
    return response.json();
  }
  decode(doc) {
    if (!doc || !doc.fields || !doc.fields.payload) throw new Error("Invalid CRM document");
    return { value: JSON.parse(doc.fields.payload.stringValue), version: doc.updateTime };
  }
  encode(value, collection) {
    return {
      fields:{
        payload:{
          stringValue:JSON.stringify(value)
        },
        ...retentionFields(collection,value)
      }
    };
  }
  async get(collection, id) {
    const doc = await this.request("GET", this.path(collection, id));
    return doc.missing ? null : this.decode(doc);
  }
  async create(collection, id, value) {
    if(collection===revisionCollection && id===revisionId){
      throw Error("Dependency revision is storage-managed");
    }
    if(this.authenticationGenerationCoordination &&
       collection===authenticationGenerationCollection){
      throw Error("Authentication generations are storage-managed");
    }
    if((this.dependencyCoordination &&
        touchesProtectedDependencies([{collection,operation:"create"}])) ||
       (this.authenticationGenerationCoordination &&
        collection==="contacts")){
      try{
        await this.commit([{
          operation:"create",collection,id,value
        }]);
        return true;
      }catch(error){
        if(error instanceof StoreConflict){
          if(await this.get(collection,id)) return false;
        }
        throw error;
      }
    }
    try {
      await this.request("POST", this.path(collection) + "?documentId=" + encodeURIComponent(id), this.encode(value,collection));
      return true;
    } catch (error) {
      if (error instanceof StoreConflict) return false;
      throw error;
    }
  }
  async replace(collection, id, value, expectedVersion) {
    if(collection===revisionCollection && id===revisionId){
      throw Error("Dependency revision is storage-managed");
    }
    if(this.authenticationGenerationCoordination &&
       collection===authenticationGenerationCollection){
      throw Error("Authentication generations are storage-managed");
    }
    if((this.dependencyCoordination &&
        touchesProtectedDependencies([{collection,operation:"replace"}])) ||
       (this.authenticationGenerationCoordination &&
        collection==="contacts")){
      await this.commit([{
        operation:"replace",collection,id,value,
        expectedVersion:String(expectedVersion || "")
      }]);
      return;
    }
    if (!expectedVersion) throw new StoreConflict();
    const mask=retentionUpdateMask(collection)
      .map(field=>
        "updateMask.fieldPaths="+encodeURIComponent(field)
      )
      .join("&");

    const url = this.path(collection,id)+"?"+mask+
      "&currentDocument.updateTime="+
      encodeURIComponent(expectedVersion);

    const result=await this.request(
      "PATCH",url,this.encode(value,collection)
    );
    if (result.missing) throw new StoreConflict();
  }

  async commit(writes,options={}) {
    return commitWithDependencyRetry(
      this,writes,options,
      (validated,settings,markRejected)=>
        this.commitOnce(validated,settings,markRejected)
    );
  }

  async commitOnce(validated,options,markRejected) {
    const authenticationWrites=await prepareAuthenticationWrites(
      this,validated,StoreConflict
    );
    const guarded=await prepareAuthenticationGenerationGuard(
      this,authenticationWrites,options,StoreConflict
    );
    const coordinated=await prepareCoordinatedWrites(
      this,guarded,options,StoreConflict
    );
    const operations=validateCommit(coordinated);

    const encoded = operations.map(write => {
      const path = this.path(write.collection, write.id);
      const name = path.split("/v1/")[1];

      const currentDocument =
        ["create","assertAbsent"].includes(write.operation)
        ? {exists: false}
        : {updateTime: write.expectedVersion};

      if(write.operation==="assertVersion"){
        return {
          verify:name,
          currentDocument
        };
      }

      if(["delete","assertAbsent"].includes(write.operation)){
        return {
          delete:name,
          currentDocument
        };
      }

      return {
        update: {
          name,
          ...this.encode(
            write.value,write.collection
          )
        },
        ...(write.operation === "replace"
          ? {
              updateMask:{
                fieldPaths:retentionUpdateMask(
                  write.collection
                )
              }
            }
          : {}),
        currentDocument
      };
    });

    const endpoint =
      this.base.split("/documents/scopes/")[0] +
      "/documents:commit";

    let result;

    try{
      result=await this.request(
        "POST",endpoint,{writes:encoded}
      );
    }catch(error){
      if(error instanceof StoreConflict){
        markRejected(operations);
      }

      throw error;
    }

    if (result.missing) {
      throw new StoreConflict();
    }

    return result;
  }

  async list(collection, limit = 200) {
    const records = [];
    let nextToken = "";
    do {
      const remaining = Math.min(limit - records.length, 100);
      const url = this.path(collection) + "?pageSize=" + remaining +
        (nextToken ? "&pageToken=" + encodeURIComponent(nextToken) : "");
      const result = await this.request("GET", url);
      if (result.missing) return records;
      for (const doc of result.documents || []) records.push(this.decode(doc).value);
      nextToken = result.nextPageToken || "";
    } while (nextToken && records.length < limit);
    return records;
  }
}

function makeStore(env = process.env) {
  const coordination=operationalCoordinationOptions(env);
  if (env.CRM_BACKEND === "memory") {
    if (env.NODE_ENV === "production") throw new Error("In-memory CRM forbidden in production");
    return new MemoryStore();
  }
  if (env.CRM_BACKEND === "firestore") {
    return new FirestoreStore({
      projectId: env.GOOGLE_CLOUD_PROJECT || env.GCP_PROJECT || "altruistic-platform",
      scope: env.CRM_SCOPE || "rental-mvp",
      // Preserve (default) for existing clients; reject explicitly invalid IDs.
      databaseId: env.CRM_DATABASE === undefined ? "(default)" : env.CRM_DATABASE,
      emulatorHost: env.FIRESTORE_EMULATOR_HOST || "",
      ...coordination
    });
  }
  return null;
}

module.exports = { FirestoreStore, MemoryStore, StoreConflict, makeStore };
