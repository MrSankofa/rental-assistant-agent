"use strict";

const crypto = require("crypto");

const {StoreConflict} = require("./storage");

const {
  equivalentPhone,
  preparePhoneOwnershipWrites
}=require("./phoneOwnershipWrites");

const {identityId} =
  require("./contactIdentityRegistry");

const {resolvePublicContactId} =
  require("./publicIdentityCompatibility");

const fail = () => Object.assign(
  new Error("Existing contact requires staff review"),
  {status: 409}
);

const newId = () =>
  crypto.randomBytes(16).toString("hex");

const hash = value => crypto.createHash("sha256")
  .update(value).digest("hex").slice(0,40);

const receipt = () => ({
  received: true,
  message: "Thank you. Your inquiry has been recorded."
});

async function prepare(crm, data, actor) {
  const {
    contact,
    targetId,
    source,
    interest,
    consent
  } = data;

  const now = new Date().toISOString();

  const contactId = await resolvePublicContactId(
    crm, contact
  );

  const contactRow = await crm.store.get(
    "contacts", contactId
  );

  if (contactRow) {
    const existing = contactRow.value;

    if (
      existing.archivedAt ||
      (existing.scope && existing.scope !== crm.scope) ||
      existing.name?.toLowerCase() !==
        contact.name.toLowerCase()
    ) {
      throw fail();
    }

    for (const type of ["email", "phone"]) {
      if (contact[type] &&
          existing[type] !== contact[type] &&
          !(type==="phone" &&
            equivalentPhone(
              existing[type],contact[type]
            ))) {
        throw fail();
      }
    }
  }

  const nextContact = contactRow?.value || {
    id: contactId,
    ...contact,
    consent: {
      recording: true,
      email: consent.email === true,
      sms: consent.sms === true,
      at: now,
      source
    },
    authenticationNotBefore: now,
    createdAt: now,
    updatedAt: now
  };

  const engagementId = "e_" + hash(
    contactId + "|rental|" + targetId
  );

  const engagementRow = await crm.store.get(
    "engagements", engagementId
  );

  const previous = engagementRow?.value;

  if (
    previous &&
    (
      previous.archivedAt ||
      previous.contactId !== contactId ||
      previous.targetId !== targetId ||
      previous.domain !== "rental" ||
      (previous.scope && previous.scope !== crm.scope)
    )
  ) {
    throw fail();
  }

  const nextAction = interest === "Human follow-up"
    ? "Landlord/property manager follow up"
    : "Staff review intake";

  const nextEngagement = previous
    ? {
        ...previous,
        interest,
        nextAction,
        nextActionOwner: "staff",
        nextActionAt: now,
        updatedAt: now
      }
    : {
        id: engagementId,
        contactId,
        domain: "rental",
        targetId,
        source,
        interest,
        stage: "CONTACT_CAPTURED",
        nextAction,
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

  const writes = [];
  const identityGuards=[];

  for (const type of ["email", "phone"]) {
    if (!contact[type]) continue;

    const {
      prepareDeterministicOwnershipGuards
    }=require("./deterministicOwnershipGuards");

    identityGuards.push(
      ...await prepareDeterministicOwnershipGuards({
        crm,
        identity:{type,value:contact[type]},
        contactId
      })
    );

    if(type==="phone"){

      const plan=await preparePhoneOwnershipWrites({
        crm,
        contactId,
        phone:contact[type],
        actor,
        timestamp:now
      });

      writes.push(...plan.writes);
      identityGuards.push(...plan.guards);

      continue;
    }

    const id = identityId(crm.scope, {
      type,
      value: contact[type]
    });

    const row = await crm.store.get(
      "contactidentities", id
    );

    if (row) {
      if (
        row.value.scope !== crm.scope ||
        row.value.contactId !== contactId ||
        row.value.type !== type ||
        row.value.matchingOnly === true ||
        row.value.retiredAt ||
        row.value.revokedAt
      ) {
        throw fail();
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
        type,
        source: "",
        createdAt: now,
        createdBy: actor,
        revokedAt: null
      }
    });
  }

  const engagementChanged =
    !previous ||
    previous.interest !== interest ||
    previous.nextAction !== nextAction;

  if (engagementChanged) {
    writes.push({
      operation: previous ? "replace" : "create",
      collection: "engagements",
      id: engagementId,
      ...(engagementRow
        ? {expectedVersion: engagementRow.version}
        : {}),
      value: nextEngagement
    });

    const interactionId = newId();

    writes.push({
      operation: "create",
      collection: "interactions",
      id: interactionId,
      value: {
        id: interactionId,
        engagementId,
        direction: "inbound",
        channel: "form",
        source,
        summary: previous
          ? "Updated rental request: " + interest
          : "Consented contact intake",
        at: now
      }
    });
  }

  if (!contactRow || writes.length) {
    writes.push({
      operation: contactRow ? "replace" : "create",
      collection: "contacts",
      id: contactId,
      ...(contactRow
        ? {expectedVersion: contactRow.version}
        : {}),
      value: nextContact
    });

    // Protect the engagement against concurrent archival
    // even when only a new identity is being registered.
    if (engagementRow && !engagementChanged) {
      writes.push({
        operation: "replace",
        collection: "engagements",
        id: engagementId,
        expectedVersion: engagementRow.version,
        value: previous
      });
    }

    const auditId = newId();

    writes.push({
      operation: "create",
      collection: "audits",
      id: auditId,
      value: {
        id: auditId,
        scope: crm.scope,
        actor,
        type: !previous
          ? "intake"
          : engagementChanged
            ? "intake-updated"
            : "public-identities-linked",
        entityId: engagementId,
        details: {
          domain: "rental",
          targetId,
          source
        },
        at: now
      }
    });
  }

  if(writes.length){
    writes.push(...identityGuards);
  }

  return writes;
}

// Only invoked after the existing CRM intake validation.
async function persistAtomicPublicInquiry(
  crm, data, {actor = "prospect"} = {}
) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const writes = await prepare(
      crm, data, actor
    );

    if (!writes.length) return receipt();

    try {
      await crm.store.commit(writes);
      return receipt();
    } catch (error) {
      if (!(error instanceof StoreConflict)) {
        throw error;
      }
    }
  }

  throw fail();
}

module.exports = {
  persistAtomicPublicInquiry
};
