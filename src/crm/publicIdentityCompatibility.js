"use strict";

const crypto = require("crypto");
const {resolveIdentity} =
  require("./contactIdentityRegistry");

const {
  equivalentPhone
}=require("./phoneOwnershipWrites");

const fail = () => Object.assign(
  new Error("Existing contact requires staff review"),
  {status: 409}
);

async function resolvePublicContactId(crm, contact) {
  const legacyId = "c_" + crypto
    .createHash("sha256")
    .update(crm.scope + "|" + (
      contact.email || contact.phone
    ))
    .digest("hex").slice(0, 40);

  // Preserve existing non-rental and legacy test scopes.
  if (!["rental-live", "rental-staging"].includes(
    crm.scope
  )) {
    return legacyId;
  }

  const owners = new Set();

  for (const type of ["email", "phone"]) {
    if (!contact[type]) continue;

    const result = await resolveIdentity(crm, {
      type,
      value: contact[type]
    });

    if (result) owners.add(result.contactId);
  }

  if (owners.size > 1) throw fail();

  let contactId = owners.size
    ? [...owners][0]
    : legacyId;

  if(!owners.size){
    const legacy=await crm.store.get(
      "contacts",legacyId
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
          type:contact.email?"email":"phone",
          value:contact.email || contact.phone
        }
      );

      if(release.released){
        contactId=release.allocationId;
      }
    }
  }

  const row = await crm.store.get(
    "contacts", contactId
  );

  if (row) {
    const existing = row.value;

    if (
      existing.archivedAt ||
      (existing.scope && existing.scope !== crm.scope)
    ) {
      throw fail();
    }

    for (const type of ["email", "phone"]) {
      if (
        contact[type] &&
        existing[type] !== contact[type] &&
        !(type==="phone" &&
          equivalentPhone(
            existing[type],contact[type]
          ))
      ) {
        throw fail();
      }
    }
  }

  return contactId;
}

module.exports = {resolvePublicContactId};
