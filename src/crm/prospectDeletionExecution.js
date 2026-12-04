"use strict";

const crypto=require("crypto");

const {
  MemoryStore,
  StoreConflict
}=require("./storage");

const {
  inspectDeletion
}=require("./prospectDeletion");

const fail=(status,message)=>
  Object.assign(Error(message),{status});

async function executeTestDeletion(
  crm,engagementId,input,
  {actor,now=new Date()}={}
){
  // No persistent database execution until distributed
  // dependency-write coordination is verified.
  if(crm?.scope!=="rental-staging" ||
     !(crm.store instanceof MemoryStore)){
    throw fail(
      403,
      "Persistent deletion execution is disabled"
    );
  }

  if(typeof actor!=="string" ||
     !/^staff:accounts\.google\.com:[0-9]{6,30}$/
       .test(actor)){
    throw fail(
      403,"Verified staff identity required"
    );
  }

  if(!input ||
     typeof input!=="object" ||
     Array.isArray(input) ||
     input.confirmed!==true ||
     input.confirmationText!=="DELETE TEST PROSPECT" ||
     typeof input.fingerprint!=="string" ||
     !/^[a-f0-9]{64}$/.test(input.fingerprint) ||
     typeof input.reason!=="string" ||
     input.reason.trim().length<3 ||
     input.reason.length>300){
    throw fail(
      400,"Explicit deletion confirmation required"
    );
  }

  const allowed=new Set([
    "confirmed",
    "confirmationText",
    "fingerprint",
    "reason"
  ]);

  if(Object.keys(input).some(
    key=>!allowed.has(key)
  )){
    throw fail(400,"Unexpected deletion field");
  }

  if(!(now instanceof Date) ||
     !Number.isFinite(now.getTime())){
    throw fail(400,"Invalid deletion clock");
  }

  const preview=await inspectDeletion(
    crm,engagementId,{actor}
  );

  if(!preview.verifiedTest ||
     !preview.previewEligible ||
     preview.blockers.length){
    throw fail(
      409,"Prospect is not eligible for deletion"
    );
  }

  if(preview.fingerprint!==input.fingerprint){
    throw fail(
      409,"Deletion inventory changed; inspect again"
    );
  }

  if(preview.documentCount<2 ||
     preview.documentCount>99){
    throw fail(409,"Invalid deletion inventory");
  }

  const writes=preview.documents.map(
    document=>({
      operation:"delete",
      collection:document.collection,
      id:document.id,
      expectedVersion:document.version
    })
  );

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
      type:"test-prospect-deleted",
      entityId:engagementId,
      details:{
        propertyId:preview.propertyId,
        documentCount:preview.documentCount,
        counts:preview.counts,
        fingerprint:preview.fingerprint,
        reason:input.reason.trim()
      },
      at:now.toISOString()
    }
  });

  try{
    await crm.store.commit(writes);
  }catch(error){
    if(error instanceof StoreConflict){
      throw fail(
        409,"Deletion conflict; inspect again"
      );
    }

    throw error;
  }

  return {
    engagementId,
    deleted:true,
    documentCount:preview.documentCount,
    counts:preview.counts,
    auditId,
    deliveryEnabled:false
  };
}

module.exports={executeTestDeletion};
