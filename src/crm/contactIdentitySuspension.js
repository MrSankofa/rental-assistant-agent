"use strict";

const crypto=require("crypto");

const TYPES=new Set([
  "email",
  "phone"
]);

const fail=(status,message)=>
  Object.assign(Error(message),{status});

function identitySuspended(
  contact,type
){
  if(!TYPES.has(type)){
    return true;
  }

  if(!contact){
    return false;
  }

  const inventory=contact.identitySuspensions;

  if(inventory===undefined ||
     inventory===null){
    return false;
  }

  if(typeof inventory!=="object" ||
     Array.isArray(inventory)){
    return true;
  }

  if(!Object.hasOwn(inventory,type)){
    return false;
  }

  // Malformed records must not silently enable
  // authentication or communication.

  return true;
}

function validate(input){
  const allowed=new Set([
    "type",
    "expectedVersion",
    "reason",
    "confirmed"
  ]);

  if(!input ||
     typeof input!=="object" ||
     Array.isArray(input) ||
     !TYPES.has(input.type) ||
     input.confirmed!==true ||
     typeof input.expectedVersion!=="string" ||
     !input.expectedVersion ||
     typeof input.reason!=="string" ||
     input.reason.trim().length<3 ||
     input.reason.length>300 ||
     Object.keys(input).some(
       key=>!allowed.has(key)
     )){
    throw fail(
      400,
      "Confirmed versioned identity operation required"
    );
  }

  return input;
}

async function changeSuspension(
  crm,
  contactId,
  input,
  suspend,
  {actor,now=new Date()}={}
){
  // Lazy imports prevent circular initialization
  // through the shared identity registry.

  const {
    authorize,
    loadContact
  }=require("./alternateContactIdentities");

  const {
    identityFingerprint
  }=require("./alternateIdentityPolicy");

  const {
    StoreConflict
  }=require("./storage");

  authorize(crm,actor);

  const operation=validate(input);

  if(!(now instanceof Date) ||
     !Number.isFinite(now.getTime())){
    throw fail(400,"Invalid suspension clock");
  }

  const row=await loadContact(
    crm,contactId
  );

  if(row.version!==operation.expectedVersion){
    throw fail(
      409,
      "Contact changed; refresh before editing"
    );
  }

  const type=operation.type;

  if(!row.value[type]){
    throw fail(
      409,
      "Primary contact method unavailable"
    );
  }

  const identityId=identityFingerprint(
    crm.scope,{
      type,
      value:row.value[type]
    }
  );

  const current=row.value.identitySuspensions;

  if(current!==undefined &&
     current!==null &&
     (
       typeof current!=="object" ||
       Array.isArray(current)
     )){
    throw fail(
      409,
      "Identity suspension state requires review"
    );
  }

  const inventory={
    ...(current || {})
  };

  const previous=inventory[type];

  const timestamp=now.toISOString();

  if(suspend){
    if(Object.hasOwn(inventory,type)){
      throw fail(
        409,
        "Identity is already suspended"
      );
    }

    inventory[type]={
      identityId,
      suspendedAt:timestamp,
      suspendedBy:actor
    };

  }else{
    if(!previous ||
       previous.identityId!==identityId ||
       typeof previous.suspendedAt!=="string" ||
       !Number.isFinite(Date.parse(previous.suspendedAt)) ||
       !/^staff:accounts\.google\.com:[0-9]{6,30}$/
         .test(previous.suspendedBy || "")){
      throw fail(
        409,
        "Suspended identity requires reconciliation"
      );
    }

    delete inventory[type];
  }

  const next={
    ...row.value,
    identitySuspensions:inventory,
    identityEpoch:crypto
      .randomBytes(20)
      .toString("hex"),
    authenticationNotBefore:timestamp,
    updatedAt:timestamp,
    updatedBy:actor
  };

  // Preserve all consent, opt-out and contact
  // preferences. Suspension is not consent.

  const auditId=crypto
    .randomBytes(16)
    .toString("hex");

  try{
    await crm.store.commit([
      {
        operation:"replace",
        collection:"contacts",
        id:contactId,
        expectedVersion:row.version,
        value:next
      },
      {
        operation:"create",
        collection:"audits",
        id:auditId,
        value:{
          id:auditId,
          scope:crm.scope,
          actor,
          entityId:contactId,
          type:suspend
            ?"primary-contact-identity-suspended"
            :"primary-contact-identity-restored",
          at:timestamp,
          details:{
            identityType:type,
            identityId,
            identityEpochRotated:true,
            consentChanged:false
          }
        }
      }
    ]);

  }catch(error){
    if(error instanceof StoreConflict){
      throw fail(
        409,
        "Concurrent contact change; refresh and retry"
      );
    }

    throw error;
  }

  return {
    contactId,
    identityType:type,
    suspended:suspend,
    identityEpochRotated:true,
    consentChanged:false,
    deliveryEnabled:false
  };
}

function suspendPrimaryIdentity(
  crm,contactId,input,options={}
){
  return changeSuspension(
    crm,contactId,input,true,options
  );
}

function restorePrimaryIdentity(
  crm,contactId,input,options={}
){
  return changeSuspension(
    crm,contactId,input,false,options
  );
}

module.exports={
  identitySuspended,
  suspendPrimaryIdentity,
  restorePrimaryIdentity
};
