"use strict";

const {
  normalizeIdentity
}=require("./contactIdentityRegistry");

const {
  legacyContactId,
  inspectLegacyReleaseEvidence
}=require("./canonicalIdentityRelease");

const {
  phoneIdentityRepresentations
}=require("./phoneIdentityRepresentations");

const fail=()=>Object.assign(
  Error("Deterministic identity ownership requires reconciliation"),
  {status:409}
);

async function prepareDeterministicOwnershipGuards({
  crm,
  identity:input,
  contactId
}){

  const identity=normalizeIdentity(input);

  if(identity.type==="external"){
    return [];
  }

  const representations=identity.type==="phone"
    ?phoneIdentityRepresentations(identity.value)
    :[identity.value];

  const guards=[];

  for(const value of representations){

    const representation={
      type:identity.type,
      value
    };

    const id=legacyContactId(
      crm.scope,representation
    );

    // The destination contact is protected by its
    // own atomic create or version-checked replacement.
    if(id===contactId){
      continue;
    }

    const row=await crm.store.get("contacts",id);

    if(!row){
      guards.push({
        operation:"assertAbsent",
        collection:"contacts",
        id
      });

      continue;
    }

    if(row.value.id!==id ||
       typeof row.version!=="string" ||
       !row.version){
      throw fail();
    }

    const evidence=await inspectLegacyReleaseEvidence(
      crm,representation
    );

    if(!evidence.released){
      throw fail();
    }

    // A change between reads must not be accepted.
    // The original version is also asserted at commit.
    const verified=await crm.store.get("contacts",id);

    if(!verified ||
       verified.version!==row.version){
      throw fail();
    }

    guards.push({
      operation:"assertVersion",
      collection:"contacts",
      id,
      expectedVersion:row.version
    });
  }

  return guards;
}

module.exports={
  prepareDeterministicOwnershipGuards
};
