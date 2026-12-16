"use strict";

const crypto = require("crypto");

const {StoreConflict} = require("./storage");

const {
  normalizeIdentity,
  identityId,
  resolveIdentity
} = require("./contactIdentityRegistry");

const {
  equivalentPhone,
  preparePhoneOwnershipWrites,
  preparePhoneRevocationWrites
}=require("./phoneOwnershipWrites");

const fail = (status, message) =>
  Object.assign(new Error(message), {status});

const allowedFields = new Set([
  "name",
  "email",
  "phone",
  "expectedVersion",
  "confirmed"
]);

function authorize(crm, actor) {
  if (
    !crm?.store ||
    !["rental-staging", "rental-live"].includes(crm.scope) ||
    !/^staff:accounts\.google\.com:[0-9]{6,30}$/
      .test(actor || "")
  ) {
    throw fail(403, "Authorized staff required");
  }
}

function validate(input) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    input.confirmed !== true ||
    typeof input.expectedVersion !== "string" ||
    !input.expectedVersion ||
    Object.keys(input).some(
      key => !allowedFields.has(key)
    )
  ) {
    throw fail(400, "Invalid contact edit");
  }

  const patch = {};

  if (Object.hasOwn(input, "name")) {
    if (
      typeof input.name !== "string" ||
      !input.name.trim() ||
      input.name.trim().length > 100
    ) {
      throw fail(400, "Invalid contact name");
    }

    patch.name = input.name.trim();
  }

  for (const type of ["email", "phone"]) {
    if (!Object.hasOwn(input, type)) continue;

    if (typeof input[type] !== "string") {
      throw fail(400, "Invalid contact information");
    }

    patch[type] = input[type].trim()
      ? normalizeIdentity({
          type,
          value: input[type]
        }).value
      : "";
  }

  if (!Object.keys(patch).length) {
    throw fail(400, "No contact fields supplied");
  }

  return patch;
}

function registryRecord(
  crm, id, contactId, type, actor, now
) {
  return {
    id,
    scope: crm.scope,
    contactId,
    type,
    source: "",
    createdAt: now,
    createdBy: actor,
    revokedAt: null
  };
}

async function identityWrites({
  crm,
  contactId,
  type,
  previous,
  next,
  actor,
  now
}) {
  const writes = [];

  if(next){
    const {
      prepareDeterministicOwnershipGuards
    }=require("./deterministicOwnershipGuards");

    writes.push(
      ...await prepareDeterministicOwnershipGuards({
        crm,
        identity:{type,value:next},
        contactId
      })
    );
  }

  if(type==="phone"){

    if(previous){

      const owner=await resolveIdentity(
        crm,{
          type:"phone",
          value:previous
        }
      );

      if(owner && owner.contactId!==contactId){
        throw fail(
          409,
          "Previous phone ownership requires review"
        );
      }
    }

    if(next){

      const owner=await resolveIdentity(
        crm,{
          type:"phone",
          value:next
        }
      );

      if(owner && owner.contactId!==contactId){
        throw fail(
          409,
          "Phone identity already assigned"
        );
      }

      const plan=await preparePhoneOwnershipWrites({
        crm,
        contactId,
        phone:next,
        actor,
        timestamp:now
      });

      writes.push(
        ...plan.writes,
        ...plan.guards
      );
    }

    if(previous){

      writes.push(
        ...await preparePhoneRevocationWrites({
          crm,
          contactId,
          phone:previous,
          actor,
          timestamp:now
        })
      );
    }

    return writes;
  }

  if (next) {
    const identity = {type, value: next};
    const id = identityId(crm.scope, identity);

    const resolved = await resolveIdentity(
      crm, identity
    );

    if (resolved && resolved.contactId !== contactId) {
      throw fail(409, "Identity already assigned");
    }

    if(resolved?.origin==="registry"){

      const row=await crm.store.get(
        "contactidentities",id
      );

      if(!row ||
         row.value.contactId!==contactId ||
         row.value.revokedAt ||
         row.value.retiredAt ||
         row.value.matchingOnly===true ||
         row.value.scope!==crm.scope ||
         row.value.type!==type){
        throw fail(409,"Identity requires reconciliation");
      }

      writes.push({
        operation:"assertVersion",
        collection:"contactidentities",
        id,
        expectedVersion:row.version
      });
    }

    if (resolved?.origin !== "registry") {
      writes.push({
        operation: "create",
        collection: "contactidentities",
        id,
        value: registryRecord(
          crm, id, contactId, type, actor, now
        )
      });
    }
  }

  if (previous) {
    const oldId = identityId(crm.scope, {
      type,
      value: previous
    });

    const row = await crm.store.get(
      "contactidentities", oldId
    );

    if (
      row &&
      (
        row.value.contactId !== contactId ||
        row.value.scope !== crm.scope ||
        row.value.type !== type ||
        row.value.revokedAt
      )
    ) {
      throw fail(409, "Previous identity requires review");
    }

    const oldRecord = row?.value || registryRecord(
      crm,
      oldId,
      contactId,
      type,
      actor,
      now
    );

    writes.push({
      operation: row ? "replace" : "create",
      collection: "contactidentities",
      id: oldId,
      ...(row ? {expectedVersion: row.version} : {}),
      value: {
        ...oldRecord,
        revokedAt: now,
        revokedBy: actor
      }
    });
  }

  return writes;
}

async function editContact(
  crm,
  contactId,
  input,
  {actor} = {}
) {
  authorize(crm, actor);

  if (!/^c_[0-9a-f]{40}$/.test(contactId || "")) {
    throw fail(400, "Invalid contact reference");
  }

  const patch = validate(input);

  const row = await crm.store.get(
    "contacts", contactId
  );

  if (!row) {
    throw fail(404, "Contact not found");
  }

  if (row.version !== input.expectedVersion) {
    throw fail(409, "Contact changed; reload before editing");
  }

  const previous = row.value;

  if(
    Object.hasOwn(patch,"phone") &&
    equivalentPhone(
      previous.phone,
      patch.phone
    )
  ){
    patch.phone=previous.phone;
  }

  const {
    identitySuspended
  }=require("./contactIdentitySuspension");

  if(["email","phone"].some(type=>
    Object.hasOwn(patch,type) &&
    (previous[type] || "")!==patch[type] &&
    identitySuspended(previous,type)
  )){
    throw fail(
      409,
      "Use identity correction to replace the suspended contact method"
    );
  }


  // Once alternate identity management is established,
  // primary contact changes must use that coordinated
  // workflow rather than the legacy single-value editor.

  if (
    Array.isArray(previous.alternateIdentities) &&
    previous.alternateIdentities.length > 0 &&
    ["email", "phone"].some(type =>
      Object.hasOwn(patch, type) &&
      (previous[type] || "") !== patch[type]
    )
  ) {
    throw fail(
      409,
      "Use Manage contact identities to change email or phone"
    );
  }

  if (
    previous.archivedAt ||
    (previous.scope && previous.scope !== crm.scope)
  ) {
    throw fail(409, "Contact requires staff review");
  }

  const changedFields = Object.keys(patch)
    .filter(key =>
      (previous[key] || "") !== patch[key]
    );

  if (!changedFields.length) {
    return {
      contactId,
      updated: false
    };
  }

  const now = new Date().toISOString();

  const next = {
    ...previous,
    ...patch,
    updatedAt: now,
    updatedBy: actor
  };

  // Removing all communication information from an
  // established contact needs a dedicated workflow.
  if (
    !next.email &&
    !next.phone &&
    (previous.email || previous.phone)
  ) {
    throw fail(
      400,
      "At least one contact method must remain"
    );
  }

  next.provisional = !next.email && !next.phone;

  if(changedFields.includes("email") ||
     changedFields.includes("phone")){
    next.identityEpoch=crypto.randomBytes(20)
      .toString("hex");
    next.authenticationNotBefore=now;
  }

  const writes = [];

  for (const type of ["email", "phone"]) {
    if (!changedFields.includes(type)) continue;

    next.consent = {
      ...next.consent,
      [type === "phone" ? "sms" : "email"]: false
    };

    if (
      next.preferredChannel ===
      (type === "phone" ? "sms" : "email")
    ) {
      next.preferredChannel = "none";
    }

    writes.push(...await identityWrites({
      crm,
      contactId,
      type,
      previous: previous[type] || "",
      next: next[type] || "",
      actor,
      now
    }));
  }

  const auditId = crypto.randomBytes(16)
    .toString("hex");

  writes.push({
    operation: "replace",
    collection: "contacts",
    id: contactId,
    expectedVersion: row.version,
    value: next
  });

  writes.push({
    operation: "create",
    collection: "audits",
    id: auditId,
    value: {
      id: auditId,
      scope: crm.scope,
      actor,
      type: "contact-edited",
      entityId: contactId,
      details: {changedFields},
      at: now
    }
  });

  try {
    await crm.store.commit(writes);
  } catch (error) {
    if (error instanceof StoreConflict) {
      throw fail(
        409,
        "Concurrent contact or identity change"
      );
    }

    throw error;
  }

  return {
    contactId,
    updated: true,
    changedFields
  };
}

module.exports = {editContact};
