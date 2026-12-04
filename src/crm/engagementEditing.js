"use strict";

const crypto=require("crypto");
const {StoreConflict}=require("./storage");

const fail=(status,message)=>
  Object.assign(Error(message),{status});

const properties=new Set(["virginia","ziegler"]);

const hash=value=>crypto.createHash("sha256")
  .update(value).digest("hex").slice(0,40);

async function load(crm,id,actor){
  if(!["rental-live","rental-staging"]
       .includes(crm?.scope) ||
     !/^staff:accounts\.google\.com:[0-9]{6,30}$/
       .test(actor || "")){
    throw fail(403,"Verified staff required");
  }

  if(!/^e_[a-f0-9]{40}$/.test(id || "")){
    throw fail(400,"Invalid engagement");
  }

  const row=await crm.store.get("engagements",id);

  if(!row)throw fail(404,"Inquiry not found");

  const e=row.value;

  if(e.id!==id ||
     e.domain!=="rental" ||
     e.archivedAt ||
     !properties.has(e.targetId) ||
     (e.scope && e.scope!==crm.scope)){
    throw fail(409,"Inquiry requires review");
  }

  const contact=await crm.store.get(
    "contacts",e.contactId
  );

  if(!contact ||
     contact.value.archivedAt ||
     contact.value.id!==e.contactId ||
     (contact.value.scope &&
      contact.value.scope!==crm.scope)){
    throw fail(409,"Contact requires review");
  }

  return {row,e,contact};
}

async function inspectEngagement(
  crm,id,{actor}={}
){
  const {row,e}=await load(crm,id,actor);

  return {
    engagementId:id,
    targetId:e.targetId,
    stage:e.stage,
    interest:e.interest || "",
    source:e.source || "",
    staffNotes:e.staffNotes || "",
    version:row.version,
    propertyCorrectionAvailable:
      e.stage==="CONTACT_CAPTURED" &&
      !e.activeTourBookingId &&
      !e.application &&
      !e.handoff &&
      !e.parallelMoveIn
  };
}

async function dependencies(crm,e){
  for(const collection of [
    "bookings",
    "tasks",
    "manualtouroperations",
    "returnlinks",
    "prospectsessions",
    "prospectconversations",
    "lease-owner-drafts",
    "lease-owner-draft-approvals"
  ]){
    const records=await crm.store.list(
      collection,1001
    );

    if(records.length>1000){
      throw fail(409,"Dependency inventory incomplete");
    }

    if(records.some(r=>r.engagementId===e.id)){
      throw fail(
        409,
        "Property correction requires review of "+
        collection
      );
    }
  }
}

async function editEngagement(
  crm,id,input,{actor}={}
){
  const {row,e,contact}=await load(
    crm,id,actor
  );

  const allowed=new Set([
    "targetId","interest","source","staffNotes",
    "expectedVersion","confirmed"
  ]);

  if(!input ||
     typeof input!=="object" ||
     Array.isArray(input) ||
     input.confirmed!==true ||
     Object.keys(input).some(k=>!allowed.has(k))){
    throw fail(400,"Invalid confirmed edit");
  }

  if(input.expectedVersion!==row.version){
    throw fail(409,"Inquiry changed; reload first");
  }

  const patch={};

  if(Object.hasOwn(input,"targetId")){
    if(!properties.has(input.targetId)){
      throw fail(400,"Unknown property");
    }

    patch.targetId=input.targetId;
  }

  for(const [key,max] of [
    ["interest",200],
    ["source",80],
    ["staffNotes",2000]
  ]){
    if(!Object.hasOwn(input,key))continue;

    if(typeof input[key]!=="string" ||
       input[key].trim().length>max ||
       (key!=="staffNotes" &&
        !input[key].trim())){
      throw fail(400,"Invalid "+key);
    }

    patch[key]=input[key].trim();
  }

  const changedFields=Object.keys(patch)
    .filter(k=>patch[k] !== (e[k] || ""));

  if(!changedFields.length){
    return {
      updated:false,
      engagementId:id
    };
  }

  if(changedFields.includes("source") &&
     e.externalReference){
    throw fail(
      409,
      "External source identity requires reconciliation"
    );
  }

  const now=new Date().toISOString();
  const next={...e,...patch,updatedAt:now};

  const propertyChanged=
    next.targetId!==e.targetId;

  const writes=[];
  let nextId=id;

  if(propertyChanged){
    if(e.stage!=="CONTACT_CAPTURED" ||
       e.activeTourBookingId ||
       e.application ||
       e.handoff ||
       e.parallelMoveIn){
      throw fail(
        409,
        "Resolve existing rental workflow before changing property"
      );
    }

    await dependencies(crm,e);

    nextId="e_"+hash(
      e.contactId+"|rental|"+next.targetId
    );

    if(await crm.store.get(
      "engagements",nextId
    )){
      throw fail(
        409,
        "Contact already has an inquiry for that property"
      );
    }

    const correction={
      at:now,
      actor,
      stage:e.stage,
      type:"property-corrected",
      previousPropertyId:e.targetId,
      propertyId:next.targetId
    };

    // Preserve the original inquiry and audit references.
    // Withdraw it so legacy schedulers do not treat it
    // as an active rental inquiry.
    writes.push({
      operation:"replace",
      collection:"engagements",
      id,
      expectedVersion:row.version,
      value:{
        ...e,
        archivedAt:now,
        archivedBy:actor,
        archiveReason:"Incorrect property selection",
        supersededBy:nextId,
        stage:"WITHDRAWN",
        nextAction:"",
        nextActionOwner:"",
        nextActionAt:null,
        updatedAt:now,
        history:[
          ...(e.history || []),
          {...correction,stage:"WITHDRAWN"}
        ]
      }
    });

    writes.push({
      operation:"create",
      collection:"engagements",
      id:nextId,
      value:{
        ...next,
        id:nextId,
        correctedFrom:id,
        nextAction:"Staff review corrected rental inquiry",
        nextActionOwner:"staff",
        nextActionAt:now,
        history:[
          ...(e.history || []),
          correction
        ]
      }
    });

    // Coordinate against concurrent contact edits
    // and atomic public/manual intake.
    writes.push({
      operation:"replace",
      collection:"contacts",
      id:e.contactId,
      expectedVersion:contact.version,
      value:contact.value
    });

    const interactionId=crypto.randomBytes(16)
      .toString("hex");

    writes.push({
      operation:"create",
      collection:"interactions",
      id:interactionId,
      value:{
        id:interactionId,
        engagementId:nextId,
        direction:"internal",
        channel:"staff",
        source:"staff-correction",
        summary:"Property selection corrected",
        previousEngagementId:id,
        at:now
      }
    });

  }else{
    writes.push({
      operation:"replace",
      collection:"engagements",
      id,
      expectedVersion:row.version,
      value:next
    });
  }

  const auditId=crypto.randomBytes(16)
    .toString("hex");

  writes.push({
    operation:"create",
    collection:"audits",
    id:auditId,
    value:{
      id:auditId,
      scope:crm.scope,
      actor,
      type:propertyChanged
        ?"engagement-property-corrected"
        :"engagement-edited",
      entityId:nextId,
      details:{
        changedFields,
        previousEngagementId:id,
        previousPropertyId:e.targetId,
        propertyId:next.targetId
      },
      at:now
    }
  });

  try{
    await crm.store.commit(writes);
  }catch(error){
    if(error instanceof StoreConflict){
      throw fail(
        409,"Concurrent change; reload and retry"
      );
    }

    throw error;
  }

  return {
    updated:true,
    engagementId:nextId,
    previousEngagementId:id,
    propertyChanged,
    changedFields
  };
}

module.exports={
  inspectEngagement,
  editEngagement
};
