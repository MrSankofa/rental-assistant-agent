"use strict";
const {
  archiveReleaseBlocker,
  coordinatedCleanupEnabled
}=require("./archiveReleaseSafety");


const crypto=require("crypto");

const {
  StoreConflict
}=require("./storage");

const {
  inspectDeletion
}=require("./prospectDeletion");

const fail=(status,message)=>
  Object.assign(Error(message),{status});

async function previewPersistentDeletion(
  crm,engagementId,{actor}={}
){
  const preview=await inspectDeletion(
    crm,engagementId,{
      actor,
      allowAnyProspect:true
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

  const releaseBlocker=archiveReleaseBlocker(
    crm,engagement.value
  );

  if(releaseBlocker){
    blockers.push(releaseBlocker);
  }

  if(contact.value.archivedAt){
    blockers.push(
      "Contact identity requires reconciliation"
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
  if(preview.counts.tasks &&
     !coordinatedCleanupEnabled()){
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
     input.permanentDeletionConfirmed!==true ||
     input.confirmationText!=="DELETE PROSPECT" ||
     typeof input.email!=="string" ||
     !/^[a-f0-9]{64}$/.test(input.fingerprint || "")){
    throw fail(400,"Explicit permanent deletion confirmation required");
  }

  const allowed=new Set([
    "confirmed",
    "permanentDeletionConfirmed",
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
      "Prospect deletion unavailable"
    );
  }

  if(typeof preview.email!=="string" ||
     preview.email.trim().toLowerCase()!==
       input.email.trim().toLowerCase()){
    throw fail(
      400,
      "The confirmation email does not match the selected prospect"
    );
  }

  if(preview.fingerprint!==input.fingerprint){
    throw fail(
      409,
      "Prospect records changed after inspection. Refresh and retry deletion."
    );
  }

  const retained=new Map(
    (preview.retainedBookings || []).map(
      booking=>[booking.id,booking]
    )
  );

  const writes=preview.documents.map(d=>{

    const booking=d.collection==="bookings"
      ?retained.get(d.id)
      :null;

    if(booking){
      // Preserve provider replay protection without
      // retaining the deleted prospect's association.
      return {
        operation:"replace",
        collection:"bookings",
        id:d.id,
        expectedVersion:d.version,
        value:{
          id:d.id,
          provider:"calendly",
          providerInviteeId:booking.providerInviteeId,
          propertyId:booking.propertyId,
          engagementId:null,
          status:"cancelled",
          crmSyncStatus:"completed",
          deletedProspectMarker:true,
          detachedAt:new Date().toISOString()
        }
      };
    }

    return {
      operation:"delete",
      collection:d.collection,
      id:d.id,
      expectedVersion:d.version
    };
  });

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
      type:"prospect-permanently-deleted",
      entityId:engagementId,
      details:{
        counts:preview.counts,
        documentCount:preview.documentCount,
        retainedBookingCount:retained.size,
        permanentDeletionConfirmed:true,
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
    documentCount:preview.documentCount-retained.size,
    retainedBookingCount:retained.size,
    auditId
  };
}

module.exports={
  previewPersistentDeletion,
  deletePersistentTestProspect
};
