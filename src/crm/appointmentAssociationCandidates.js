"use strict";

const {
  identitySuspended
}=require("./contactIdentitySuspension");

const crypto=require("crypto");

const {
  bookingId
}=require("./calendlyBookings");

const {
  makeCalendlyReconciliationLookup,
  reconciliationContactMatches,
  reconciliationIdentityFingerprint
}=require("./calendlyReconciliationIdentity");

const {
  verifyApprovedCalendlyOwnership
}=require("./calendlyOwnership");

const {
  StoreConflict
}=require("./storage");

const COLLECTION="appointment-association-candidates";

const INVENTORY_ID="association-candidates-v1";

const MAX_BYTES=700000;

const VALIDITY_MS=2*60*60*1000;

const INVITEE_URI=
  /^https:\/\/api\.calendly\.com\/scheduled_events\/[A-Za-z0-9-]+\/invitees\/[A-Za-z0-9-]+$/;

function validScope(crm){
  return Boolean(
    crm?.store &&
    ["rental-staging","rental-live"]
      .includes(crm.scope)
  );
}

function normalizedEmail(value){
  if(typeof value!=="string"){
    return "";
  }

  const email=value.trim().toLowerCase();

  return email.length<=254 &&
    /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/
      .test(email)
    ?email
    :"";
}

function providerPurpose(invitee){
  const matches=(
    Array.isArray(invitee.questions_and_answers)
      ?invitee.questions_and_answers:[]
  ).filter(a=>
    typeof a?.question==="string" &&
    a.question.trim().toLowerCase()===
      "appointment purpose"
  );

  return matches.length===1 &&
    typeof matches[0].answer==="string" &&
    matches[0].answer.trim().toLowerCase()===
      "property tour"
    ?"property-tour"
    :"confirmation-required";
}

function eligibleContact(
  crm,contact,email
){
  return Boolean(
    contact &&
    /^c_[a-f0-9]{40}$/.test(contact.id || "") &&
    !contact.archivedAt &&
    (!contact.scope ||
      contact.scope===crm.scope) &&
    !identitySuspended(contact,"email") &&
    reconciliationContactMatches(crm,contact,email) &&
    (
      crm.scope!=="rental-staging" ||
      (
        /^Fictional\s+/i.test(contact.name || "") &&
        /@example\.test$/i.test(email) &&
        !contact.phone
      )
    )
  );
}

function eligibleEngagement(
  crm,engagement,contactId,propertyId
){
  return Boolean(
    engagement &&
    /^e_[a-f0-9]{40}$/
      .test(engagement.id || "") &&
    engagement.contactId===contactId &&
    engagement.domain==="rental" &&
    engagement.targetId===propertyId &&
    (!engagement.scope ||
      engagement.scope===crm.scope) &&
    !engagement.archivedAt &&
    !engagement.supersededBy &&
    engagement.stage==="TOUR_OFFERED" &&
    !engagement.activeTourBookingId
  );
}

async function buildAssociationCandidates(
  crm,inventory,{
    now=new Date(),
    runId,
    loadCandidates=makeCalendlyReconciliationLookup(crm)
  }={}
){
  if(!validScope(crm) ||
     inventory?.complete!==true ||
     !Array.isArray(inventory.appointments) ||
     inventory.appointments.length>1000 ||
     !/^[A-Za-z0-9_-]{12,100}$/.test(runId || "") ||
     !(now instanceof Date) ||
     !Number.isFinite(now.getTime())){
    throw Error("Association candidate inventory unavailable");
  }

  const from=Date.parse(inventory.from);
  const through=Date.parse(inventory.through);

  if(!Number.isFinite(from) ||
     !Number.isFinite(through) ||
     from>now.getTime() ||
     through<now.getTime() ||
     through<=from ||
     through-from>90*86400000){
    throw Error("Invalid candidate inventory coverage");
  }

  const candidates=[];
  const seen=new Set();

  for(const entry of inventory.appointments){

    const event=entry?.scheduledEvent;
    const invitee=entry?.invitee;

    const ownership=
      verifyApprovedCalendlyOwnership({
        scheduledEvent:event
      });

    if(!ownership.verified ||
       ownership.propertyId!==entry.propertyId ||
       !INVITEE_URI.test(invitee?.uri || "") ||
       invitee.event!==event.uri ||
       !invitee.uri.startsWith(
         event.uri+"/invitees/"
       )){
      throw Error("Untrusted provider appointment");
    }

    const id=bookingId(invitee.uri);

    if(seen.has(id)){
      throw Error("Duplicate provider appointment");
    }

    seen.add(id);

    const email=normalizedEmail(invitee.email);

    if(!email ||
       (
         crm.scope==="rental-staging" &&
         !/@example\.test$/i.test(email)
       )){
      continue;
    }

    if(event.status!=="active" ||
       invitee.status!=="active"){
      continue;
    }

    const starts=Date.parse(event.start_time);
    const ends=Date.parse(event.end_time);

    if(!Number.isFinite(starts) ||
       !Number.isFinite(ends) ||
       ends<=starts ||
       starts<from ||
       starts>through){
      throw Error("Invalid association appointment time");
    }

    // No retrospective scheduling of elapsed tours.
    if(starts<=now.getTime()){
      continue;
    }

    const existing=await crm.store.get(
      "bookings",id
    );

    if(existing &&
       (
         existing.value.provider!=="calendly" ||
         existing.value.providerInviteeId!==invitee.uri ||
         existing.value.propertyId!==entry.propertyId ||
         existing.value.engagementId ||
         existing.value.status!=="pending-review" ||
         existing.value.crmSyncStatus!=="requires-review"
       )){
      continue;
    }

    const matches=await loadCandidates({
      email,
      propertyId:entry.propertyId
    });

    if(matches?.complete!==true ||
       !Array.isArray(matches.contacts) ||
       !Array.isArray(matches.engagements)){
      throw Error("Incomplete CRM identity verification");
    }

    if(matches.contacts.length!==1 ||
       matches.engagements.length!==1){
      continue;
    }

    const contact=matches.contacts[0];
    const engagement=matches.engagements[0];

    if(!eligibleContact(
      crm,contact,email
    ) ||
       !eligibleEngagement(
         crm,engagement,contact.id,
         entry.propertyId
       )){
      continue;
    }

    // Read current record versions. Candidate approval
    // must be rejected when either record later changes.
    const [contactRow,engagementRow]=
      await Promise.all([
        crm.store.get("contacts",contact.id),
        crm.store.get("engagements",engagement.id)
      ]);

    if(!eligibleContact(
      crm,contactRow?.value,email
    ) ||
       contactRow.value.id!==contact.id ||
       !eligibleEngagement(
         crm,engagementRow?.value,
         contact.id,entry.propertyId
       ) ||
       engagementRow.value.id!==engagement.id){
      continue;
    }

    // Internal candidate records are never returned
    // directly to the browser or the public AI.
    candidates.push({
      bookingId:id,
      providerInviteeId:invitee.uri,
      propertyId:entry.propertyId,
      contactId:contact.id,
      engagementId:engagement.id,
      contactVersion:contactRow.version,
      engagementVersion:engagementRow.version,
      providerIdentityFingerprint:
        reconciliationIdentityFingerprint(crm.scope,email),
      bookingVersion:existing?.version || null,
      startsAt:new Date(starts).toISOString(),
      endsAt:new Date(ends).toISOString(),
      providerPurpose:providerPurpose(invitee),
      verifiedAt:now.toISOString(),
      expiresAt:new Date(
        Math.min(
          now.getTime()+VALIDITY_MS,
          starts
        )
      ).toISOString()
    });
  }

  const inventoryRecord={
    id:INVENTORY_ID,
    scope:crm.scope,
    schemaVersion:1,
    observedAt:now.toISOString(),
    runId,
    candidates
  };

  if(Buffer.byteLength(
    JSON.stringify(inventoryRecord),"utf8"
  )>MAX_BYTES){
    throw Error("Association inventory exceeds size limit");
  }

  return inventoryRecord;
}

async function publishAssociationCandidates(
  crm,inventory,options={}
){
  const record=await buildAssociationCandidates(
    crm,inventory,options
  );

  for(let attempt=0;attempt<5;attempt++){

    const current=await crm.store.get(
      COLLECTION,INVENTORY_ID
    );

    if(current){
      if(current.value.id!==INVENTORY_ID ||
         current.value.scope!==crm.scope ||
         current.value.schemaVersion!==1 ||
         !Number.isFinite(
           Date.parse(current.value.observedAt)
         )){
        throw Error("Invalid stored association inventory");
      }

      if(Date.parse(current.value.observedAt)>=
         Date.parse(record.observedAt)){
        return {
          published:false,
          reason:"existing-inventory-is-current"
        };
      }
    }

    try{
      await crm.store.commit([{
        operation:current?"replace":"create",
        collection:COLLECTION,
        id:INVENTORY_ID,
        value:record,
        ...(current?{
          expectedVersion:current.version
        }:{})
      }]);

      return {
        published:true,
        count:record.candidates.length,
        observedAt:record.observedAt
      };

    }catch(error){
      if(!(error instanceof StoreConflict)){
        throw error;
      }
    }
  }

  throw Error("Concurrent association inventory update");
}

module.exports={
  COLLECTION,
  INVENTORY_ID,
  VALIDITY_MS,
  eligibleContact,
  eligibleEngagement,
  buildAssociationCandidates,
  publishAssociationCandidates
};
