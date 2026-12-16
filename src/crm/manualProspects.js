"use strict";

const crypto = require("crypto");

const {StoreConflict} = require("./storage");

const {
  equivalentPhone,
  preparePhoneOwnershipWrites
}=require("./phoneOwnershipWrites");

const {
  identityId,
  resolveIdentity
} = require("./contactIdentityRegistry");


const PROPERTIES = new Set([
  "virginia",
  "ziegler"
]);

const SOURCES = new Set([
  "Zillow",
  "Facebook Marketplace",
  "Furnished Finder",
  "Craigslist",
  "Airbnb",
  "Phone",
  "Email",
  "Referral",
  "Other"
]);

const SCOPES = new Set([
  "rental-staging",
  "rental-live"
]);

const fail = (status, message) =>
  Object.assign(new Error(message), {status});

const hash = value => crypto
  .createHash("sha256")
  .update(value)
  .digest("hex")
  .slice(0, 40);

function requiredText(value, max) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.trim().length > max
  ) {
    throw fail(400, "Invalid required field");
  }

  return value.trim();
}

function optionalText(value, max) {
  if (value == null || value === "") return "";

  if (
    typeof value !== "string" ||
    value.trim().length > max
  ) {
    throw fail(400, "Invalid optional field");
  }

  return value.trim();
}

function authorize(crm, actor) {
  if (
    !crm?.store ||
    !SCOPES.has(crm.scope) ||
    typeof actor !== "string" ||
    !/^staff:accounts\.google\.com:[0-9]{6,30}$/.test(actor)
  ) {
    throw fail(403, "Authorized staff required");
  }
}

function validate(input) {
  if (!input || typeof input !== "object") {
    throw fail(400, "Invalid prospect");
  }

  if (input.recordingConfirmed !== true) {
    throw fail(400, "Staff recording confirmation required");
  }

  const name = requiredText(input.name, 100);

  const email = optionalText(
    input.email, 254
  ).toLowerCase();

  const phone = optionalText(
    input.phone, 32
  ).replace(/[\s().-]/g, "");

  const source = requiredText(input.source, 80);

  const externalReference = optionalText(
    input.externalReference, 300
  );

  const targetId = requiredText(input.targetId, 50);

  const interest = requiredText(input.interest, 200);

  const notes = optionalText(input.notes, 2000);

  if (!SOURCES.has(source)) {
    throw fail(400, "Unknown prospect source");
  }

  if (!PROPERTIES.has(targetId)) {
    throw fail(400, "Unknown rental property");
  }

  if (
    email &&
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    throw fail(400, "Invalid email address");
  }

  if (phone && !/^\+?[0-9]{10,15}$/.test(phone)) {
    throw fail(400, "Invalid phone number");
  }

  if (!email && !phone && !externalReference) {
    throw fail(
      400,
      "Contact method or external reference required"
    );
  }

  return {
    name,
    email,
    phone,
    source,
    externalReference,
    targetId,
    interest,
    notes
  };
}

function contactIdFor(scope, prospect) {
  // Maintain compatibility with existing public intake IDs.
  if (prospect.email || prospect.phone) {
    return "c_" + hash(
      scope + "|" + (prospect.email || prospect.phone)
    );
  }

  // Provisional contacts are identified by source and
  // external reference, never by name alone.
  return "c_" + hash(JSON.stringify([
    scope,
    "external",
    prospect.source,
    prospect.externalReference
  ]));
}

function engagementIdFor(contactId, targetId) {
  return "e_" + hash(
    contactId + "|rental|" + targetId
  );
}


function identitiesFor(prospect) {
  const identities = [];

  if (prospect.email) {
    identities.push({
      type: "email",
      value: prospect.email
    });
  }

  if (prospect.phone) {
    identities.push({
      type: "phone",
      value: prospect.phone
    });
  }

  if (prospect.externalReference) {
    identities.push({
      type: "external",
      source: prospect.source,
      value: prospect.externalReference
    });
  }

  return identities;
}

async function prepareIntake(crm, prospect, actor) {
  const now = new Date().toISOString();
  const identities = identitiesFor(prospect);
  const owners = new Set();

  for (const identity of identities) {
    const resolved = await resolveIdentity(
      crm, identity
    );

    if (resolved) owners.add(resolved.contactId);
  }

  if (owners.size > 1) {
    throw fail(409, "Conflicting prospect identities");
  }

  let contactId = owners.size === 1
    ? [...owners][0]
    : contactIdFor(crm.scope, prospect);

  if(
    owners.size===0 &&
    (prospect.email || prospect.phone)
  ){
    const legacy=await crm.store.get(
      "contacts",contactId
    );

    if(
      legacy &&
      Array.isArray(
        legacy.value.releasedLegacyIdentities
      ) &&
      legacy.value.releasedLegacyIdentities.length
    ){
      const {
        inspectLegacyIdentityRelease
      }=require("./canonicalIdentityRelease");

      const release=await inspectLegacyIdentityRelease(
        crm,{
          type:prospect.email?"email":"phone",
          value:prospect.email || prospect.phone
        }
      );

      if(release.released){
        contactId=release.allocationId;
      }
    }
  }

  const contactRow = await crm.store.get(
    "contacts", contactId
  );

  if (owners.size && !contactRow) {
    throw fail(409, "Contact requires reconciliation");
  }

  const contactCreated = !contactRow;

  const contact = contactRow?.value || {
    id: contactId,
    scope: crm.scope,
    name: prospect.name,
    email: prospect.email,
    phone: prospect.phone,
    preferredChannel: "none",
    provisional: !prospect.email && !prospect.phone,
    origin: "manual-staff",

    consent: {
      recording: false,
      email: false,
      sms: false,
      at: null,
      source: "not-established"
    },

    staffRecording: {
      confirmed: true,
      actor,
      at: now,
      source: prospect.source
    },

    authenticationNotBefore: now,
    createdAt: now,
    updatedAt: now
  };

  if (contactRow) {
    if (
      contact.archivedAt ||
      (contact.scope && contact.scope !== crm.scope) ||
      contact.name?.toLowerCase() !==
        prospect.name.toLowerCase()
    ) {
      throw fail(409, "Contact requires staff review");
    }

    for (const type of ["email", "phone"]) {
      if (prospect[type] &&
          contact[type] !== prospect[type] &&
          !(type==="phone" &&
            equivalentPhone(
              contact[type],prospect[type]
            ))) {
        throw fail(
          409,
          "Contact information requires explicit editing"
        );
      }
    }
  }

  const writes = [];
  const identityGuards=[];

  for (const identity of identities) {

    const {
      prepareDeterministicOwnershipGuards
    }=require("./deterministicOwnershipGuards");

    identityGuards.push(
      ...await prepareDeterministicOwnershipGuards({
        crm,
        identity:identity,
        contactId
      })
    );

    if(identity.type==="phone"){

      const plan=await preparePhoneOwnershipWrites({
        crm,
        contactId,
        phone:identity.value,
        actor,
        timestamp:now
      });

      writes.push(...plan.writes);
      identityGuards.push(...plan.guards);

      continue;
    }

    const id = identityId(crm.scope, identity);

    const row = await crm.store.get(
      "contactidentities", id
    );

    if (row) {
      if (
        row.value.revokedAt ||
        row.value.retiredAt ||
        row.value.matchingOnly === true ||
        row.value.scope !== crm.scope ||
        row.value.contactId !== contactId ||
        row.value.type !== identity.type
      ) {
        throw fail(409, "Identity requires reconciliation");
      }

      identityGuards.push({
        operation:"assertVersion",
        collection:"contactidentities",
        id,
        expectedVersion:row.version
      });

      continue;
    }

    writes.push({
      operation: "create",
      collection: "contactidentities",
      id,
      value: {
        id,
        scope: crm.scope,
        contactId,
        type: identity.type,
        source: identity.source || "",
        createdAt: now,
        createdBy: actor,
        revokedAt: null
      }
    });
  }

  const engagementId = engagementIdFor(
    contactId, prospect.targetId
  );

  const engagementRow = await crm.store.get(
    "engagements", engagementId
  );

  const engagementCreated = !engagementRow;

  const engagement = engagementRow?.value || {
    id: engagementId,
    scope: crm.scope,
    contactId,
    domain: "rental",
    targetId: prospect.targetId,
    source: prospect.source,
    externalReference: prospect.externalReference,
    interest: prospect.interest,
    staffNotes: prospect.notes,
    origin: "manual-staff",
    needsStaffReview: true,
    stage: "CONTACT_CAPTURED",
    nextAction: "Review manually recorded inquiry",
    nextActionOwner: "staff",
    nextActionAt: now,
    createdAt: now,
    updatedAt: now,
    history: [{
      at: now,
      actor,
      stage: "CONTACT_CAPTURED"
    }]
  };

  if (
    engagement.archivedAt ||
    engagement.contactId !== contactId ||
    engagement.domain !== "rental" ||
    engagement.targetId !== prospect.targetId ||
    (engagement.scope && engagement.scope !== crm.scope)
  ) {
    throw fail(409, "Engagement requires staff review");
  }

  if (engagementCreated) {
    writes.push({
      operation: "create",
      collection: "engagements",
      id: engagementId,
      value: engagement
    });
  }

  if (contactCreated || writes.length) {
    writes.push({
      operation: contactCreated ? "create" : "replace",
      collection: "contacts",
      id: contactId,
      ...(contactRow
        ? {expectedVersion: contactRow.version}
        : {}),
      value: contact
    });

    const auditId = crypto.randomBytes(16)
      .toString("hex");

    writes.push({
      operation: "create",
      collection: "audits",
      id: auditId,
      value: {
        id: auditId,
        scope: crm.scope,
        actor,
        type: engagementCreated
          ? "manual-prospect-created"
          : "manual-prospect-identities-linked",
        entityId: engagementId,
        details: {
          source: prospect.source,
          targetId: prospect.targetId,
          provisional: contact.provisional === true
        },
        at: now
      }
    });
  }

  if(writes.length){
    writes.push(...identityGuards);
  }

  return {
    writes,
    result: {
      contactId,
      engagementId,
      contactCreated,
      engagementCreated,
      stage: engagement.stage
    }
  };
}

async function createManualProspect(
  crm, input, {actor} = {}
) {
  authorize(crm, actor);

  const prospect = validate(input);

  for (let attempt = 0; attempt < 4; attempt++) {
    const {writes, result} = await prepareIntake(
      crm, prospect, actor
    );

    if (!writes.length) return result;

    try {
      await crm.store.commit(writes);
      return result;
    } catch (error) {
      if (!(error instanceof StoreConflict)) {
        throw error;
      }
    }
  }

  throw fail(409, "Concurrent prospect change; retry");
}

module.exports = {
  createManualProspect
};
