"use strict";

const {
  FirestoreStore,
  StoreConflict
}=require("./storage");

const {
  EXPIRING_COLLECTIONS,
  PENDING_AUTH_FIELD,
  retentionManaged,
  retentionFields,
  retentionMetadataMask
}=require("./prospectRetention");

const PROJECT="altruistic-platform";

const AUTH_COLLECTION="prospect-auth-requests";

const TARGETS=Object.freeze({
  "rental-staging":"rental-email-staging",
  "rental-live":"rental-leads-prod"
});

const PREFIXES=Object.freeze({
  "prospect-auth-requests":/^par_[a-f0-9]{64}$/,
  "prospect-auth-limits":/^pal_[a-f0-9]{64}$/,
  "returnlinks":/^rl_[a-f0-9]{64}$/,
  "prospectsessions":/^ps_[a-f0-9]{64}$/,
  "prospectconversations":/^pc_[a-f0-9]{64}$/,
  "prospect-memory":/^pm_[a-f0-9]{64}$/
});

function authorize(store,scope){

  if(!(store instanceof FirestoreStore) ||
     store.emulator ||
     !Object.hasOwn(TARGETS,scope) ||
     store.databaseId!==TARGETS[scope] ||
     store.base!==
       "https://firestore.googleapis.com/v1/projects/"+
       PROJECT+"/databases/"+TARGETS[scope]+
       "/documents/scopes/"+scope){

    throw Error("Retention maintenance target unavailable");

  }

}

function validLimit(value,max){

  if(!Number.isInteger(value) ||
     value<1 ||
     value>max){

    throw Error("Invalid maintenance limit");

  }

  return value;
}


// Support explicit timezone-qualified historical
// timestamps without changing modern write validation.
function normalizeLegacyTimestamp(value){

  if(typeof value!=="string"){
    return null;
  }

  const match=value.match(
    /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/
  );

  if(!match){
    return null;
  }

  const [,calendar,fraction="",zone]=match;

  // Validate the calendar before applying its offset.
  const local=calendar+".000Z";

  const localMs=Date.parse(local);

  if(!Number.isFinite(localMs) ||
     new Date(localMs).toISOString()!==local){
    return null;
  }

  let offsetMinutes=0;

  if(zone!=="Z"){

    const hours=Number(zone.slice(1,3));
    const minutes=Number(zone.slice(4,6));

    if(hours>23 || minutes>59){
      return null;
    }

    offsetMinutes=
      (hours*60+minutes)*
      (zone[0]==="-"?-1:1);

  }

  const nanos=Number(
    fraction.padEnd(9,"0")
  );

  const milliseconds=Math.ceil(
    nanos/1000000
  );

  const instant=
    localMs-offsetMinutes*60000+
    milliseconds;

  const parsed=Date.parse(value);

  if(!Number.isFinite(parsed) ||
     !Number.isFinite(instant) ||
     instant<parsed ||
     instant-parsed>1){
    return null;
  }

  const normalized=new Date(
    instant
  ).toISOString();

  if(!/^\d{4}-/.test(normalized)){
    return null;
  }

  return normalized;

}

function migrationRetentionFields(
  collection,value,now
){

  try{

    return retentionFields(
      collection,value
    );

  }catch(error){

    if(collection!=="returnlinks" ||
       Object.hasOwn(value,"identityEpoch") ||
       Object.hasOwn(value,"sessionEpoch") ||
       !/^c_[a-f0-9]{40}$/.test(
         value.contactId || ""
       ) ||
       !/^e_[a-f0-9]{40}$/.test(
         value.engagementId || ""
       )){

      throw error;

    }

    const expires=normalizeLegacyTimestamp(
      value.expiresAt
    );

    const consumed=normalizeLegacyTimestamp(
      value.consumedAt
    );

    if(!expires ||
       !consumed ||
       Date.parse(expires)>now ||
       Date.parse(consumed)>now){

      throw error;

    }

    return retentionFields(
      collection,{
        ...value,
        expiresAt:expires
      }
    );

  }

}

function inspectDocument(
  store,scope,collection,doc,now
){

  authorize(store,scope);

  if(!retentionManaged(collection)){
    throw Error("Collection is not retention managed");
  }

  const expectedPrefix=
    store.path(collection)
      .split("/v1/")[1]+"/";

  if(typeof doc?.name!=="string" ||
     !doc.name.startsWith(expectedPrefix) ||
     typeof doc.updateTime!=="string" ||
     !doc.updateTime){

    throw Error("Invalid maintenance document");
  }

  const id=doc.name.slice(
    expectedPrefix.length
  );

  if(!PREFIXES[collection].test(id)){
    throw Error("Invalid retention record identity");
  }

  const row=store.decode(doc);

  const value=row.value;

  if(value.id!==id ||
     (value.scope!==undefined &&
      value.scope!==scope)){

    throw Error("Retention record ownership mismatch");

  }

  if([
    "prospect-auth-requests",
    "prospect-auth-limits"
  ].includes(collection) &&
     value.scope!==scope){

    throw Error("Retention scope required");

  }

  if(collection===AUTH_COLLECTION &&
     value.schemaVersion!==1){

    throw Error("Unsupported authentication request schema");

  }

  const expectedFields=migrationRetentionFields(
    collection,value,now
  );

  return {
    id,
    value,
    version:row.version,
    actualFields:doc.fields,
    expectedFields
  };

}

function metadataMatches(
  collection,actual,expected
){

  return retentionMetadataMask(collection)
    .every(field=>{

      if(!Object.hasOwn(expected,field)){
        return !Object.hasOwn(actual,field);
      }

      const actualTimestamp=
        actual[field]?.timestampValue;

      const expectedTimestamp=
        expected[field]?.timestampValue;

      return typeof actualTimestamp==="string" &&
        Number.isFinite(Date.parse(actualTimestamp)) &&
        Date.parse(actualTimestamp)===
          Date.parse(expectedTimestamp);

    });

}

function expiredPending(value,now){

  return value.status==="pending" &&
    (
      Date.parse(value.expiresAt)<=now ||
      Date.parse(value.createdAt)>now
    );

}

function scrubExpiredRequest(value,now){

  return {
    id:value.id,
    scope:value.scope,
    schemaVersion:1,
    status:"expired",
    createdAt:value.createdAt,
    expiresAt:value.expiresAt,
    deleteAfter:value.deleteAfter,
    processedAt:new Date(now).toISOString()
  };

}

async function updateMetadata(
  store,collection,row
){

  const mask=retentionMetadataMask(collection)
    .map(field=>
      "updateMask.fieldPaths="+
      encodeURIComponent(field)
    )
    .join("&");

  const url=store.path(collection,row.id)+
    "?"+mask+
    "&currentDocument.updateTime="+
    encodeURIComponent(row.version);

  const result=await store.request(
    "PATCH",
    url,
    {fields:row.expectedFields}
  );

  if(result.missing){
    throw new StoreConflict();
  }

}

function summary(){

  return {
    inspected:0,
    unchanged:0,
    metadataRequired:0,
    metadataUpdated:0,
    scrubRequired:0,
    scrubbed:0,
    conflicts:0,
    invalid:0
  };

}

async function maintainDocument(
  store,scope,collection,doc,report,{
    apply,now
  }
){

  report.inspected++;

  let row;

  try{

    row=inspectDocument(
      store,scope,collection,doc,now
    );

  }catch(_){

    report.invalid++;
    return;

  }

  try{

    if(collection===AUTH_COLLECTION &&
       expiredPending(row.value,now)){

      report.scrubRequired++;

      if(apply){

        await store.commit([{
          operation:"replace",
          collection,
          id:row.id,
          expectedVersion:row.version,
          value:scrubExpiredRequest(
            row.value,now
          )
        }]);

        report.scrubbed++;

      }

      return;

    }

    if(metadataMatches(
      collection,
      row.actualFields,
      row.expectedFields
    )){

      report.unchanged++;
      return;

    }

    report.metadataRequired++;

    if(apply){

      await updateMetadata(
        store,collection,row
      );

      report.metadataUpdated++;

    }

  }catch(error){

    if(error instanceof StoreConflict){

      report.conflicts++;
      return;

    }

    throw error;

  }

}

// A bounded migration batch for exactly one allowlisted
// collection. Continuation tokens are returned to the
// caller rather than silently dropping remaining records.
async function migrateRetentionPage(
  store,scope,{
    collection,
    pageToken="",
    pageSize=100,
    apply=false,
    now=Date.now()
  }={}
){

  authorize(store,scope);

  if(!retentionManaged(collection) ||
     typeof apply!=="boolean" ||
     !Number.isSafeInteger(now) ||
     now<0 ||
     typeof pageToken!=="string" ||
     pageToken.length>10000){

    throw Error("Invalid retention migration request");

  }

  validLimit(pageSize,100);

  const url=store.path(collection)+
    "?pageSize="+pageSize+
    "&orderBy="+encodeURIComponent("__name__ asc")+
    (pageToken
      ?"&pageToken="+encodeURIComponent(pageToken)
      :"");

  const result=await store.request(
    "GET",url
  );

  const docs=result.documents || [];

  if(!Array.isArray(docs) ||
     docs.length>pageSize){

    throw Error("Unexpected migration page");

  }

  const report=summary();

  for(const doc of docs){

    await maintainDocument(
      store,scope,collection,doc,report,
      {apply,now}
    );

  }

  const nextPageToken=
    result.nextPageToken || "";

  if(typeof nextPageToken!=="string" ||
     nextPageToken.length>10000 ||
     (pageToken &&
      pageToken===nextPageToken)){

    throw Error("Invalid migration continuation");

  }

  return {
    collection,
    apply,
    ...report,
    complete:!nextPageToken,
    nextPageToken
  };

}

// The native expiration index excludes completed
// requests. Oldest expired requests are processed first.
async function cleanupExpiredAuthRequests(
  store,scope,{
    limit=100,
    apply=false,
    now=Date.now()
  }={}
){

  authorize(store,scope);

  validLimit(limit,100);

  if(typeof apply!=="boolean" ||
     !Number.isSafeInteger(now) ||
     now<0){

    throw Error("Invalid authentication cleanup request");

  }

  const endpoint=
    store.base+":runQuery";

  const result=await store.request(
    "POST",endpoint,{
      structuredQuery:{
        from:[{
          collectionId:AUTH_COLLECTION,
          allDescendants:false
        }],
        where:{
          fieldFilter:{
            field:{
              fieldPath:PENDING_AUTH_FIELD
            },
            op:"LESS_THAN_OR_EQUAL",
            value:{
              timestampValue:
                new Date(now).toISOString()
            }
          }
        },
        orderBy:[{
          field:{
            fieldPath:PENDING_AUTH_FIELD
          },
          direction:"ASCENDING"
        }],
        limit
      }
    }
  );

  if(!Array.isArray(result)){

    throw Error("Invalid authentication cleanup result");

  }

  const docs=result
    .filter(row=>row.document)
    .map(row=>row.document);

  if(docs.length>limit){

    throw Error("Authentication cleanup limit exceeded");

  }

  const report=summary();

  for(const doc of docs){

    await maintainDocument(
      store,scope,
      AUTH_COLLECTION,doc,report,
      {apply,now}
    );

  }

  return {
    apply,
    ...report,
    limitReached:docs.length===limit
  };

}

module.exports={
  EXPIRING_COLLECTIONS,
  migrateRetentionPage,
  cleanupExpiredAuthRequests
};
