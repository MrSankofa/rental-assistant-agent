"use strict";

const crypto=require("crypto");

const {coordinatedCleanupEnabled}=
  require("./archiveReleaseSafety");

const {bookingId}=
  require("./calendlyBookings");

const fail=(status,message)=>
  Object.assign(Error(message),{status});

const CLOSED_BOOKINGS=new Set([
  "cancelled",
  "completed",
  "no-show"
]);

const CLOSED_TASKS=new Set([
  "cancelled",
  "completed"
]);

const ELIGIBLE_STAGES=new Set([
  "CONTACT_CAPTURED",
  "TOUR_OFFERED",
  "TOUR_CANCELLED",
  "NO_SHOW",
  "TOUR_COMPLETED",
  "WITHDRAWN"
]);

function authorize(crm,actor){
  if(!crm?.store ||
     !["rental-live","rental-staging"]
       .includes(crm.scope)){
    throw fail(503,"CRM unavailable");
  }

  if(typeof actor!=="string" ||
     !/^staff:accounts\.google\.com:[0-9]{6,30}$/
       .test(actor)){
    throw fail(403,"Verified staff identity required");
  }
}

async function inventory(crm,collection){
  const rows=await crm.store.list(
    collection,1001
  );

  if(rows.length>1000){
    throw fail(
      409,
      "Deletion inventory exceeds safe limit"
    );
  }

  return rows;
}

function stagingTestContact(contact){
  return Boolean(
    contact.origin==="manual-staff" &&
    /^Fictional\s+/i.test(contact.name || "") &&
    /@example\.test$/i.test(contact.email || "") &&
    !contact.phone &&
    contact.staffRecording?.confirmed===true &&
    /^staff:accounts\.google\.com:[0-9]{6,30}$/
      .test(contact.staffRecording.actor || "") &&
    Number.isFinite(
      Date.parse(contact.staffRecording.at)
    ) &&
    contact.consent?.recording===false &&
    contact.consent?.email===false &&
    contact.consent?.sms===false
  );
}

function productionTestContact(contact){
  return Boolean(
    contact.origin==="manual-staff" &&
    (
      /^Fictional\s+/i.test(contact.name || "") ||
      /\btest\b/i.test(contact.name || "")
    ) &&
    contact.email &&
    !contact.archivedAt &&
    contact.staffRecording?.confirmed===true &&
    /^staff:accounts\.google\.com:[0-9]{6,30}$/
      .test(contact.staffRecording.actor || "") &&
    Number.isFinite(
      Date.parse(contact.staffRecording.at)
    ) &&
    contact.consent?.recording===false &&
    contact.consent?.email===false &&
    contact.consent?.sms===false
  );
}

function fingerprint(value){
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(value))
    .digest("hex");
}

function belongsTo(record,contactId,engagementId){
  return (
    record.engagementId===engagementId ||
    record.contactId===contactId ||
    record.recipientContactId===contactId
  );
}

async function inspectDeletion(
  crm,engagementId,{actor,allowLiveTest=false,allowAnyProspect=false}={}
){
  authorize(crm,actor);

  if(!/^e_[a-f0-9]{40}$/.test(
    engagementId || ""
  )){
    throw fail(400,"Invalid engagement identifier");
  }

  const engagementRow=await crm.store.get(
    "engagements",engagementId
  );

  if(!engagementRow){
    throw fail(404,"Prospect not found");
  }

  const engagement=engagementRow.value;

  if(engagement.id!==engagementId ||
     engagement.domain!=="rental" ||
     !["virginia","ziegler"]
       .includes(engagement.targetId) ||
     (engagement.scope &&
      engagement.scope!==crm.scope)){
    throw fail(
      409,"Engagement requires reconciliation"
    );
  }

  const contactId=engagement.contactId;

  const contactRow=await crm.store.get(
    "contacts",contactId
  );

  if(!contactRow ||
     contactRow.value.id!==contactId ||
     (contactRow.value.scope &&
      contactRow.value.scope!==crm.scope)){
    throw fail(
      409,"Contact requires reconciliation"
    );
  }

  const contact=contactRow.value;
  const blockers=[];
  const documents=[];
  const retainedBookings=[];

  const expanded=
    allowAnyProspect &&
    coordinatedCleanupEnabled();

  function block(message){
    if(!blockers.includes(message)){
      blockers.push(message);
    }
  }

  async function include(collection,id){
    const row=await crm.store.get(
      collection,id
    );

    if(!row || row.value.id!==id){
      throw fail(
        409,
        "Dependency changed; repeat inspection"
      );
    }

    documents.push({
      collection,
      id,
      version:row.version
    });

    return row.value;
  }

  // Production remains intentionally ineligible
  // until an explicit test registry is implemented.
  const verifiedTest=
    (
      crm.scope==="rental-staging" &&
      stagingTestContact(contact)
    ) ||
    (
      crm.scope==="rental-live" &&
      allowLiveTest===true &&
      productionTestContact(contact) &&
      engagement.origin==="manual-staff"
    );

  if(!verifiedTest && !allowAnyProspect){
    block("Verified test identity required");
  }

  if(!engagement.archivedAt){
    block("Archive the prospect before deletion");
  }

  if(!ELIGIBLE_STAGES.has(engagement.stage) ||
     engagement.application ||
     engagement.handoff ||
     engagement.parallelMoveIn){
    block(
      "Rental application or lease history requires review"
    );
  }

  if(engagement.activeTourBookingId){
    block("Active tour ownership must be resolved");
  }

  const engagements=await inventory(
    crm,"engagements"
  );

  if(engagements.some(e=>
    e.contactId===contactId &&
    e.id!==engagementId
  )){
    block("Contact is shared by another engagement");
  }

  documents.push({
    collection:"engagements",
    id:engagementId,
    version:engagementRow.version
  });

  documents.push({
    collection:"contacts",
    id:contactId,
    version:contactRow.version
  });

  const collections=[
    "contactidentities",
    "interactions",
    "bookings",
    "tasks",
    "manualtouroperations"
  ];

  for(const collection of collections){
    const records=await inventory(
      crm,collection
    );

    for(const record of records){
      if(!belongsTo(
        record,contactId,engagementId
      ))continue;

      const current=await include(
        collection,record.id
      );

      if(!belongsTo(
        current,contactId,engagementId
      )){
        throw fail(
          409,
          "Dependency ownership changed"
        );
      }

      if(current.scope &&
         current.scope!==crm.scope){
        block("Dependency scope mismatch");
      }

      if(collection==="bookings"){
        if(current.provider!=="manual"){

          const safeCancelledCalendly=
            expanded &&
            current.provider==="calendly" &&
            current.status==="cancelled" &&
            current.crmSyncStatus==="completed" &&
            current.engagementId===engagementId &&
            current.propertyId===engagement.targetId &&
            typeof current.providerInviteeId==="string" &&
            /^https:\/\/api\.calendly\.com\/scheduled_events\/[a-zA-Z0-9-]+\/invitees\/[a-zA-Z0-9-]+$/
              .test(current.providerInviteeId) &&
            bookingId(current.providerInviteeId)===current.id;

          if(!safeCancelledCalendly){
            block(
              "External provider booking history requires review"
            );
          }else{
            retainedBookings.push({
              id:current.id,
              providerInviteeId:current.providerInviteeId,
              propertyId:current.propertyId
            });
          }
        }

        if(!CLOSED_BOOKINGS.has(current.status)){
          block("Unresolved appointment exists");
        }
      }

      if(collection==="tasks"){
        if(!CLOSED_TASKS.has(current.status)){
          block("Unresolved task exists");
        }

        if(current.delivery &&
           !["not-sent","cancelled","disabled"]
             .includes(current.delivery.status)){
          block("Delivery history requires review");
        }
      }
    }
  }

  // Coordinated cleanup may remove private session
  // records belonging exclusively to this prospect.
  // Lease documents remain protected.
  for(const collection of [
    "returnlinks",
    "prospectsessions",
    "prospectconversations",
    "prospect-memory",
    "lease-owner-drafts",
    "lease-owner-draft-approvals"
  ]){
    const records=await inventory(
      crm,collection
    );

    const related=records.filter(record=>
      belongsTo(
        record,contactId,engagementId
      )
    );

    const removable=
      expanded &&
      [
        "returnlinks",
        "prospectsessions",
        "prospectconversations",
        "prospect-memory"
      ].includes(collection);

    if(!removable){
      if(related.length){
        block(
          "Protected prospect dependency requires review: "+
          collection
        );
      }

      continue;
    }

    for(const record of related){

      const current=await include(
        collection,record.id
      );

      if(current.engagementId!==engagementId ||
         (current.contactId &&
          current.contactId!==contactId) ||
         (current.scope &&
          current.scope!==crm.scope)){
        block(
          "Persistent session ownership requires review"
        );
      }
    }
  }

  if(documents.length>99){
    block("Deletion batch exceeds safe capacity");
  }

  documents.sort((a,b)=>
    (a.collection+"/"+a.id)
      .localeCompare(b.collection+"/"+b.id)
  );

  const counts={};

  for(const document of documents){
    counts[document.collection]=
      (counts[document.collection] || 0)+1;
  }

  const preview={
    scope:crm.scope,
    engagementId,
    contactId,
    documents,
    retainedBookings,
    blockers
  };

  return {
    engagementId,
    contactId,
    name:contact.name,
    propertyId:engagement.targetId,
    stage:engagement.stage,
    archivedAt:engagement.archivedAt || null,
    verifiedTest,
    previewEligible:
      (verifiedTest || allowAnyProspect) &&
      blockers.length===0,
    executionEnabled:false,
    blockers,
    counts,
    documentCount:documents.length,
    fingerprint:fingerprint(preview),
    retainedBookings,
    documents
  };
}

module.exports={
  inspectDeletion,
  stagingTestContact,
  productionTestContact
};
