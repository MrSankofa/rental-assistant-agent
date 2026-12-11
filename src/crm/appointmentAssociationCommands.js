"use strict";

const crypto=require("crypto");

const {
  StoreConflict
}=require("./storage");

const {
  bookingId
}=require("./calendlyBookings");

const {
  makeCalendlyReconciliationLookup,
  reconciliationIdentityFingerprint
}=require("./calendlyReconciliationIdentity");

const {
  verifyApprovedCalendlyOwnership
}=require("./calendlyOwnership");

const {
  COLLECTION:CANDIDATE_COLLECTION,
  INVENTORY_ID,
  eligibleContact,
  eligibleEngagement
}=require("./appointmentAssociationCandidates");

const {
  COLLECTION:SNAPSHOT_COLLECTION,
  SNAPSHOT_ID,
  loadAppointmentSnapshot,
  projectProviderInventory
}=require("./calendlyAppointmentSnapshot");

const {
  COLLECTION:REVIEW_COLLECTION,
  reviewId,
  applicableReview,
  fingerprint
}=require("./appointmentReviews");

const COLLECTION="appointment-association-commands";

const INVITEE=
  /^(https:\/\/api\.calendly\.com\/scheduled_events\/[A-Za-z0-9-]+)\/invitees\/[A-Za-z0-9-]+$/;

const fail=(status,message)=>
  Object.assign(Error(message),{status});

function validTime(now){
  return now instanceof Date &&
    Number.isFinite(now.getTime());
}

function authorize(crm,actor){
  if(!crm?.store ||
     !["rental-live","rental-staging"]
       .includes(crm.scope)){
    throw fail(503,"Association service unavailable");
  }

  if(typeof actor!=="string" ||
     !/^staff:accounts\.google\.com:[0-9]{6,30}$/
       .test(actor)){
    throw fail(403,"Verified staff identity required");
  }
}

function commandId(scope,id){
  return "ac_"+crypto
    .createHash("sha256")
    .update(JSON.stringify([scope,id]))
    .digest("hex")
    .slice(0,40);
}

function normalizeEmail(value){
  return typeof value==="string"
    ?value.trim().toLowerCase()
    :"";
}

function validCandidate(c,id,now){
  return Boolean(
    c &&
    c.bookingId===id &&
    /^b_[a-f0-9]{40}$/.test(id) &&
    INVITEE.test(c.providerInviteeId || "") &&
    bookingId(c.providerInviteeId)===id &&
    /^c_[a-f0-9]{40}$/.test(c.contactId || "") &&
    /^e_[a-f0-9]{40}$/.test(c.engagementId || "") &&
    ["virginia","ziegler"].includes(c.propertyId) &&
    typeof c.contactVersion==="string" &&
    typeof c.engagementVersion==="string" &&
    (
      c.bookingVersion===null ||
      typeof c.bookingVersion==="string"
    ) &&
    Number.isFinite(Date.parse(c.verifiedAt)) &&
    Date.parse(c.verifiedAt)<=now.getTime() &&
    Number.isFinite(Date.parse(c.expiresAt)) &&
    Date.parse(c.expiresAt)>now.getTime() &&
    Date.parse(c.expiresAt)-Date.parse(c.verifiedAt)
      <=2*60*60*1000 &&
    Date.parse(c.startsAt)>now.getTime() &&
    Date.parse(c.endsAt)>Date.parse(c.startsAt)
  );
}

function guard(collection,id,row){
  return {
    operation:"replace",
    collection,
    id,
    expectedVersion:row.version,
    value:row.value
  };
}

// Canonicalize object keys before hashing protected records.
// Array order remains significant for lifecycle history.
function canonicalRecord(value){
  if(Array.isArray(value)){
    return value.map(canonicalRecord);
  }

  if(value && typeof value==="object"){
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map(key=>[
          key,
          canonicalRecord(value[key])
        ])
    );
  }

  return value;
}

function dependencyFingerprint(value){
  return crypto.createHash("sha256")
    .update(
      JSON.stringify(canonicalRecord(value))
    )
    .digest("hex");
}

function commandDependenciesCurrent(
  command,contact,engagement
){
  if(!contact || !engagement){
    return false;
  }

  const c=command.candidate;

  // Preserve compatibility with commands created
  // before coordinated request writes were introduced.
  if(command.dependencyProof===undefined){
    return (
      contact.version===c.contactVersion &&
      engagement.version===c.engagementVersion
    );
  }

  const proof=command.dependencyProof;

  if(!proof ||
     proof.schemaVersion!==1 ||
     !/^[a-f0-9]{32}$/.test(
       proof.revision || ""
     ) ||
     !/^[a-f0-9]{64}$/.test(
       proof.contactFingerprint || ""
     ) ||
     !/^[a-f0-9]{64}$/.test(
       proof.engagementFingerprint || ""
     )){
    return false;
  }

  return (
    contact.value.dependencyRevision===
      proof.revision &&
    engagement.value.dependencyRevision===
      proof.revision &&
    dependencyFingerprint(contact.value)===
      proof.contactFingerprint &&
    dependencyFingerprint(engagement.value)===
      proof.engagementFingerprint
  );
}

async function loadContext(
  crm,id,now
){
  const inventory=await crm.store.get(
    CANDIDATE_COLLECTION,INVENTORY_ID
  );

  if(!inventory ||
     inventory.value.scope!==crm.scope ||
     inventory.value.id!==INVENTORY_ID ||
     inventory.value.schemaVersion!==1 ||
     !Array.isArray(inventory.value.candidates)){
    throw fail(409,"Association candidates unavailable");
  }

  const matches=inventory.value.candidates.filter(
    c=>c.bookingId===id
  );

  if(matches.length!==1 ||
     !validCandidate(matches[0],id,now)){
    throw fail(409,"Current verified candidate unavailable");
  }

  const candidate=matches[0];

  const [snapshotRow,review,contact,engagement,booking]=
    await Promise.all([
      crm.store.get(
        SNAPSHOT_COLLECTION,SNAPSHOT_ID
      ),
      crm.store.get(
        REVIEW_COLLECTION,
        reviewId(crm.scope,id)
      ),
      crm.store.get(
        "contacts",candidate.contactId
      ),
      crm.store.get(
        "engagements",candidate.engagementId
      ),
      crm.store.get("bookings",id)
    ]);

  const snapshot=await loadAppointmentSnapshot(
    crm,{now}
  );

  const latest=await crm.store.get(
    SNAPSHOT_COLLECTION,SNAPSHOT_ID
  );

  const appointment=snapshot.appointments.find(
    a=>a.bookingId===id
  );

  if(!snapshotRow ||
     !latest ||
     latest.version!==snapshotRow.version ||
     snapshot.coverage!=="complete" ||
     snapshotRow.value.runId!==inventory.value.runId ||
     !appointment ||
     appointment.status!=="upcoming" ||
     appointment.propertyId!==candidate.propertyId ||
     Date.parse(appointment.startsAt)!==
       Date.parse(candidate.startsAt) ||
     Date.parse(appointment.endsAt)!==
       Date.parse(candidate.endsAt)){
    throw fail(409,"Provider inventory changed");
  }

  const purpose=applicableReview(
    review?.value,appointment,crm.scope
  );

  // Every association requires an explicit
  // durable landlord-confirmed tour purpose.
  if(purpose?.purpose!=="property-tour"){
    throw fail(409,"Confirm rental tour purpose first");
  }

  if(!contact ||
     !engagement ||
     contact.version!==candidate.contactVersion ||
     engagement.version!==candidate.engagementVersion ||
     (booking?.version || null)!==candidate.bookingVersion ||
     contact.value.id!==candidate.contactId ||
     engagement.value.id!==candidate.engagementId ||
     !eligibleContact(
       crm,contact.value,
       normalizeEmail(contact.value.email)
     ) ||
     !eligibleEngagement(
       crm,engagement.value,
       candidate.contactId,candidate.propertyId
     )){
    throw fail(409,"Prospect changed; refresh association");
  }

  return {
    candidate,
    inventory,
    snapshotRow,
    appointment,
    review,
    contact,
    engagement,
    booking
  };
}

async function inspectAssociation(
  crm,id,{actor,now=new Date()}={}
){
  authorize(crm,actor);

  if(!validTime(now) ||
     !/^b_[a-f0-9]{40}$/.test(id || "")){
    throw fail(400,"Invalid association reference");
  }

  const existing=await crm.store.get(
    COLLECTION,commandId(crm.scope,id)
  );

  if(existing){
    if(existing.value.scope!==crm.scope ||
       existing.value.bookingId!==id){
      throw fail(409,"Association ownership conflict");
    }

    if(["pending","associated"].includes(
      existing.value.status
    )){
      return {
        bookingId:id,
        status:existing.value.status,
        requestedAt:existing.value.requestedAt,
        engagementId:existing.value.engagementId
      };
    }
  }

  const ctx=await loadContext(crm,id,now);

  return {
    bookingId:id,
    status:"eligible",
    propertyId:ctx.candidate.propertyId,
    engagementId:ctx.candidate.engagementId,
    prospectName:String(
      ctx.contact.value.name || "Rental prospect"
    ).slice(0,120),
    startsAt:ctx.candidate.startsAt,
    endsAt:ctx.candidate.endsAt,
    candidateVersion:ctx.inventory.version,
    reviewVersion:ctx.review.version,
    commandVersion:existing?.version || null,
    expiresAt:ctx.candidate.expiresAt
  };
}

async function requestAssociation(
  crm,id,input,{actor,now=new Date()}={}
){
  authorize(crm,actor);

  if(!validTime(now) ||
     !/^b_[a-f0-9]{40}$/.test(id || "") ||
     !input ||
     typeof input!=="object" ||
     Array.isArray(input) ||
     Object.keys(input).some(k=>
       ![
         "confirmed","engagementId",
         "candidateVersion","reviewVersion",
         "commandVersion"
       ].includes(k)
     ) ||
     input.confirmed!==true ||
     !/^e_[a-f0-9]{40}$/.test(
       input.engagementId || ""
     ) ||
     typeof input.candidateVersion!=="string" ||
     typeof input.reviewVersion!=="string" ||
     (
       input.commandVersion!==null &&
       typeof input.commandVersion!=="string"
     )){
    throw fail(400,"Explicit association confirmation required");
  }

  const ctx=await loadContext(crm,id,now);

  if(ctx.candidate.engagementId!==input.engagementId ||
     ctx.inventory.version!==input.candidateVersion ||
     ctx.review.version!==input.reviewVersion){
    throw fail(409,"Association changed; inspect again");
  }

  const key=commandId(crm.scope,id);

  const previous=await crm.store.get(
    COLLECTION,key
  );

  if((previous?.version || null)!==
     input.commandVersion ||
     (
       previous &&
       (
         previous.value.scope!==crm.scope ||
         previous.value.bookingId!==id ||
         previous.value.id!==key ||
         !["requires-review","expired"]
           .includes(previous.value.status)
       )
     )){
    throw fail(409,"Association command already exists or changed");
  }

  const at=now.toISOString();

  const dependencyRevision=crypto
    .randomBytes(16).toString("hex");

  const protectedContact={
    ...ctx.contact.value,
    dependencyRevision
  };

  const protectedEngagement={
    ...ctx.engagement.value,
    dependencyRevision
  };

  const command={
    id:key,
    scope:crm.scope,
    bookingId:id,
    engagementId:ctx.candidate.engagementId,
    candidate:ctx.candidate,
    dependencyProof:{
      schemaVersion:1,
      revision:dependencyRevision,
      contactFingerprint:
        dependencyFingerprint(protectedContact),
      engagementFingerprint:
        dependencyFingerprint(protectedEngagement)
    },
    reviewFingerprint:fingerprint(ctx.appointment),
    reviewVersion:ctx.review.version,
    requestedAt:at,
    requestedBy:actor,
    status:"pending",
    expiresAt:ctx.candidate.expiresAt
  };

  const auditId="aca_"+crypto
    .randomBytes(20).toString("hex");

  try{
    await crm.store.commit([
      guard(
        CANDIDATE_COLLECTION,
        INVENTORY_ID,ctx.inventory
      ),
      guard(
        SNAPSHOT_COLLECTION,
        SNAPSHOT_ID,ctx.snapshotRow
      ),
      guard(
        REVIEW_COLLECTION,
        ctx.review.value.id,ctx.review
      ),
      {
        operation:"replace",
        collection:"contacts",
        id:ctx.candidate.contactId,
        expectedVersion:ctx.contact.version,
        value:protectedContact
      },
      {
        operation:"replace",
        collection:"engagements",
        id:ctx.candidate.engagementId,
        expectedVersion:ctx.engagement.version,
        value:protectedEngagement
      },
      ...(!ctx.booking?[{
        operation:"assertAbsent",
        collection:"bookings",
        id
      }]:[]),
      {
        operation:previous?"replace":"create",
        collection:COLLECTION,
        id:key,
        value:command,
        ...(previous?{
          expectedVersion:previous.version
        }:{})
      },
      {
        operation:"create",
        collection:"audits",
        id:auditId,
        value:{
          id:auditId,
          scope:crm.scope,
          actor,
          type:"appointment-association-requested",
          entityId:id,
          at,
          details:{
            engagementId:command.engagementId
          }
        }
      }
    ]);
  }catch(error){
    if(error instanceof StoreConflict){
      throw fail(409,"Concurrent association request");
    }

    throw error;
  }

  // Read the version created by the review guard.
  // Execution validates the unchanged review fingerprint
  // and purpose rather than this pre-request version.
  return {
    bookingId:id,
    status:"pending",
    requestedAt:at,
    crmStageChanged:false,
    providerModified:false,
    deliveryEnabled:false
  };
}

async function markTerminal(
  crm,row,status,reason,now
){
  const at=now.toISOString();

  const auditId="aca_"+crypto
    .randomBytes(20).toString("hex");

  try{
    await crm.store.commit([
      {
        operation:"replace",
        collection:COLLECTION,
        id:row.value.id,
        expectedVersion:row.version,
        value:{
          ...row.value,
          status,
          reason,
          processedAt:at
        }
      },
      {
        operation:"create",
        collection:"audits",
        id:auditId,
        value:{
          id:auditId,
          scope:crm.scope,
          actor:"system:calendly-association",
          type:"appointment-association-not-executed",
          entityId:row.value.bookingId,
          at,
          details:{status,reason}
        }
      }
    ]);
  }catch(error){
    if(error instanceof StoreConflict){
      return {status:"concurrent-change"};
    }

    throw error;
  }

  return {status,reason};
}

async function executeAssociation(
  crm,key,{
    fetchProviderResources,
    now=new Date(),
    clock=()=>new Date()
  }={}
){
  if(!crm?.store ||
     !["rental-live","rental-staging"]
       .includes(crm.scope) ||
     !/^ac_[a-f0-9]{40}$/.test(key || "") ||
     !validTime(now) ||
     typeof fetchProviderResources!=="function"){
    throw Error("Association worker unavailable");
  }

  const row=await crm.store.get(
    COLLECTION,key
  );

  if(!row ||
     row.value.id!==key ||
     row.value.scope!==crm.scope ||
     row.value.status!=="pending"){
    return {status:"unchanged"};
  }

  const command=row.value;
  const c=command.candidate;

  const reject=(reason,at=now)=>
    markTerminal(
      crm,row,"requires-review",reason,at
    );

  if(commandId(
    crm.scope,command.bookingId
  )!==key ||
     !/^staff:accounts\.google\.com:[0-9]{6,30}$/
       .test(command.requestedBy || "") ||
     command.engagementId!==c?.engagementId ||
     command.expiresAt!==c?.expiresAt ||
     !Number.isFinite(
       Date.parse(command.requestedAt)
     ) ||
     Date.parse(command.requestedAt)>now.getTime()){
    return reject("invalid-command");
  }

  if(!validCandidate(
    c,command.bookingId,now
  )){
    return markTerminal(
      crm,row,"expired",
      "candidate-no-longer-current",now
    );
  }

  const inviteeUri=c.providerInviteeId;
  const eventUri=inviteeUri.match(INVITEE)[1];

  let provider;

  try{
    provider=await fetchProviderResources({
      scheduledEventUri:eventUri,
      inviteeUri
    });
  }catch(_){
    // A transient provider failure leaves the command
    // pending until another run or expiry.
    return {status:"retry-required"};
  }

  const at=clock();

  if(!validTime(at)){
    throw Error("Invalid association execution time");
  }

  if(!validCandidate(c,command.bookingId,at)){
    return markTerminal(
      crm,row,"expired",
      "candidate-expired-during-verification",at
    );
  }

  const event=provider?.scheduledEvent;
  const invitee=provider?.invitee;

  const ownership=verifyApprovedCalendlyOwnership({
    scheduledEvent:event
  });

  if(!ownership.verified ||
     ownership.propertyId!==c.propertyId ||
     event.uri!==eventUri ||
     invitee?.uri!==inviteeUri ||
     invitee.event!==eventUri ||
     event.status!=="active" ||
     invitee.status!=="active" ||
     Date.parse(event.start_time)!==
       Date.parse(c.startsAt) ||
     Date.parse(event.end_time)!==
       Date.parse(c.endsAt)){
    return reject(
      "provider-appointment-changed",at
    );
  }

  const email=normalizeEmail(invitee.email);

  // New candidates must retain the exact verified provider identity.
  // Older candidates remain restricted to primary email matching.
  if(c.providerIdentityFingerprint!==undefined &&
     (!/^ci_[a-f0-9]{40}$/.test(c.providerIdentityFingerprint) ||
      !email ||
      reconciliationIdentityFingerprint(crm.scope,email)!==
        c.providerIdentityFingerprint)){
    return reject("provider-identity-changed",at);
  }

  const matches=await makeCalendlyReconciliationLookup(
    crm
  )({
    email,
    propertyId:c.propertyId
  });

  if(matches.complete!==true ||
     matches.contacts.length!==1 ||
     matches.engagements.length!==1 ||
     matches.contacts[0].id!==c.contactId ||
     matches.engagements[0].id!==c.engagementId){
    return reject("provider-identity-mismatch",at);
  }

  const [contact,engagement,booking,review]=
    await Promise.all([
      crm.store.get("contacts",c.contactId),
      crm.store.get("engagements",c.engagementId),
      crm.store.get("bookings",c.bookingId),
      crm.store.get(
        REVIEW_COLLECTION,
        reviewId(crm.scope,c.bookingId)
      )
    ]);

  if(!contact ||
     !engagement ||
     !commandDependenciesCurrent(
       command,contact,engagement
     ) ||
     (booking?.version || null)!==c.bookingVersion ||
     contact.value.id!==c.contactId ||
     engagement.value.id!==c.engagementId ||
     !eligibleContact(crm,contact.value,email) ||
     (c.providerIdentityFingerprint===undefined &&
       normalizeEmail(contact.value.email)!==email) ||
     !eligibleEngagement(
       crm,engagement.value,
       c.contactId,c.propertyId
     )){
    return reject("crm-record-changed",at);
  }

  if(booking &&
     (
       booking.value.id!==c.bookingId ||
       booking.value.provider!=="calendly" ||
       booking.value.providerInviteeId!==inviteeUri ||
       booking.value.propertyId!==c.propertyId ||
       booking.value.engagementId ||
       booking.value.status!=="pending-review" ||
       booking.value.crmSyncStatus!=="requires-review"
     )){
    return reject("booking-ownership-conflict",at);
  }

  const projected=projectProviderInventory(
    crm,{
      complete:true,
      from:new Date(
        at.getTime()-86400000
      ).toISOString(),
      through:new Date(
        at.getTime()+60*86400000
      ).toISOString(),
      appointments:[{
        propertyId:c.propertyId,
        scheduledEvent:event,
        invitee
      }]
    },{
      now:at,
      runId:"association-verification"
    }
  ).appointments[0];

  if(!projected ||
     fingerprint(projected)!==
       command.reviewFingerprint ||
     applicableReview(
       review?.value,projected,crm.scope
     )?.purpose!=="property-tour"){
    return reject("purpose-review-changed",at);
  }

  const bookings=await crm.store.list(
    "bookings",1001
  );

  if(bookings.length>1000 ||
     bookings.some(b=>
       b.id!==c.bookingId &&
       b.engagementId===c.engagementId &&
       ["scheduled","pending-review"]
         .includes(b.status)
     )){
    return reject("competing-booking",at);
  }

  const timestamp=at.toISOString();

  const newBooking={
    ...(booking?.value || {}),
    id:c.bookingId,
    provider:"calendly",
    providerInviteeId:inviteeUri,
    propertyId:c.propertyId,
    engagementId:c.engagementId,
    startsAt:c.startsAt,
    endsAt:c.endsAt,
    status:"scheduled",
    crmSyncStatus:"completed",
    createdAt:booking?.value.createdAt || timestamp,
    updatedAt:timestamp,
    associatedAt:timestamp,
    associatedBy:command.requestedBy,
    ...(c.providerIdentityFingerprint?{
      providerIdentityFingerprint:c.providerIdentityFingerprint
    }:{})
  };

  const e=engagement.value;

  const updatedEngagement={
    ...e,
    stage:"TOUR_SCHEDULED",
    activeTourBookingId:c.bookingId,
    nextAction:"Attend scheduled property tour",
    nextActionOwner:"staff",
    nextActionAt:timestamp,
    updatedAt:timestamp,
    dependencyRevision:crypto
      .randomBytes(16).toString("hex"),
    history:[
      ...(e.history || []),
      {
        from:e.stage,
        stage:"TOUR_SCHEDULED",
        actor:command.requestedBy,
        at:timestamp,
        evidence:"Landlord-approved provider-verified association",
        operation:"landlord-approved-association"
      }
    ]
  };

  const auditId="aca_"+crypto
    .randomBytes(20).toString("hex");

  try{
    await crm.store.commit([
      guard(
        "contacts",c.contactId,contact
      ),
      guard(
        REVIEW_COLLECTION,
        review.value.id,review
      ),
      {
        operation:booking?"replace":"create",
        collection:"bookings",
        id:c.bookingId,
        value:newBooking,
        ...(booking?{
          expectedVersion:booking.version
        }:{})
      },
      {
        operation:"replace",
        collection:"engagements",
        id:c.engagementId,
        expectedVersion:engagement.version,
        value:updatedEngagement
      },
      {
        operation:"replace",
        collection:COLLECTION,
        id:key,
        expectedVersion:row.version,
        value:{
          ...command,
          status:"associated",
          processedAt:timestamp
        }
      },
      {
        operation:"create",
        collection:"audits",
        id:auditId,
        value:{
          id:auditId,
          scope:crm.scope,
          actor:command.requestedBy,
          type:"appointment-association-completed",
          entityId:c.engagementId,
          at:timestamp,
          details:{
            bookingId:c.bookingId,
            previousStage:e.stage,
            stage:"TOUR_SCHEDULED"
          }
        }
      }
    ]);
  }catch(error){
    if(error instanceof StoreConflict){
      return {status:"concurrent-change"};
    }

    throw error;
  }

  return {
    status:"associated",
    bookingId:c.bookingId,
    engagementId:c.engagementId,
    providerModified:false,
    deliveryEnabled:false
  };
}

async function processAssociationCommands(
  crm,options={}
){
  const commands=await crm.store.list(
    COLLECTION,1001
  );

  if(commands.length>1000){
    throw Error("Association command inventory incomplete");
  }

  const counts={
    inspected:0,
    associated:0,
    requiresReview:0,
    expired:0,
    retryRequired:0,
    concurrentChanges:0
  };

  const pending=commands.filter(c=>
    c.scope===crm.scope &&
    c.status==="pending"
  ).slice(0,25);

  for(const command of pending){
    counts.inspected++;

    const result=await executeAssociation(
      crm,command.id,{
        ...options,
        now:options.clock
          ?options.clock()
          :new Date()
      }
    );

    switch(result.status){
      case "associated":
        counts.associated++;break;
      case "requires-review":
        counts.requiresReview++;break;
      case "expired":
        counts.expired++;break;
      case "retry-required":
        counts.retryRequired++;break;
      case "concurrent-change":
        counts.concurrentChanges++;break;
    }
  }

  return counts;
}

module.exports={
  COLLECTION,
  commandId,
  inspectAssociation,
  requestAssociation,
  executeAssociation,
  processAssociationCommands
};
