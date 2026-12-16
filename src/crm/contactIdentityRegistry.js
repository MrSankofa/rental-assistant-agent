"use strict";

const {
  identitySuspended
}=require("./contactIdentitySuspension");

const crypto = require("crypto");
const {StoreConflict} = require("./storage");

const fail = (status, message) =>
  Object.assign(new Error(message), {status});

const hash = value => crypto
  .createHash("sha256")
  .update(value)
  .digest("hex")
  .slice(0, 40);

const scopes = new Set([
  "rental-staging",
  "rental-live"
]);

function normalizeIdentity(input) {
  if (!input ||
      typeof input.value !== "string") {
    throw fail(400, "Invalid identity");
  }

  let value = input.value.trim();

  if (input.type === "email") {
    value = value.toLowerCase();

    if (value.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      throw fail(400, "Invalid email identity");
    }

    return {type: "email", value};
  }

  if (input.type === "phone") {
    value = value.replace(/[\s().-]/g, "");

    if (!/^\+?[0-9]{10,15}$/.test(value)) {
      throw fail(400, "Invalid phone identity");
    }

    return {type: "phone", value};
  }

  if (input.type === "external") {
    if (typeof input.source !== "string" ||
        !input.source.trim() ||
        input.source.length > 80 ||
        !value || value.length > 300) {
      throw fail(400, "Invalid external identity");
    }

    return {
      type: "external",
      source: input.source.trim(),
      value
    };
  }

  throw fail(400, "Unsupported identity type");
}

function identityId(scope, input) {
  if (!scopes.has(scope)) {
    throw fail(400, "Invalid identity scope");
  }

  const identity = normalizeIdentity(input);

  return "ci_" + hash(JSON.stringify([
    scope,
    identity.type,
    identity.source || "",
    identity.value
  ]));
}

function authorize(crm, actor) {
  if (!crm?.store ||
      !scopes.has(crm.scope) ||
      !/^staff:accounts\.google\.com:[0-9]{6,30}$/
        .test(actor || "")) {
    throw fail(403, "Authorized staff required");
  }
}

async function resolveExactIdentity(crm, input) {
  const identity = normalizeIdentity(input);
  const id = identityId(crm.scope, identity);

  const registered = await crm.store.get(
    "contactidentities", id
  );

  if (registered) {
    if (registered.value.scope !== crm.scope ||
        registered.value.revokedAt ||
        registered.value.matchingOnly === true ||
        registered.value.type !== identity.type) {
      throw fail(409, "Identity requires reconciliation");
    }

    const contact = await crm.store.get(
      "contacts",
      registered.value.contactId
    );

    if (!contact ||
        contact.value.id!==registered.value.contactId ||
        contact.value.archivedAt ||
        (contact.value.scope &&
         contact.value.scope!==crm.scope)) {
      throw fail(409, "Identity contact unavailable");
    }

    if(identity.type!=="external"){
      if(identitySuspended(
        contact.value,identity.type
      )){
        throw fail(
          409,
          "Identity requires reconciliation"
        );
      }

      const current=contact.value[identity.type];

      if(typeof current!=="string" || !current){
        throw fail(409,"Identity requires reconciliation");
      }

      let matches=false;

      try{
        matches=normalizeIdentity({
          type:identity.type,
          value:current
        }).value===identity.value;

        // The managed phone registry may contain
        // equivalent legacy US phone representations.
        if(!matches && identity.type==="phone"){
          const {
            normalizeAlternateIdentity
          }=require("./alternateIdentityPolicy");

          matches=normalizeAlternateIdentity({
            type:"phone",
            value:current
          }).value===normalizeAlternateIdentity(
            identity
          ).value;
        }
      }catch(_){
        matches=false;
      }

      if(!matches){
        throw fail(409,"Identity requires reconciliation");
      }
    }

    if(identity.type!=="external"){
      const {
        legacyContactId,
        inspectLegacyReleaseEvidence
      }=require("./canonicalIdentityRelease");

      const legacyId=legacyContactId(
        crm.scope,identity
      );

      const legacy=await crm.store.get(
        "contacts",legacyId
      );

      if(legacy){
        const evidence=await inspectLegacyReleaseEvidence(
          crm,identity
        );

        if(!evidence.released &&
           legacyId!==registered.value.contactId){
          throw fail(
            409,
            "Conflicting identity ownership"
          );
        }
      }
    }

    return {
      contactId: registered.value.contactId,
      origin: "registry"
    };
  }

  if (identity.type === "external") {
    return null;
  }

  const contactId = "c_" + hash(
    crm.scope + "|" + identity.value
  );

  const legacy = await crm.store.get(
    "contacts", contactId
  );

  if (!legacy) return null;

  // Only explicitly released legacy identities may
  // bypass the deterministic contact key.
  //
  // Lazy import avoids a module initialization cycle.

  if (
    Array.isArray(legacy.value.releasedLegacyIdentities) &&
    legacy.value.releasedLegacyIdentities.some(
      marker=>marker.identityId===id
    )
  ) {
    const {
      inspectLegacyIdentityRelease
    }=require("./canonicalIdentityRelease");

    const release=await inspectLegacyIdentityRelease(
      crm,identity
    );

    if(release.released){
      return null;
    }
  }

  if(legacy.value.id!==contactId ||
     legacy.value.archivedAt ||
     (legacy.value.scope &&
      legacy.value.scope!==crm.scope)){
    throw fail(409,"Legacy identity requires review");
  }

  if(identitySuspended(
    legacy.value,identity.type
  )){
    throw fail(
      409,
      "Identity requires reconciliation"
    );
  }

  const currentValue = legacy.value[identity.type];

  if (typeof currentValue !== "string" ||
      !currentValue) {
    throw fail(409, "Legacy identity requires review");
  }

  const current = normalizeIdentity({
    type: identity.type,
    value: currentValue
  });

  let matches=current.value===identity.value;

  if(!matches && identity.type==="phone"){

    const {
      phoneIdentityRepresentations
    }=require("./phoneIdentityRepresentations");

    matches=phoneIdentityRepresentations(
      current.value
    ).includes(identity.value);
  }

  if(!matches){
    throw fail(409,"Legacy identity requires review");
  }

  return {
    contactId,
    origin: "legacy"
  };
}

// Resolve equivalent phone representations without
// changing existing registry or legacy contact keys.
// A conflicting or suspended representation blocks
// resolution even when another representation is valid.

async function resolveIndexedIdentity(crm,input){

  const identity=normalizeIdentity(input);

  if(identity.type!=="phone"){
    return resolveExactIdentity(crm,identity);
  }

  const {
    phoneIdentityRepresentations
  }=require("./phoneIdentityRepresentations");

  const values=phoneIdentityRepresentations(
    identity.value
  );

  const owners=new Map();

  for(const value of values){

    const result=await resolveExactIdentity(
      crm,{
        type:"phone",
        value
      }
    );

    if(!result){
      continue;
    }

    const previous=owners.get(result.contactId);

    if(!previous || result.origin==="registry"){
      owners.set(result.contactId,result);
    }
  }

  if(owners.size>1){
    throw fail(
      409,
      "Phone identity ownership requires reconciliation"
    );
  }

  return owners.values().next().value || null;
}

// Historical ownership is a separate check from
// registry eligibility. Alternate-only identities
// must not become authentication credentials.
async function resolveIdentity(crm,input){

  const identity=normalizeIdentity(input);

  const indexed=await resolveIndexedIdentity(
    crm,identity
  );

  if(identity.type==="external"){
    return indexed;
  }

  const {
    inspectOwnership
  }=require("./alternateContactIdentities");

  const ownership=await inspectOwnership(
    crm,identity
  );

  if(!ownership.owner){
    if(indexed){
      throw fail(409,"Identity ownership requires review");
    }

    return null;
  }

  if(indexed &&
     indexed.contactId!==ownership.owner){
    throw fail(409,"Conflicting identity ownership");
  }

  const row=await crm.store.get(
    "contacts",ownership.owner
  );

  if(!row ||
     row.value.id!==ownership.owner ||
     row.value.archivedAt ||
     (row.value.scope &&
      row.value.scope!==crm.scope) ||
     identitySuspended(row.value,identity.type)){
    throw fail(409,"Identity contact unavailable");
  }

  let matches=false;

  try{
    const {
      normalizeAlternateIdentity
    }=require("./alternateIdentityPolicy");

    matches=normalizeAlternateIdentity({
      type:identity.type,
      value:row.value[identity.type]
    }).value===ownership.identity.value;
  }catch(_){
    matches=false;
  }

  if(!matches){
    throw fail(409,"Identity requires reconciliation");
  }

  return indexed || {
    contactId:ownership.owner,
    origin:"legacy"
  };
}

// This is an internal staff-only primitive.
// Identity claims are not proof of prospect authentication.
async function claimIdentity(
  crm, input, contactId, {actor} = {}
) {
  authorize(crm, actor);

  if (!/^c_[0-9a-f]{40}$/.test(contactId || "")) {
    throw fail(400, "Invalid contact reference");
  }

  const identity = normalizeIdentity(input);
  const id = identityId(crm.scope, identity);

  const contact = await crm.store.get(
    "contacts", contactId
  );

  if (!contact) {
    throw fail(404, "Contact not found");
  }

  if(contact.value.id!==contactId ||
     contact.value.archivedAt ||
     (contact.value.scope &&
      contact.value.scope!==crm.scope)){
    throw fail(409,"Contact requires reconciliation");
  }

  // A claim cannot add a new email or phone to a contact.
  // Contact editing must coordinate that change atomically.
  if (identity.type !== "external") {
    if(identitySuspended(
      contact.value,identity.type
    )){
      throw fail(
        409,
        "Identity requires reconciliation"
      );
    }

    const current = contact.value[identity.type];

    const {
      equivalentPhone
    }=require("./phoneOwnershipWrites");

    const matches=identity.type==="phone"
      ?equivalentPhone(current,identity.value)
      :Boolean(current) &&
        normalizeIdentity({
          type:identity.type,
          value:current
        }).value===identity.value;

    if(!matches){
      throw fail(409,"Contact information mismatch");
    }
  }

  const existing = await resolveIdentity(
    crm, identity
  );

  if (existing && existing.contactId !== contactId) {
    throw fail(409, "Identity already assigned");
  }

  const now = new Date().toISOString();

  let phonePlan=null;

  if(identity.type==="phone"){

    const {
      preparePhoneOwnershipWrites
    }=require("./phoneOwnershipWrites");

    phonePlan=await preparePhoneOwnershipWrites({
      crm,
      contactId,
      phone:identity.value,
      actor,
      timestamp:now
    });

    if(!phonePlan.writes.length){
      return {contactId,created:false};
    }

  }else if(existing?.origin==="registry"){
    return {contactId,created:false};
  }

  const {
    prepareDeterministicOwnershipGuards
  }=require("./deterministicOwnershipGuards");

  const deterministicGuards=
    await prepareDeterministicOwnershipGuards({
      crm,
      identity,
      contactId
    });

  const auditId = crypto
    .randomBytes(16)
    .toString("hex");

  try {
    await crm.store.commit([
      {
        operation:"replace",
        collection:"contacts",
        id:contactId,
        expectedVersion:contact.version,
        value:contact.value
      },
      ...deterministicGuards,
      ...(phonePlan
        ?[
          ...phonePlan.writes,
          ...phonePlan.guards
        ]
        :[{
          operation:"create",
          collection:"contactidentities",
          id,
          value:{
            id,
            scope:crm.scope,
            contactId,
            type:identity.type,
            source:identity.source || "",
            createdAt:now,
            createdBy:actor,
            revokedAt:null
          }
        }]),
      {
        operation: "create",
        collection: "audits",
        id: auditId,
        value: {
          id: auditId,
          scope: crm.scope,
          actor,
          type: "contact-identity-claimed",
          entityId: contactId,
          details: {
            identityType: identity.type,
            identityId: id
          },
          at: now
        }
      }
    ]);
  } catch (error) {
    if (!(error instanceof StoreConflict)) {
      throw error;
    }

    const winner = await resolveIdentity(
      crm, identity
    );

    if(winner?.contactId===contactId){

      if(identity.type==="phone"){

        const {
          preparePhoneOwnershipWrites
        }=require("./phoneOwnershipWrites");

        const verified=await preparePhoneOwnershipWrites({
          crm,
          contactId,
          phone:identity.value,
          actor,
          timestamp:now
        });

        if(verified.writes.length){
          throw fail(
            409,
            "Phone ownership changed; refresh and retry"
          );
        }
      }

      return {contactId,created:false};
    }

    throw fail(409, "Identity requires reconciliation");
  }

  return {contactId, created: true};
}

module.exports = {
  normalizeIdentity,
  identityId,
  resolveIdentity,
  claimIdentity
};
