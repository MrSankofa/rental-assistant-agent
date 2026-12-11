"use strict";

const crypto=require("crypto");

const {StoreConflict}=require("./storage");

const {
  validateOutcomeRequest,
  correctTourOutcome
}=require("./tourOutcomeCorrection");

const {
  readDependencyRevision
}=require("./dependencyRevision");

const {
  isApprovedProperty
}=require("./calendlyEventRegistry");

const fail=(status,message)=>
  Object.assign(Error(message),{status});

const ACTIONS=new Set([
  "record-completed",
  "schedule",
  "reschedule",
  "cancel",
  "complete",
  "no-show",
  "correct-outcome"
]);

const SOURCES=new Set([
  "phone",
  "facebook",
  "zillow",
  "email",
  "sms",
  "in-person",
  "other"
]);

const SCHEDULABLE_STAGES=new Set([
  "CONTACT_CAPTURED",
  "TOUR_OFFERED",
  "TOUR_CANCELLED",
  "NO_SHOW"
]);

const OUTCOMES={
  cancel:{
    status:"cancelled",
    stage:"TOUR_CANCELLED"
  },
  complete:{
    status:"completed",
    stage:"TOUR_COMPLETED"
  },
  "no-show":{
    status:"no-show",
    stage:"NO_SHOW"
  }
};

const id=prefix=>
  prefix+crypto.randomUUID().replace(/-/g,"");

function authorize(crm,actor){
  if(!crm?.store ||
     typeof crm.store.commit!=="function" ||
     !["rental-live","rental-staging"].includes(crm.scope)){
    throw fail(503,"CRM unavailable");
  }

  if(typeof actor!=="string" ||
     !/^staff:accounts\.google\.com:[0-9]{6,30}$/
       .test(actor)){
    throw fail(403,"Verified staff identity required");
  }
}

function validateTime(input,now,{historical=false}={}){
  const pattern=
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;

  if(typeof input.startsAt!=="string" ||
     typeof input.endsAt!=="string" ||
     !pattern.test(input.startsAt) ||
     !pattern.test(input.endsAt)){
    throw fail(400,"Explicit appointment times required");
  }

  const start=Date.parse(input.startsAt);
  const end=Date.parse(input.endsAt);

  if(!Number.isFinite(start) ||
     !Number.isFinite(end) ||
     (!historical &&
      start<Math.floor(now.getTime()/60000)*60000) ||
     (historical && end>now.getTime()) ||
     end<=start ||
     end-start<5*60000 ||
     end-start>4*60*60000){
    throw fail(400,"Invalid appointment time or duration");
  }

  return {
    startsAt:new Date(start).toISOString(),
    endsAt:new Date(end).toISOString()
  };
}

function recordingAuthorized(contact){
  if(contact?.consent?.recording===true){
    return true;
  }

  const recording=contact?.staffRecording;

  return Boolean(
    contact?.origin==="manual-staff" &&
    recording?.confirmed===true &&
    typeof recording.actor==="string" &&
    /^staff:accounts\.google\.com:[0-9]{6,30}$/
      .test(recording.actor) &&
    Number.isFinite(Date.parse(recording.at))
  );
}

async function loadProspect(crm,engagementId){
  if(!/^e_[a-f0-9]{40}$/.test(engagementId || "")){
    throw fail(400,"Invalid engagement");
  }

  const row=await crm.store.get(
    "engagements",engagementId
  );

  if(!row)throw fail(404,"Prospect not found");

  const e=row.value;

  const contact=await crm.store.get(
    "contacts",e.contactId
  );

  if(e.id!==engagementId ||
     e.domain!=="rental" ||
     !isApprovedProperty(e.targetId) ||
     e.archivedAt ||
     e.supersededBy ||
     (e.scope && e.scope!==crm.scope) ||
     !contact ||
     contact.value.id!==e.contactId ||
     contact.value.archivedAt ||
     (contact.value.scope &&
       contact.value.scope!==crm.scope) ||
     !recordingAuthorized(contact.value)){
    throw fail(409,"Prospect requires staff review");
  }

  return {...row,contact};
}


function tourOutcomeCapabilities(
  engagement,booking,records,now
){

  const result={
    recordCompleted:false,
    recordNoShow:false,
    correctionOptions:[]
  };

  if(
    booking.crmSyncStatus!=="completed" ||
    booking.engagementId!==engagement.id ||
    booking.propertyId!==engagement.targetId ||
    typeof booking.version!=="string" ||
    !booking.version ||
    engagement.application ||
    engagement.handoff ||
    engagement.parallelMoveIn
  ){

    return result;
  }

  if(booking.provider==="manual"){

    if(!/^mb_[a-f0-9]{32}$/.test(booking.id)){
      return result;
    }

  }else if(booking.provider==="calendly"){

    const {bookingId}=require("./calendlyBookings");

    if(
      typeof booking.providerInviteeId!=="string" ||
      !/^https:\/\/api\.calendly\.com\/scheduled_events\/[a-zA-Z0-9-]+\/invitees\/[a-zA-Z0-9-]+$/
        .test(booking.providerInviteeId) ||
      bookingId(booking.providerInviteeId)!==booking.id
    ){

      return result;
    }

  }else{

    return result;
  }

  const active=records.filter(record=>
    record.engagementId===engagement.id &&
    ["scheduled","pending-review"].includes(record.status)
  );

  const scheduled=(
    engagement.stage==="TOUR_SCHEDULED" &&
    booking.status==="scheduled" &&
    active.length===1 &&
    active[0].id===booking.id &&
    (
      booking.provider==="calendly"
        ?engagement.activeTourBookingId===booking.id
        :(
          !engagement.activeTourBookingId ||
          engagement.activeTourBookingId===booking.id
        )
    )
  );

  if(scheduled){

    result.recordCompleted=true;

    result.recordNoShow=
      Number.isFinite(Date.parse(booking.endsAt)) &&
      Date.parse(booking.endsAt)<=now.getTime();

    return result;
  }

  for(const outcome of [
    "completed","no-show","cancelled"
  ]){

    try{

      correctTourOutcome({
        engagement,
        booking,
        records,
        input:{
          outcome,
          expectedBookingVersion:booking.version,
          reason:"Read-only outcome eligibility inspection"
        },
        now
      });

      result.correctionOptions.push(outcome);

    }catch(error){

      if(![400,409].includes(error.status)){
        throw error;
      }
    }
  }

  return result;
}

async function listTours(crm,engagementId,{actor}={}){
  authorize(crm,actor);

  const row=await loadProspect(crm,engagementId);

  // Do not silently operate on an incomplete booking list.
  const records=await crm.store.list("bookings",501);

  if(records.length>500){
    throw fail(409,"Booking inventory requires pagination");
  }

  const related=records.filter(
    b=>b.engagementId===engagementId
  );

  const versioned=await Promise.all(
    related.map(async b=>{
      const current=await crm.store.get("bookings",b.id);
      if(!current || current.value.engagementId!==engagementId){
        throw fail(409,"Appointment inventory changed; refresh");
      }
      return {...current.value,version:current.version};
    })
  );

  return {
    engagementId,
    stage:row.value.stage,
    version:row.version,
    bookings:versioned
      .filter(b=>b.engagementId===engagementId)
      .map(b=>({
        id:b.id,
        version:b.version,
        provider:b.provider,
        source:b.source || b.provider,
        propertyId:b.propertyId,
        startsAt:b.startsAt,
        endsAt:b.endsAt,
        status:b.status,
        crmSyncStatus:b.crmSyncStatus,
        updatedAt:b.updatedAt,
        providerStatus:
          typeof b.providerStatus==="string"
            ?b.providerStatus:null,
        providerOutcomeConflict:
          b.providerOutcomeConflict===true,
        landlordOutcome:b.landlordOutcome
          ?{
            status:b.landlordOutcome.status,
            recordedAt:b.landlordOutcome.recordedAt,
            corrected:b.landlordOutcome.corrected===true
          }:null,
        outcomeCapabilities:tourOutcomeCapabilities(
          row.value,b,versioned,new Date()
        )
      }))
      .sort((a,b)=>
        String(b.startsAt).localeCompare(
          String(a.startsAt)
        )
      )
  };
}

async function manageManualTour(
  crm,engagementId,input,
  {actor,now=new Date()}={}
){
  authorize(crm,actor);

  if(!input ||
     typeof input!=="object" ||
     Array.isArray(input) ||
     !ACTIONS.has(input.action) ||
     input.confirmed!==true ||
     typeof input.expectedVersion!=="string" ||
     typeof input.requestId!=="string" ||
     !/^[a-zA-Z0-9_-]{16,100}$/.test(input.requestId)){
    throw fail(400,"Invalid confirmed tour operation");
  }

  const allowed=new Set([
    "action","confirmed","expectedVersion",
    "requestId","bookingId","startsAt",
    "endsAt","source","outcome",
    "reason","expectedBookingVersion"
  ]);

  if(Object.keys(input).some(key=>!allowed.has(key))){
    throw fail(400,"Unexpected tour operation field");
  }

  if(!(now instanceof Date) ||
     !Number.isFinite(now.getTime())){
    throw fail(400,"Invalid operation time");
  }

  const correction=input.action==="correct-outcome";

  if(correction){
    validateOutcomeRequest(input);
  }

  const coordinationOptions=crm.store.dependencyCoordination
    ?{expectedDependencyRevision:
      await readDependencyRevision(crm.store)}
    :{};

  const operationId="mt_"+crypto.createHash("sha256")
    .update(crm.scope+"|"+engagementId+"|"+input.requestId)
    .digest("hex").slice(0,40);

  const fingerprint=crypto.createHash("sha256")
    .update(JSON.stringify([
      input.action,input.bookingId || null,
      input.startsAt || null,input.endsAt || null,
      input.source || null,input.expectedVersion,
      actor,
      ...(correction || input.expectedBookingVersion!==undefined
        ?[
          input.outcome || null,
          input.reason || null,
          input.expectedBookingVersion || null
        ]:[])
    ]))
    .digest("hex");

  const previous=await crm.store.get(
    "manualtouroperations",operationId
  );

  if(previous){
    if(previous.value.fingerprint!==fingerprint){
      throw fail(409,"Operation identifier already used");
    }

    return {
      ...previous.value.result,
      duplicate:true
    };
  }

  const row=await loadProspect(crm,engagementId);
  const engagement=row.value;

  if(row.version!==input.expectedVersion){
    throw fail(409,"Prospect changed; refresh and retry");
  }

  const timestamp=now.toISOString();

  let booking;
  let bookingWrite;
  let nextStage=engagement.stage;
  let previousBooking=null;

  const records=await crm.store.list(
    "bookings",501
  );

  if(records.length>500){
    throw fail(409,"Booking inventory requires pagination");
  }

  const active=records.filter(b=>
    b.engagementId===engagementId &&
    ["scheduled","pending-review"].includes(b.status)
  );

  if(input.action==="schedule" ||
     input.action==="record-completed"){

    const historical=
      input.action==="record-completed";

    if(!SCHEDULABLE_STAGES.has(engagement.stage) ||
       active.length!==0 ||
       engagement.activeTourBookingId){
      throw fail(409,"Prospect already has a tour or requires review");
    }

    if(!SOURCES.has(input.source)){
      throw fail(400,"Valid appointment source required");
    }

    const times=validateTime(
      input,now,{historical}
    );

    booking={
      id:id("mb_"),
      provider:"manual",
      source:input.source,
      propertyId:engagement.targetId,
      engagementId,
      ...times,
      status:historical?"completed":"scheduled",
      ...(historical
        ?{
          outcomeRecordedAt:timestamp,
          outcomeRecordedBy:actor
        }
        :{}),
      crmSyncStatus:"completed",
      createdAt:timestamp,
      updatedAt:timestamp,
      createdBy:actor,
      updatedBy:actor
    };

    nextStage=historical
      ?"TOUR_COMPLETED":"TOUR_SCHEDULED";

    bookingWrite={
      operation:"create",
      collection:"bookings",
      id:booking.id,
      value:booking
    };

  }else{

    const manualId=/^mb_[a-f0-9]{32}$/
      .test(input.bookingId || "");

    const providerId=/^b_[a-f0-9]{40}$/
      .test(input.bookingId || "");

    if(!manualId && !providerId){
      throw fail(409,"Valid appointment reference required");
    }

    const current=await crm.store.get(
      "bookings",input.bookingId
    );

    if(!current ||
       current.value.id!==input.bookingId ||
       current.value.provider!==
         (manualId?"manual":"calendly") ||
       current.value.engagementId!==engagementId ||
       current.value.propertyId!==engagement.targetId ||
       current.value.crmSyncStatus!=="completed"){

      throw fail(409,"Appointment requires staff review");
    }

    if(providerId){

      const {bookingId}=require("./calendlyBookings");

      if(
        typeof current.value.providerInviteeId!=="string" ||
        !/^https:\/\/api\.calendly\.com\/scheduled_events\/[a-zA-Z0-9-]+\/invitees\/[a-zA-Z0-9-]+$/
          .test(current.value.providerInviteeId) ||
        bookingId(current.value.providerInviteeId)!==input.bookingId ||
        !["complete","no-show","correct-outcome"]
          .includes(input.action)
      ){

        throw fail(409,"Use Calendly to manage provider appointments");
      }

      validateOutcomeRequest(input);
    }

    if(correction || providerId){

      if(current.version!==input.expectedBookingVersion){

        throw fail(409,"Appointment changed; refresh and retry");
      }

      if(engagement.application ||
         engagement.handoff ||
         engagement.parallelMoveIn){

        throw fail(409,"Subsequent rental activity requires review");
      }

      for(const collection of [
        "lease-owner-drafts",
        "lease-owner-draft-approvals"
      ]){

        const dependencies=await crm.store.list(collection,1001);

        if(dependencies.length>1000 ||
           dependencies.some(record=>
             record.engagementId===engagementId
           )){

          throw fail(409,"Leasing dependencies require review");
        }
      }
    }

    if(!correction &&
       (
         current.value.status!=="scheduled" ||
         engagement.stage!=="TOUR_SCHEDULED" ||
         active.length!==1 ||
         active[0].id!==input.bookingId ||
         (engagement.activeTourBookingId &&
          engagement.activeTourBookingId!==input.bookingId)
       )){

      throw fail(409,"Appointment requires staff review");
    }

    if(providerId &&
       !correction &&
       engagement.activeTourBookingId!==input.bookingId){

      throw fail(409,"Provider appointment ownership requires review");
    }

    previousBooking=current.value;

    booking={
      ...current.value,
      updatedAt:timestamp,
      updatedBy:actor
    };

    if(correction){
      const outcome=correctTourOutcome({
        engagement,booking,records,input,now
      });

      booking.status=outcome.status;
      booking.outcomeRecordedAt=timestamp;
      booking.outcomeRecordedBy=actor;
      booking.outcomeCorrectionReason=input.reason.trim();
      nextStage=outcome.stage;
    }else if(input.action==="reschedule"){
      Object.assign(
        booking,validateTime(input,now)
      );
    }else{
      if(input.action==="no-show" &&
         (!Number.isFinite(Date.parse(booking.endsAt)) ||
          Date.parse(booking.endsAt)>now.getTime())){
        throw fail(409,"Appointment has not ended");
      }

      // Staff may record an actual completed showing
      // before the originally scheduled appointment ends.
      // The original scheduled times remain unchanged.

      const outcome=OUTCOMES[input.action];

      booking.status=outcome.status;
      booking.outcomeRecordedAt=timestamp;
      booking.outcomeRecordedBy=actor;

      nextStage=outcome.stage;
    }

    bookingWrite={
      operation:"replace",
      collection:"bookings",
      id:booking.id,
      expectedVersion:current.version,
      value:booking
    };
  }

  const terminalOutcome=[
    "completed","cancelled","no-show"
  ].includes(booking.status);

  if(correction || booking.provider==="calendly"){
    const tasks=await crm.store.list("tasks",1001);

    if(tasks.length>1000 || tasks.some(task=>
      task.engagementId===engagementId &&
      (
        ["reserved","uncertain","delivery-uncertain","sending","in-flight"]
          .includes(task.deliveryStatus) ||
        ["reserved","sending","in-flight"]
          .includes(task.status)
      )
    )){
      throw fail(409,"Resolve outstanding delivery before recording tour outcome");
    }
  }

  if(terminalOutcome){
    booking.landlordOutcome={
      status:booking.status,
      recordedAt:timestamp,
      recordedBy:actor,
      ...(typeof input.reason==="string"
        ?{reason:input.reason.trim()}:{}),
      corrected:correction
    };
  }

  bookingWrite.value=booking;

  const result={
    bookingId:booking.id,
    engagementId,
    stage:nextStage,
    status:booking.status,
    startsAt:booking.startsAt,
    endsAt:booking.endsAt,
    provider:booking.provider,
    deliveryEnabled:false
  };

  const auditId=id("a_");

  const audit={
    id:auditId,
    action:"manual-tour-"+input.action,
    type:"manual-tour-"+input.action,
    scope:crm.scope,
    entityId:engagementId,
    at:timestamp,
    details:{
      bookingId:booking.id,
      previousStage:engagement.stage,
      nextStage,
      ...(correction || booking.provider==="calendly"
        ?{reason:input.reason.trim()}:{}),
      provider:booking.provider
    },
    actor,
    engagementId,
    contactId:engagement.contactId,
    bookingId:booking.id,
    propertyId:engagement.targetId,
    previousStage:engagement.stage,
    nextStage,
    previousBooking:previousBooking
      ?{
        status:previousBooking.status,
        startsAt:previousBooking.startsAt,
        endsAt:previousBooking.endsAt
      }:null,
    nextBooking:{
      status:booking.status,
      startsAt:booking.startsAt,
      endsAt:booking.endsAt
    },
    createdAt:timestamp
  };

  const writes=[
    ...(correction || booking.provider==="calendly"
      ?[{
        operation:"assertVersion",
        collection:"contacts",
        id:engagement.contactId,
        expectedVersion:row.contact.version
      }]:[]),
    bookingWrite,
    {
      operation:"replace",
      collection:"engagements",
      id:engagementId,
      expectedVersion:row.version,
      value:{
        ...engagement,
        stage:nextStage,
        currentTourOutcome:terminalOutcome
          ?{
            bookingId:booking.id,
            status:booking.status,
            recordedAt:timestamp,
            recordedBy:actor
          }:null,
        activeTourBookingId:
          booking.status==="scheduled"
            ?booking.id:null,
        history:[
          ...(engagement.history || []),
          ...(nextStage!==engagement.stage
            ?[{
              at:timestamp,
              actor,
              from:engagement.stage,
              stage:nextStage,
              evidence:correction
                ?input.reason.trim()
                :"Staff-confirmed "+booking.provider+" tour "+
                  input.action+"; booking "+booking.id,
              ...(correction?{
                operation:"tour-outcome-correction",
                bookingId:booking.id
              }:{})
            }]
            :[])
        ],
        nextAction:nextStage==="TOUR_SCHEDULED"
          ?"Attend scheduled tour"
          :nextStage==="TOUR_COMPLETED"
            ?"Review tour outcome and next steps"
            :nextStage==="TOUR_CANCELLED" ||
             nextStage==="NO_SHOW"
              ?"Review whether to offer another tour"
              :"",
        nextActionOwner:"staff",
        nextActionAt:timestamp,
        updatedAt:timestamp
      }
    },
    {
      operation:"create",
      collection:"audits",
      id:auditId,
      value:audit
    },
    {
      operation:"create",
      collection:"manualtouroperations",
      id:operationId,
      value:{
        id:operationId,
        engagementId,
        bookingId:booking.id,
        fingerprint,
        result,
        createdAt:timestamp
      }
    }
  ];

  try{
    await crm.store.commit(
      writes,coordinationOptions
    );
  }catch(error){
    if(error instanceof StoreConflict){
      const replay=await crm.store.get(
        "manualtouroperations",operationId
      );

      if(replay?.value.fingerprint===fingerprint){
        return {
          ...replay.value.result,
          duplicate:true
        };
      }

      throw fail(409,"Concurrent update; refresh and retry");
    }

    throw error;
  }

  return {...result,duplicate:false};
}

module.exports={
  listTours,
  manageManualTour
};
