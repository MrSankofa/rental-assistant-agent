"use strict";

const {
  identitySuspended
}=require("./contactIdentitySuspension");

const crypto = require("crypto");

const { resolveIdentity } =
  require("./contactIdentityRegistry");

const { isApprovedProperty } =
  require("./calendlyEventRegistry");


const hash = value =>
  crypto.createHash("sha256").update(value).digest("hex");


async function loadApprovedPropertyCandidates(
  crm,email,propertyId
) {
  const empty = () => ({
    complete:true,
    contacts:[],
    engagements:[]
  });

  if (!isApprovedProperty(propertyId) ||
      !["rental-staging","rental-live"].includes(crm.scope) ||
      typeof email !== "string" ||
      email.length > 254 ||
      !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) {
    return empty();
  }

  let identity;

  try {
    identity = await resolveIdentity(crm,{
      type:"email",
      value:email
    });
  } catch (error) {
    // Identity conflicts require review, not fallback matching.
    if (error.status === 409 || error.status === 400) {
      return empty();
    }

    throw error;
  }

  if (!identity?.contactId ||
      !/^c_[0-9a-f]{40}$/.test(identity.contactId)) {
    return empty();
  }

  const contactId = identity.contactId;

  const contact = (
    await crm.store.get("contacts",contactId)
  )?.value;

  if (!contact ||
      contact.id !== contactId ||
      contact.archivedAt ||
      identitySuspended(contact,"email") ||
      (contact.scope && contact.scope !== crm.scope) ||
      contact.email?.trim().toLowerCase() !== email) {
    return empty();
  }

  const engagementId =
    "e_" + hash(
      contactId + "|rental|" + propertyId
    ).slice(0,40);

  const engagement = (
    await crm.store.get("engagements",engagementId)
  )?.value;

  const eligible =
    engagement?.id === engagementId &&
    engagement.contactId === contactId &&
    engagement.domain === "rental" &&
    engagement.targetId === propertyId &&
    !engagement.archivedAt &&
    (!engagement.scope || engagement.scope === crm.scope);

  return {
    complete:true,
    contacts:[contact],
    engagements:eligible ? [engagement] : []
  };
}

function makeCalendlyCandidateLookup(crm) {
  if (!crm?.store || typeof crm.store.get !== "function" ||
      typeof crm.scope !== "string" || !crm.scope) {
    throw new Error("CRM unavailable");
  }

  return async function loadCrmCandidates({ email, propertyId }) {
    const normalized = typeof email === "string"
      ? email.trim().toLowerCase()
      : "";

    if (propertyId !== undefined) {
      return loadApprovedPropertyCandidates(
        crm,normalized,propertyId
      );
    }

    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(normalized)) {
      return {
        complete: true,
        contacts: [],
        engagements: []
      };
    }

    // These IDs match CRM.intake in workflows.js.
    // Two direct reads; no collection scan.
    const contactId =
      "c_" + hash(crm.scope + "|" + normalized).slice(0, 40);

    const contactRow =
      await crm.store.get("contacts", contactId);

    if (!contactRow ||
        contactRow.value.id !== contactId ||
        identitySuspended(contactRow.value,"email") ||
        contactRow.value.email?.trim().toLowerCase() !== normalized) {
      return {
        complete: true,
        contacts: [],
        engagements: []
      };
    }

    const engagementId =
      "e_" + hash(contactId + "|rental|ziegler").slice(0, 40);

    const engagementRow =
      await crm.store.get("engagements", engagementId);

    const engagement = engagementRow?.value;

    const matchingEngagement =
      engagement?.id === engagementId &&
      engagement.contactId === contactId &&
      engagement.domain === "rental" &&
      engagement.targetId === "ziegler"
        ? [engagement]
        : [];

    return {
      complete: true,
      contacts: [contactRow.value],
      engagements: matchingEngagement
    };
  };
}

module.exports = { makeCalendlyCandidateLookup };
