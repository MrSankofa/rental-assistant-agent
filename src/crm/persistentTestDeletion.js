"use strict";

const crypto=require("crypto");

const {
  StoreConflict
}=require("./storage");

const {
  inspectDeletion,
  productionTestContact
}=require("./prospectDeletion");

const fail=(status,message)=>
  Object.assign(Error(message),{status});

async function previewPersistentDeletion(
  crm,engagementId,{actor}={}
){
  const preview=await inspectDeletion(
    crm,engagementId,{
      actor,
      allowLiveTest:true
    }
  );

  const blockers=[...preview.blockers];

  // First persistent release is deliberately limited
  // to manually recorded, non-consented test inquiries.
  const contact=await crm.store.get(
    "contacts",preview.contactId
  );

  const engagement=await crm.store.get(
    "engagements",engagementId
  );

  if(!contact || !engagement){
    throw fail(409,"Record changed; inspect again");
  }

  if(!productionTestContact(contact.value) ||
     engagement.value.origin!=="manual-staff"){
    blockers.push(
      "Only manually recorded test prospects are supported"
    );
  }

  if(engagement.value.supersededBy ||
     engagement.value.correctedFrom){
    blockers.push(
      "Property correction history requires review"
    );
  }

  // Reject remaining automated or external dependencies.
  // Closed manual appointments and their receipts are
  // supported by the existing deletion inventory.
  if(preview.counts.tasks){
    blockers.push(
      "Existing automation tasks require review"
    );
  }

  return {
    ...preview,
    blockers,
    previewEligible:
      preview.previewEligible &&
      blockers.length===0,
    email:contact.value.email,
    executionEnabled:
      preview.previewEligible &&
      blockers.length===0
  };
}

async function deletePersistentTestProspect(
  crm,engagementId,input,{actor}={}
){
  if(!input ||
     input.confirmed!==true ||
     input.testRecordConfirmed!==true ||
     input.confirmationText!=="DELETE TEST PROSPECT" ||
     typeof input.email!=="string" ||
     !/^[a-f0-9]{64}$/.test(input.fingerprint || "")){
    throw fail(400,"Explicit test deletion confirmation required");
  }

  const allowed=new Set([
    "confirmed",
    "testRecordConfirmed",
    "confirmationText",
    "email",
    "fingerprint"
  ]);

  if(Object.keys(input).some(
    key=>!allowed.has(key)
  )){
    throw fail(400,"Unexpected deletion field");
  }

  const preview=await previewPersistentDeletion(
    crm,engagementId,{actor}
  );

  if(!preview.executionEnabled ||
     preview.blockers.length){
    throw fail(
      409,
      preview.blockers.join("; ") ||
      "Test deletion unavailable"
    );
  }

  if(preview.fingerprint!==input.fingerprint ||
     preview.email.toLowerCase()!==
       input.email.trim().toLowerCase()){
    throw fail(
      409,
      "Identity or inventory changed; inspect again"
    );
  }

  const writes=preview.documents.map(d=>({
    operation:"delete",
    collection:d.collection,
    id:d.id,
    expectedVersion:d.version
  }));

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
      type:"verified-test-prospect-deleted",
      entityId:engagementId,
      details:{
        counts:preview.counts,
        documentCount:preview.documentCount,
        testRecordConfirmed:true,
        fingerprint:preview.fingerprint
      },
      at:new Date().toISOString()
    }
  });

  try{
    await crm.store.commit(writes);
  }catch(error){
    if(error instanceof StoreConflict){
      throw fail(
        409,"Concurrent change; inspect again"
      );
    }

    throw error;
  }

  return {
    deleted:true,
    documentCount:preview.documentCount,
    auditId
  };
}

module.exports={
  previewPersistentDeletion,
  deletePersistentTestProspect
};
