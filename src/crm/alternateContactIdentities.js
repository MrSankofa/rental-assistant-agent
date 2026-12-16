"use strict";

const crypto=require("crypto");

const {StoreConflict}=require("./storage");

const {
  identityId
}=require("./contactIdentityRegistry");

const {
  normalizeAlternateIdentity,
  identityFingerprint,
  validateIdentityOperation,
  identityPermissions
}=require("./alternateIdentityPolicy");

const fail=(status,message)=>
  Object.assign(Error(message),{status});

const SCOPES=new Set([
  "rental-live",
  "rental-staging"
]);

function authorize(crm,actor){
  if(!crm?.store ||
     !SCOPES.has(crm.scope) ||
     !/^staff:accounts\.google\.com:[0-9]{6,30}$/
       .test(actor || "")){
    throw fail(403,"Verified staff identity required");
  }
}

async function loadContact(crm,contactId){
  if(!/^c_[a-f0-9]{40}$/.test(contactId || "")){
    throw fail(400,"Invalid contact reference");
  }

  const row=await crm.store.get(
    "contacts",contactId
  );

  if(!row){
    throw fail(404,"Contact unavailable");
  }

  if(row.value.id!==contactId ||
     row.value.archivedAt ||
     (row.value.scope &&
      row.value.scope!==crm.scope)){
    throw fail(409,"Contact requires reconciliation");
  }

  return row;
}

function representations(input){
  const identity=normalizeAlternateIdentity(input);
  const values=new Set([identity.value]);

  if(identity.type==="phone" &&
     /^\+1[0-9]{10}$/.test(identity.value)){
    values.add(identity.value.slice(1));
    values.add(identity.value.slice(2));
  }

  return [...values].map(value=>({
    type:identity.type,
    value
  }));
}

function legacyId(scope,value){
  return "c_"+crypto.createHash("sha256")
    .update(scope+"|"+value)
    .digest("hex").slice(0,40);
}

async function inspectOwnership(crm,input){
  const identity=normalizeAlternateIdentity(input);
  const owners=new Set();
  const registry=[];

  for(const representation of representations(identity)){
    const id=identityId(
      crm.scope,representation
    );

    const row=await crm.store.get(
      "contactidentities",id
    );

    if(row){
      if(row.value.id!==id ||
         row.value.scope!==crm.scope ||
         row.value.type!==identity.type ||
         !/^c_[a-f0-9]{40}$/.test(
           row.value.contactId || ""
         )){
        throw fail(409,"Identity registry requires review");
      }

      owners.add(row.value.contactId);
    }

    registry.push({id,row,representation});

    const legacy=await crm.store.get(
      "contacts",
      legacyId(crm.scope,representation.value)
    );

    if(legacy){
      const {
        inspectLegacyReleaseEvidence
      }=require("./canonicalIdentityRelease");

      const markers=legacy.value.releasedLegacyIdentities;

      if(markers!==undefined &&
         !Array.isArray(markers)){
        throw fail(409,"Legacy release inventory requires review");
      }

      if(legacy.value.id!==legacyId(
        crm.scope,representation.value
      )){
        throw fail(409,"Legacy contact requires review");
      }

      const marked=Array.isArray(markers) &&
        markers.some(marker=>marker?.identityId===id);

      if(marked){
        const evidence=await inspectLegacyReleaseEvidence(
          crm,representation
        );

        if(!evidence.released){
          owners.add(legacy.value.id);
        }
      }else{
        owners.add(legacy.value.id);
      }
    }
  }

  // Legacy contacts may have been created using another
  // identifier, so their phone or email cannot always
  // be discovered through a deterministic contact key.

  const contacts=await crm.store.list("contacts",1001);

  if(contacts.length>1000){
    throw fail(409,"Identity ownership coverage requires review");
  }

  for(const contact of contacts){

    if(!contact ||
       !/^c_[a-f0-9]{40}$/.test(contact.id || "") ||
       (contact.scope && contact.scope!==crm.scope)){
      throw fail(409,"Historical contact requires review");
    }

    let records;

    try{
      records=recordsFor(crm,contact);
    }catch(_){
      throw fail(409,"Historical identity inventory requires review");
    }

    if(records.some(record=>
      record.type===identity.type &&
      record.value===identity.value
    )){
      owners.add(contact.id);
    }
  }

  if(owners.size>1){
    throw fail(409,"Conflicting identity ownership");
  }

  return {
    identity,
    owner:[...owners][0] || null,
    registry
  };
}

function recordsFor(crm,contact){
  const stored=contact.alternateIdentities || [];

  if(!Array.isArray(stored) ||
     stored.length>30){
    throw fail(409,"Contact identity inventory requires review");
  }

  const records=new Map();

  for(const record of stored){
    const identity=normalizeAlternateIdentity(record);
    const id=identityFingerprint(crm.scope,identity);

    if(record.id!==id ||
       records.has(id)){
      throw fail(409,"Contact identity inventory requires review");
    }

    records.set(id,{
      ...record,
      ...identity,
      primary:false
    });
  }

  for(const type of ["email","phone"]){
    if(!contact[type]) continue;

    const identity=normalizeAlternateIdentity({
      type,
      value:contact[type]
    });

    const id=identityFingerprint(
      crm.scope,identity
    );

    const previous=records.get(id);

    if(previous?.retiredAt){
      throw fail(409,"Primary identity requires review");
    }

    records.set(id,{
      ...previous,
      id,
      ...identity,
      purpose:previous?.purpose || "personal",
      primary:true,
      retiredAt:null
    });
  }

  return [...records.values()];
}

async function inspectContactIdentities(
  crm,contactId,{actor}={}
){
  authorize(crm,actor);

  const row=await loadContact(
    crm,contactId
  );

  return {
    contactId,
    version:row.version,
    identities:recordsFor(crm,row.value)
      .map(record=>({
        ...record,
        permissions:identityPermissions(record)
      }))
  };
}

async function resolveReconciliationIdentity(
  crm,input
){
  if(!crm?.store ||
     !SCOPES.has(crm.scope)){
    throw fail(403,"Invalid reconciliation scope");
  }

  const ownership=await inspectOwnership(
    crm,input
  );

  if(!ownership.owner){
    return null;
  }

  const contact=await loadContact(
    crm,ownership.owner
  );

  const id=identityFingerprint(
    crm.scope,ownership.identity
  );

  const record=recordsFor(crm,contact.value)
    .find(identity=>identity.id===id);

  if(!record ||
     !identityPermissions(record).matching){
    throw fail(409,"Identity requires reconciliation");
  }

  const {
    identitySuspended
  }=require("./contactIdentitySuspension");

  if(
    record.primary===true &&
    identitySuspended(
      contact.value,
      record.type
    )
  ){
    throw fail(
      409,
      "Suspended identity requires reconciliation"
    );
  }

  for(const entry of ownership.registry){
    if(entry.row?.value.revokedAt ||
       entry.row?.value.retiredAt){
      throw fail(409,"Identity requires reconciliation");
    }
  }

  return {
    contactId:ownership.owner,
    identityId:id,
    primary:record.primary,
    purpose:record.purpose
  };
}

async function registryWrites({
  crm,
  contactId,
  record,
  actor,
  timestamp,
  primary=false,
  retiring=false
}){
  const ownership=await inspectOwnership(
    crm,record
  );

  if(ownership.owner &&
     ownership.owner!==contactId){
    throw fail(409,"Identity belongs to another contact");
  }

  const writes=[];

  for(const entry of ownership.registry){
    const existing=entry.row?.value;

    if(existing &&
       (
         existing.revokedAt ||
         existing.retiredAt ||
         existing.contactId!==contactId
       )){
      throw fail(409,"Existing identity requires reconciliation");
    }

    const value={
      ...(existing || {}),
      id:entry.id,
      scope:crm.scope,
      contactId,
      type:record.type,
      source:existing?.source || "",
      createdAt:existing?.createdAt || timestamp,
      createdBy:existing?.createdBy || actor,
      purpose:record.purpose,
      matchingOnly:!primary,
      revokedAt:retiring?timestamp:null,
      retiredAt:retiring?timestamp:null,
      updatedAt:timestamp,
      updatedBy:actor
    };

    writes.push({
      operation:entry.row?"replace":"create",
      collection:"contactidentities",
      id:entry.id,
      ...(entry.row
        ?{expectedVersion:entry.row.version}
        :{}),
      value
    });

  }

  const {
    prepareDeterministicOwnershipGuards
  }=require("./deterministicOwnershipGuards");

  writes.push(
    ...await prepareDeterministicOwnershipGuards({
      crm,
      identity:record,
      contactId
    })
  );

  return writes;
}

async function manageContactIdentity(
  crm,contactId,input,
  {actor,now=new Date()}={}
){
  authorize(crm,actor);

  const operation=validateIdentityOperation(input);

  if(!(now instanceof Date) ||
     !Number.isFinite(now.getTime())){
    throw fail(400,"Invalid identity operation clock");
  }

  const row=await loadContact(
    crm,contactId
  );

  if(row.version!==operation.expectedVersion){
    throw fail(409,"Contact changed; refresh before editing");
  }

  const timestamp=now.toISOString();

  const records=recordsFor(
    crm,row.value
  );

  const next={...row.value};
  const writes=[];

  let affected;

  if(operation.action==="make-primary"){
    const {
      identitySuspended
    }=require("./contactIdentitySuspension");

    const target=recordsFor(
      crm,row.value
    ).find(record=>
      record.id===operation.identityId
    );

    if(target &&
       identitySuspended(row.value,target.type)){
      throw fail(
        409,
        "Use identity correction before replacing a suspended primary identity"
      );
    }
  }

  if(operation.action==="add"){
    const id=identityFingerprint(
      crm.scope,operation.identity
    );

    if(records.some(record=>record.id===id)){
      throw fail(409,"Identity already recorded");
    }

    if(records.length>=30){
      throw fail(409,"Contact identity inventory is full");
    }

    affected={
      id,
      ...operation.identity,
      purpose:operation.purpose,
      primary:false,
      addedAt:timestamp,
      addedBy:actor,
      retiredAt:null
    };

    writes.push(...await registryWrites({
      crm,
      contactId,
      record:affected,
      actor,
      timestamp
    }));

    records.push(affected);

  }else{
    affected=records.find(
      record=>record.id===operation.identityId
    );

    if(!affected || affected.retiredAt){
      throw fail(409,"Identity unavailable");
    }

    if(operation.action==="retire"){
      if(affected.primary){
        throw fail(409,"Select a replacement primary identity first");
      }

      writes.push(...await registryWrites({
        crm,
        contactId,
        record:affected,
        actor,
        timestamp,
        retiring:true
      }));

      affected.retiredAt=timestamp;
      affected.retiredBy=actor;

    }else{
      if(affected.primary){
        throw fail(409,"Identity is already primary");
      }

      if(!["personal","alternate"]
        .includes(affected.purpose)){
        throw fail(409,"Historical and relay identities cannot be primary");
      }

      const previous=records.find(record=>
        record.type===affected.type &&
        record.primary
      );

      if(previous){
        previous.primary=false;
        previous.purpose="historical";

        writes.push(...await registryWrites({
          crm,
          contactId,
          record:previous,
          actor,
          timestamp
        }));
      }

      affected.primary=true;
      affected.purpose="personal";

      writes.push(...await registryWrites({
        crm,
        contactId,
        record:affected,
        actor,
        timestamp,
        primary:true
      }));

      next[affected.type]=affected.value;

      next.identityEpoch=crypto
        .randomBytes(20).toString("hex");
      next.authenticationNotBefore=timestamp;

      const channel=affected.type==="phone"
        ?"sms":"email";

      next.consent={
        ...next.consent,
        [channel]:false
      };

      if(next.preferredChannel===channel){
        next.preferredChannel="none";
      }
    }
  }

  next.alternateIdentities=records;
  next.provisional=!next.email && !next.phone;
  next.updatedAt=timestamp;
  next.updatedBy=actor;

  const auditId=crypto.randomBytes(16)
    .toString("hex");

  writes.push(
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
        type:"contact-identity-managed",
        entityId:contactId,
        at:timestamp,
        details:{
          action:operation.action,
          identityId:affected.id,
          identityType:affected.type,
          purpose:affected.purpose
        }
      }
    }
  );

  try{
    await crm.store.commit(writes);
  }catch(error){
    if(error instanceof StoreConflict){
      throw fail(
        409,
        "Concurrent contact or identity change; refresh and retry"
      );
    }

    throw error;
  }

  return {
    contactId,
    action:operation.action,
    identityId:affected.id,
    updated:true,
    deliveryEnabled:false
  };
}

module.exports={
  inspectContactIdentities,
  manageContactIdentity,
  resolveReconciliationIdentity,
  // Shared internal transaction planning primitives.
  authorize,
  loadContact,
  representations,
  legacyId,
  inspectOwnership,
  recordsFor,
  registryWrites
};
