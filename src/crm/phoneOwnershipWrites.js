"use strict";

const {
  identityId
}=require("./contactIdentityRegistry");

const {
  phoneIdentityRepresentations
}=require("./phoneIdentityRepresentations");

const fail=()=>Object.assign(
  Error("Phone identity requires reconciliation"),
  {status:409}
);

function equivalentPhone(left,right){

  if(typeof left!=="string" ||
     typeof right!=="string" ||
     !left ||
     !right){

    return false;
  }

  try{

    const a=phoneIdentityRepresentations(left);
    const b=phoneIdentityRepresentations(right);

    return a.some(value=>b.includes(value));

  }catch(error){

    if(error.status===400){
      return false;
    }

    throw error;
  }
}

async function preparePhoneOwnershipWrites({
  crm,
  contactId,
  phone,
  actor,
  timestamp
}){

  const writes=[];
  const guards=[];

  const representations=
    phoneIdentityRepresentations(phone);

  for(const value of representations){

    const id=identityId(crm.scope,{
      type:"phone",
      value
    });

    const row=await crm.store.get(
      "contactidentities",id
    );

    if(row){

      if(
        row.value.id!==id ||
        row.value.scope!==crm.scope ||
        row.value.contactId!==contactId ||
        row.value.type!=="phone" ||
        row.value.matchingOnly===true ||
        row.value.revokedAt ||
        row.value.retiredAt
      ){
        throw fail();
      }

      guards.push({
        operation:"assertVersion",
        collection:"contactidentities",
        id,
        expectedVersion:row.version
      });

      continue;
    }

    writes.push({
      operation:"create",
      collection:"contactidentities",
      id,
      value:{
        id,
        scope:crm.scope,
        contactId,
        type:"phone",
        source:"",
        createdAt:timestamp,
        createdBy:actor,
        revokedAt:null
      }
    });
  }

  return {writes,guards};
}

async function preparePhoneRevocationWrites({
  crm,
  contactId,
  phone,
  actor,
  timestamp
}){

  const writes=[];

  for(const value of phoneIdentityRepresentations(phone)){

    const id=identityId(crm.scope,{
      type:"phone",
      value
    });

    const row=await crm.store.get(
      "contactidentities",id
    );

    if(row && (
      row.value.id!==id ||
      row.value.scope!==crm.scope ||
      row.value.contactId!==contactId ||
      row.value.type!=="phone" ||
      row.value.matchingOnly===true ||
      row.value.revokedAt ||
      row.value.retiredAt
    )){
      throw fail();
    }

    const record=row?.value || {
      id,
      scope:crm.scope,
      contactId,
      type:"phone",
      source:"",
      createdAt:timestamp,
      createdBy:actor
    };

    writes.push({
      operation:row?"replace":"create",
      collection:"contactidentities",
      id,
      ...(row
        ?{expectedVersion:row.version}
        :{}),
      value:{
        ...record,
        revokedAt:timestamp,
        revokedBy:actor
      }
    });
  }

  return writes;
}

module.exports={
  equivalentPhone,
  preparePhoneOwnershipWrites,
  preparePhoneRevocationWrites
};
