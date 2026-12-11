"use strict";

const crypto=require("crypto");

const {
  resolveReconciliationIdentity,
  recordsFor
}=require("./alternateContactIdentities");

const {
  normalizeAlternateIdentity,
  identityFingerprint,
  identityPermissions
}=require("./alternateIdentityPolicy");

const {
  identitySuspended
}=require("./contactIdentitySuspension");

const {
  isApprovedProperty
}=require("./calendlyEventRegistry");

const SCOPES=new Set([
  "rental-staging",
  "rental-live"
]);

function normalizeEmail(value){

  try{

    return normalizeAlternateIdentity({
      type:"email",
      value
    }).value;

  }catch(_){

    return "";
  }
}

function reconciliationIdentityFingerprint(
  scope,email
){

  return identityFingerprint(
    scope,
    normalizeAlternateIdentity({
      type:"email",
      value:email
    })
  );
}

function reconciliationContactMatches(
  crm,contact,email
){

  const normalized=normalizeEmail(email);

  if(
    !normalized ||
    !SCOPES.has(crm?.scope) ||
    !contact ||
    !/^c_[a-f0-9]{40}$/
      .test(contact.id || "") ||
    contact.archivedAt ||
    (
      contact.scope &&
      contact.scope!==crm.scope
    ) ||
    identitySuspended(contact,"email")
  ){

    return false;
  }

  if(crm.scope==="rental-staging" &&
     (
       !/^Fictional\s+/i.test(contact.name || "") ||
       !/@example\.test$/i.test(normalized) ||
       !/@example\.test$/i.test(contact.email || "") ||
       contact.phone
     )){

    return false;
  }

  try{

    return recordsFor(crm,contact)
      .some(record=>
        record.type==="email" &&
        record.value===normalized &&
        !record.retiredAt &&
        identityPermissions(record).matching===true
      );

  }catch(_){

    return false;
  }
}

function makeCalendlyReconciliationLookup(crm){

  if(!crm?.store ||
     !SCOPES.has(crm.scope)){

    throw Error(
      "Reconciliation workspace unavailable"
    );
  }

  const empty=()=>({
    complete:true,
    contacts:[],
    engagements:[]
  });

  return async function lookup({
    email,
    propertyId
  }={}){

    const normalized=
      normalizeEmail(email);

    if(!normalized ||
       !isApprovedProperty(propertyId)){

      return empty();
    }

    let identity;

    try{

      identity=await resolveReconciliationIdentity(
        crm,{
          type:"email",
          value:normalized
        }
      );

    }catch(error){

      if([400,404,409].includes(error.status)){

        return empty();
      }

      throw error;
    }

    if(!identity?.contactId){

      return empty();
    }

    const contact=(
      await crm.store.get(
        "contacts",
        identity.contactId
      )
    )?.value;

    if(
      contact?.id!==identity.contactId ||
      !reconciliationContactMatches(
        crm,contact,normalized
      )
    ){

      return empty();
    }

    const engagementId=
      "e_"+crypto
        .createHash("sha256")
        .update(
          identity.contactId+
          "|rental|"+
          propertyId
        )
        .digest("hex")
        .slice(0,40);

    const engagement=(
      await crm.store.get(
        "engagements",
        engagementId
      )
    )?.value;

    const eligible=Boolean(
      engagement &&
      engagement.id===engagementId &&
      engagement.contactId===identity.contactId &&
      engagement.domain==="rental" &&
      engagement.targetId===propertyId &&
      !engagement.archivedAt &&
      !engagement.supersededBy &&
      (
        !engagement.scope ||
        engagement.scope===crm.scope
      )
    );

    return {
      complete:true,
      contacts:[contact],
      engagements:eligible
        ?[engagement]
        :[]
    };
  };
}

module.exports={
  makeCalendlyReconciliationLookup,
  reconciliationContactMatches,
  reconciliationIdentityFingerprint
};
