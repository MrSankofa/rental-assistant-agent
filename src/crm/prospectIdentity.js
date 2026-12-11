"use strict";

const {
  identitySuspended
}=require("./contactIdentitySuspension");
const crypto = require("crypto");
const { StoreConflict } = require("./storage");

// Emailed tour links remain usable across a reasonable reading window.
// A redeemed link is still single-use; authenticated sessions stay short lived.
const LINK_TTL_MS = 48 * 60 * 60 * 1000;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const fail = (status, message) => Object.assign(new Error(message), { status });
const token = () => crypto.randomBytes(32).toString("base64url");
const iso = time => new Date(time).toISOString();
const nowMs = clock => {
  const n = Number(clock());
  if (!Number.isFinite(n)) throw Error("Invalid clock");
  return n;
};
const isToken = value => typeof value === "string" && /^[A-Za-z0-9_-]{40,100}$/.test(value);

// Token bytes are returned only to trusted mail/HTTP orchestration.
// They must never be placed in CRM records, logs, or public responses.
async function issueReturnLink(store, { contactId, engagementId, email }, {
  clock = Date.now,
  ttlMs = LINK_TTL_MS,
  requestCreatedAt,
  requestAuthenticationGeneration
} = {}) {
  if (!Number.isInteger(ttlMs) ||
      ttlMs < 60000 ||
      ttlMs > LINK_TTL_MS) {
    throw fail(400, "Invalid link lifetime");
  }
  if (!/^c_[0-9a-f]{40}$/.test(contactId || "") ||
      !/^e_[0-9a-f]{40}$/.test(engagementId || "") ||
      typeof email !== "string") throw fail(400, "Invalid identity reference");
  const contact = await store.get("contacts", contactId);
  const engagement = await store.get("engagements", engagementId);
  if (!contact || !engagement ||
      contact.value.archivedAt ||
      identitySuspended(contact.value,"email") ||
      engagement.value.archivedAt ||
      engagement.value.supersededBy ||
      contact.value.email?.toLowerCase() !== email.trim().toLowerCase() ||
      engagement.value.contactId !== contactId ||
      engagement.value.domain !== "rental") throw fail(404, "Identity not available");
  const issuedAt = nowMs(clock);

  // Queued authentication must not cross a later
  // administrative identity eligibility boundary.
  if(requestCreatedAt!==undefined){
    if(!Number.isSafeInteger(requestCreatedAt) ||
       requestCreatedAt<0 ||
       requestCreatedAt>issuedAt){
      throw fail(
        400,"Invalid authentication request time"
      );
    }

    if(Object.hasOwn(
      contact.value,"authenticationNotBefore"
    )){
      const boundary=
        contact.value.authenticationNotBefore;

      if(typeof boundary!=="string" ||
         !Number.isFinite(Date.parse(boundary)) ||
         requestCreatedAt<=Date.parse(boundary)){
        throw fail(
          409,
          "Authentication request no longer current"
        );
      }
    }
  }

  const generationRequired=
    store.authenticationGenerationCoordination &&
    requestCreatedAt!==undefined;

  if(generationRequired && !requestAuthenticationGeneration){
    throw fail(409,"Authentication request generation required");
  }

  const generationOptions=generationRequired
    ?{authenticationGenerationGuard:{
      email,
      expected:requestAuthenticationGeneration
    }}
    :{};

  const raw = token();
  const id = "rl_" + digest(raw);
  const record = { id, contactId, engagementId,
    identityEpoch: contact.value.identityEpoch || null,
    sessionEpoch: engagement.value.sessionEpoch || null,
    createdAt: iso(issuedAt),
    expiresAt: iso(issuedAt + ttlMs), consumedAt: null };
  try {
    await store.commit([
      {
        operation:"replace",
        collection:"contacts",
        id:contactId,
        expectedVersion:contact.version,
        value:contact.value
      },
      {
        operation:"replace",
        collection:"engagements",
        id:engagementId,
        expectedVersion:engagement.version,
        value:{
          ...engagement.value,
          dependencyRevision:
            crypto.randomBytes(16).toString("hex")
        }
      },
      {
        operation:"create",
        collection:"returnlinks",
        id,
        value:record
      }
    ],generationOptions);
  } catch(error) {
    if(error instanceof StoreConflict)
      throw fail(409,"Prospect changed; generate a new link");
    throw error;
  }
  return { token: raw, expiresAt: record.expiresAt };
}

async function exchangeReturnLink(store, raw, { clock = Date.now } = {}) {
  if (!isToken(raw)) throw fail(401, "Invalid or expired link");
  const id = "rl_" + digest(raw);
  const row = await store.get("returnlinks", id);
  const current = nowMs(clock);
  if (!row || row.value.consumedAt ||
      !Number.isFinite(Date.parse(row.value.expiresAt)) ||
      Date.parse(row.value.expiresAt) <= current)
    throw fail(401, "Invalid or expired link");

  // Verify the linked records still agree before issuing a session.
  const contact = await store.get("contacts", row.value.contactId);
  const engagement = await store.get("engagements", row.value.engagementId);
  if (!contact || !engagement ||
      contact.value.archivedAt ||
      identitySuspended(contact.value,"email") ||
      engagement.value.archivedAt ||
      engagement.value.supersededBy ||
      (row.value.identityEpoch || null) !==
        (contact.value.identityEpoch || null) ||
      (row.value.sessionEpoch || null) !==
        (engagement.value.sessionEpoch || null) ||
      engagement.value.contactId !== row.value.contactId ||
      engagement.value.domain !== "rental") throw fail(401, "Invalid or expired link");

  const rawSession = token();
  const sessionId = "ps_" + digest(rawSession);
  const expiresAt = iso(current + SESSION_TTL_MS);

  try {
    await store.commit([
      {
        operation:"replace",
        collection:"contacts",
        id:row.value.contactId,
        expectedVersion:contact.version,
        value:contact.value
      },
      {
        operation:"replace",
        collection:"engagements",
        id:row.value.engagementId,
        expectedVersion:engagement.version,
        value:{
          ...engagement.value,
          dependencyRevision:
            crypto.randomBytes(16).toString("hex")
        }
      },
      {
        operation:"replace",
        collection:"returnlinks",
        id,
        expectedVersion:row.version,
        value:{
          ...row.value,
          consumedAt:iso(current)
        }
      },
      {
        operation:"create",
        collection:"prospectsessions",
        id:sessionId,
        value:{
          id:sessionId,
          contactId:row.value.contactId,
          engagementId:row.value.engagementId,
          identityEpoch:row.value.identityEpoch || null,
          sessionEpoch:row.value.sessionEpoch || null,
          expiresAt,
          revokedAt:null
        }
      }
    ]);
  } catch(error) {
    if(error instanceof StoreConflict)
      throw fail(401,"Invalid or expired link");
    throw error;
  }
  return { sessionToken: rawSession, expiresAt };
}

// A session is bound to ONE contact AND ONE rental engagement, never to
// an arbitrary ID passed from the browser.
async function getProspectContext(store, rawSession, { clock = Date.now } = {}) {
  if (!isToken(rawSession)) throw fail(401, "Session required");
  const sessionRow = await store.get("prospectsessions", "ps_" + digest(rawSession));
  if (!sessionRow || sessionRow.value.revokedAt ||
      !Number.isFinite(Date.parse(sessionRow.value.expiresAt)) ||
      Date.parse(sessionRow.value.expiresAt) <= nowMs(clock))
    throw fail(401, "Session expired");
  const { contactId, engagementId } = sessionRow.value;
  const contact = await store.get("contacts", contactId);
  const engagement = await store.get("engagements", engagementId);
  if (!contact || !engagement ||
      contact.value.archivedAt ||
      identitySuspended(contact.value,"email") ||
      engagement.value.archivedAt ||
      engagement.value.supersededBy ||
      (sessionRow.value.identityEpoch || null) !==
        (contact.value.identityEpoch || null) ||
      (sessionRow.value.sessionEpoch || null) !==
        (engagement.value.sessionEpoch || null) ||
      engagement.value.contactId !== contactId ||
      engagement.value.domain !== "rental") throw fail(403, "Session unavailable");
  // Explicit allowlist: never return confidential staff notes, screening data,
  // underlying CRM document, or any other prospect's records.
  return {
    propertyId: engagement.value.targetId,
    stage: engagement.value.stage,
    nextAction: engagement.value.nextAction || null,
    prospectName: contact.value.name,
    engagementId
  };
}
// Internal-only snapshot for guarded authenticated writes.
// Never send these raw records to the browser or AI model.
async function getProspectAuthorizationRows(
  store,rawSession,{clock=Date.now}={}
){
  const context=await getProspectContext(
    store,rawSession,{clock}
  );

  const id="ps_"+digest(rawSession);

  const sessionRow=await store.get(
    "prospectsessions",id
  );

  if(!sessionRow ||
     sessionRow.value.id!==id ||
     sessionRow.value.engagementId!==context.engagementId ||
     sessionRow.value.revokedAt ||
     !Number.isFinite(Date.parse(sessionRow.value.expiresAt)) ||
     Date.parse(sessionRow.value.expiresAt)<=nowMs(clock)){
    throw fail(401,"Session unavailable");
  }

  const [contactRow,engagementRow]=await Promise.all([
    store.get("contacts",sessionRow.value.contactId),
    store.get("engagements",sessionRow.value.engagementId)
  ]);

  if(!contactRow || !engagementRow ||
     contactRow.value.id!==sessionRow.value.contactId ||
     engagementRow.value.id!==sessionRow.value.engagementId ||
     engagementRow.value.contactId!==contactRow.value.id ||
     engagementRow.value.domain!=="rental" ||
     engagementRow.value.targetId!==context.propertyId ||
     engagementRow.value.stage!==context.stage ||
     contactRow.value.archivedAt ||
     identitySuspended(contactRow.value,"email") ||
     engagementRow.value.archivedAt ||
     engagementRow.value.supersededBy ||
     (sessionRow.value.identityEpoch || null)!==
       (contactRow.value.identityEpoch || null) ||
     (sessionRow.value.sessionEpoch || null)!==
       (engagementRow.value.sessionEpoch || null)){
    throw fail(403,"Session unavailable");
  }

  return {
    sessionRow,
    contactRow,
    engagementRow
  };
}

async function revokeSession(
  store,rawSession,{clock=Date.now}={}
){

  if(!isToken(rawSession)){
    throw fail(401,"Session required");
  }

  const id="ps_"+digest(rawSession);

  // A chat commit may concurrently update the
  // session version. Retry rather than reporting
  // successful sign-out with a usable credential.
  for(let attempt=0;attempt<5;attempt++){

    const row=await store.get(
      "prospectsessions",id
    );

    if(!row){
      return false;
    }

    if(row.value.revokedAt){
      return true;
    }

    try{

      await store.replace(
        "prospectsessions",
        id,
        {
          ...row.value,
          revokedAt:iso(nowMs(clock))
        },
        row.version
      );

      return true;

    }catch(error){

      if(!(error instanceof StoreConflict)){
        throw error;
      }

    }

  }

  // A deleted or already revoked session is safe.
  const current=await store.get(
    "prospectsessions",id
  );

  if(!current){
    return false;
  }

  if(current.value.revokedAt){
    return true;
  }

  throw fail(
    503,
    "Session revocation could not be confirmed"
  );

}

module.exports = { issueReturnLink, exchangeReturnLink, getProspectContext,
  getProspectAuthorizationRows,
  revokeSession, LINK_TTL_MS, SESSION_TTL_MS };
