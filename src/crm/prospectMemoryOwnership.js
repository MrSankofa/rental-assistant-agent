"use strict";

const fail=()=>Object.assign(
  Error("Private prospect memory unavailable"),
  {status:403}
);

function ownershipBinding(engagement,contact){

  if(!engagement ||
     !contact ||
     !/^e_[a-f0-9]{40}$/.test(
       engagement.id || ""
     ) ||
     !/^c_[a-f0-9]{40}$/.test(
       contact.id || ""
     ) ||
     engagement.contactId!==contact.id ||
     engagement.domain!=="rental" ||
     !["ziegler","virginia"].includes(
       engagement.targetId
     ) ||
     engagement.archivedAt ||
     engagement.supersededBy ||
     contact.archivedAt){

    throw fail();

  }

  return {
    ownershipSchemaVersion:1,
    contactId:contact.id,
    engagementId:engagement.id,
    propertyId:engagement.targetId,
    identityEpoch:contact.identityEpoch || null,
    sessionEpoch:engagement.sessionEpoch || null
  };

}

function matchesOwnership(record,binding){

  if(!record || !binding){
    return false;
  }

  return Object.keys(binding).every(key=>
    Object.hasOwn(record,key) &&
    record[key]===binding[key]
  );

}

module.exports={
  ownershipBinding,
  matchesOwnership
};
