"use strict";

const crypto = require("crypto");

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

async function createManualProspect(
  crm,
  input,
  {actor} = {}
) {
  authorize(crm, actor);

  const prospect = validate(input);
  const now = new Date().toISOString();

  const contactId = contactIdFor(
    crm.scope,
    prospect
  );

  const engagementId = engagementIdFor(
    contactId,
    prospect.targetId
  );

  const contact = {
    id: contactId,
    scope: crm.scope,
    name: prospect.name,
    email: prospect.email,
    phone: prospect.phone,
    preferredChannel: "none",

    provisional: !prospect.email && !prospect.phone,

    origin: "manual-staff",

    // Staff recording confirmation is not prospect consent.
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

    createdAt: now,
    updatedAt: now
  };

  const contactCreated = await crm.store.create(
    "contacts",
    contactId,
    contact
  );

  if (!contactCreated) {
    const existing = await crm.store.get(
      "contacts",
      contactId
    );

    if (!existing) {
      throw fail(409, "Contact requires reconciliation");
    }

    const previous = existing.value;

    if (
      previous.name.toLowerCase() !==
      prospect.name.toLowerCase()
    ) {
      throw fail(
        409,
        "Existing contact requires staff review"
      );
    }

    if (previous.archivedAt) {
      throw fail(409, "Restore archived contact first");
    }

    if (
      prospect.email &&
      previous.email !== prospect.email
    ) {
      throw fail(409, "Email requires reconciliation");
    }

    if (
      prospect.phone &&
      previous.phone !== prospect.phone
    ) {
      throw fail(409, "Phone requires reconciliation");
    }

    // Never overwrite an existing contact or its consent.
  }

  const engagement = {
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

  const engagementCreated = await crm.store.create(
    "engagements",
    engagementId,
    engagement
  );

  if (!engagementCreated) {
    const existing = await crm.store.get(
      "engagements",
      engagementId
    );

    if (
      !existing ||
      existing.value.contactId !== contactId ||
      existing.value.targetId !== prospect.targetId
    ) {
      throw fail(409, "Engagement requires reconciliation");
    }

    if (existing.value.archivedAt) {
      throw fail(409, "Restore archived engagement first");
    }
  }

  if (engagementCreated) {
    await crm.audit(
      actor,
      "manual-prospect-created",
      engagementId,
      {
        source: prospect.source,
        targetId: prospect.targetId,
        provisional: contact.provisional
      }
    );
  }

  const saved = await crm.store.get(
    "engagements",
    engagementId
  );

  return {
    contactId,
    engagementId,
    contactCreated,
    engagementCreated,
    stage: saved.value.stage
  };
}

module.exports = {
  createManualProspect
};
