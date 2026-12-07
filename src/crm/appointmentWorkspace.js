"use strict";

const {
  loadAppointmentSnapshot
}=require("./calendlyAppointmentSnapshot");

const {
  dashboardEnabled
}=require("./calendlyDashboard");

const {
  COLLECTION:REVIEW_COLLECTION,
  applicableReview
}=require("./appointmentReviews");

const {
  COLLECTION:COMMAND_COLLECTION,
  commandId
}=require("./appointmentAssociationCommands");

const PROPERTIES=new Set([
  "virginia","ziegler"
]);

function workspaceEnabled(crm,env){
  return Boolean(
    dashboardEnabled(crm,env) &&
    env.PHASE28_APPOINTMENT_WORKSPACE_ENABLED==="true" &&
    (
      crm.scope!=="rental-live" ||
      env.PHASE28_APPOINTMENT_WORKSPACE_LIVE_ENABLED==="true"
    )
  );
}

function safeName(value,fallback){
  return typeof value==="string"
    ?value
      .replace(/[\u0000-\u001f\u007f]/g," ")
      .trim().slice(0,120) || fallback
    :fallback;
}

function unavailable(){
  return {
    coverage:"unavailable",
    observedAt:null,
    counts:null,
    appointments:[],
    deliveryEnabled:false
  };
}

function linkedProspect({
  booking,bookingId,propertyId,
  engagements,contacts,scope
}){
  if(!booking ||
     booking.id!==bookingId ||
     booking.propertyId!==propertyId ||
     !booking.engagementId){
    return null;
  }

  const e=engagements.get(
    booking.engagementId
  );

  if(!e ||
     e.archivedAt ||
     e.supersededBy ||
     e.domain!=="rental" ||
     e.targetId!==propertyId ||
     (e.scope && e.scope!==scope)){
    return null;
  }

  const c=contacts.get(e.contactId);

  if(!c ||
     c.archivedAt ||
     (c.scope && c.scope!==scope)){
    return null;
  }

  return {
    engagementId:e.id,
    prospectName:safeName(
      c.name,"Rental prospect"
    ),
    stage:e.stage,
    activeBooking:
      e.activeTourBookingId===bookingId
  };
}

function projectWorkspace({
  snapshot,
  bookings,
  engagements,
  contacts,
  reviews=[],
  commands=[],
  scope,
  now=new Date()
}){
  if(!snapshot ||
     !["complete","stale","unavailable"]
       .includes(snapshot.coverage) ||
     !Array.isArray(snapshot.appointments) ||
     !Array.isArray(bookings) ||
     !Array.isArray(engagements) ||
     !Array.isArray(contacts) ||
     !(now instanceof Date) ||
     !Number.isFinite(now.getTime())){
    throw Error("Appointment workspace unavailable");
  }

  function index(records){
    const map=new Map();

    for(const record of records){
      if(!record ||
         typeof record.id!=="string" ||
         map.has(record.id)){
        throw Error("Invalid workspace inventory");
      }

      map.set(record.id,record);
    }

    return map;
  }

  const bookingMap=index(bookings);
  const engagementMap=index(engagements);
  const contactMap=index(contacts);

  const reviewMap=new Map();

  for(const review of reviews){
    if(reviewMap.has(review.bookingId)){
      throw Error("Duplicate appointment review");
    }

    reviewMap.set(
      review.bookingId,review
    );
  }


  const commandMap=new Map();

  for(const command of commands){

    if(command.scope!==scope ||
       !/^b_[a-f0-9]{40}$/.test(
         command.bookingId || ""
       ) ||
       command.id!==commandId(
         scope,command.bookingId
       )){
      continue;
    }

    if(commandMap.has(command.bookingId)){
      throw Error("Duplicate association command");
    }

    commandMap.set(
      command.bookingId,command
    );
  }

  const appointments=[];
  const seen=new Set();

  for(const a of snapshot.appointments){

    if(!/^b_[a-f0-9]{40}$/.test(
      a.bookingId || ""
    ) ||
       !PROPERTIES.has(a.propertyId) ||
       seen.has(a.bookingId)){
      throw Error("Invalid appointment inventory");
    }

    seen.add(a.bookingId);

    const booking=bookingMap.get(a.bookingId);

    const command=commandMap.get(a.bookingId);

    const commandStatus=command &&
      [
        "pending",
        "associated",
        "requires-review",
        "expired"
      ].includes(command.status)
      ?command.status
      :null;


    const linked=booking?.provider==="calendly"
      ?linkedProspect({
        booking,
        bookingId:a.bookingId,
        propertyId:a.propertyId,
        engagements:engagementMap,
        contacts:contactMap,
        scope
      })
      :null;

    const review=applicableReview(
      reviewMap.get(a.bookingId),
      a,scope
    );

    const conflictingReview=
      review?.purpose==="other-appointment" &&
      Boolean(booking?.engagementId);

    const purpose=conflictingReview
      ?"confirmation-required"
      :(review?.purpose || a.purpose);

    const reasons=[];

    if(conflictingReview){
      reasons.push("review-crm-association");
    }

    const active=[
      "upcoming","in-progress"
    ].includes(a.status);

    if(active &&
       purpose==="confirmation-required"){
      reasons.push(
        "confirm-appointment-purpose"
      );
    }

    if(active &&
       purpose!=="other-appointment" &&
       !linked){
      reasons.push(
        "associate-prospect"
      );
    }

    if(active && linked &&
       (
         !linked.activeBooking ||
         linked.stage!=="TOUR_SCHEDULED" ||
         booking.crmSyncStatus!=="completed" ||
         booking.status!=="scheduled" ||
         Date.parse(booking.startsAt)!==
           Date.parse(a.startsAt) ||
         Date.parse(booking.endsAt)!==
           Date.parse(a.endsAt)
       )){
      reasons.push(
        "review-crm-association"
      );
    }

    if(a.status==="confirmation-required"){
      reasons.push(
        "confirm-appointment-status"
      );
    }

    if(a.status==="cancelled" &&
       booking?.status==="scheduled"){
      reasons.push(
        "review-cancellation"
      );
    }

    if(a.status==="elapsed" &&
       booking?.status==="scheduled" &&
       linked?.activeBooking &&
       linked.stage==="TOUR_SCHEDULED"){
      reasons.push("record-tour-outcome");
    }

    if(a.status==="elapsed" &&
       purpose!=="other-appointment" &&
       (!booking || !linked)){
      reasons.push(
        "review-past-appointment"
      );
    }

    if(commandStatus==="pending" &&
       !linked){
      const position=reasons.indexOf(
        "associate-prospect"
      );

      if(position>=0){
        reasons.splice(position,1);
      }

      reasons.push("association-pending");
    }

    if(["requires-review","expired"]
       .includes(commandStatus) &&
       !linked &&
       purpose!=="other-appointment"){
      reasons.push("review-association-command");
    }

    appointments.push({
      bookingId:a.bookingId,
      propertyId:a.propertyId,
      displayName:safeName(
        a.inviteeName,"Calendly invitee"
      ),
      startsAt:a.startsAt,
      endsAt:a.endsAt,
      status:a.status,
      purpose,
      purposeSource:review
        ?"landlord-confirmed"
        :"calendly-provider",
      reviewedAt:review?.reviewedAt || null,
      source:"calendly-provider",
      engagementId:linked?.engagementId || null,
      prospectName:linked?.prospectName || null,
      association:linked?"linked":"unmatched",
      associationCommandStatus:commandStatus,
      associationRequestedAt:
        commandStatus?command.requestedAt:null,
      reviewReasons:[...new Set(reasons)],
      providerFresh:
        snapshot.coverage==="complete"
    });
  }

  // Preserve manually scheduled appointments.
  // They do not require a Calendly provider record.
  for(const b of bookings){

    if(b.provider!=="manual" ||
       b.status!=="scheduled" ||
       !PROPERTIES.has(b.propertyId) ||
       !/^mb_[a-f0-9]{32}$/.test(b.id || "") ||
       b.crmSyncStatus!=="completed"){
      continue;
    }

    const linked=linkedProspect({
      booking:b,
      bookingId:b.id,
      propertyId:b.propertyId,
      engagements:engagementMap,
      contacts:contactMap,
      scope
    });

    if(!linked ||
       !linked.activeBooking ||
       linked.stage!=="TOUR_SCHEDULED"){
      continue;
    }

    const starts=Date.parse(b.startsAt);
    const ends=Date.parse(b.endsAt);

    if(!Number.isFinite(starts) ||
       !Number.isFinite(ends) ||
       ends<=starts){
      continue;
    }

    const status=ends<=now.getTime()
      ?"elapsed"
      :starts<=now.getTime()
        ?"in-progress"
        :"upcoming";

    appointments.push({
      bookingId:b.id,
      propertyId:b.propertyId,
      displayName:linked.prospectName,
      startsAt:new Date(starts).toISOString(),
      endsAt:new Date(ends).toISOString(),
      status,
      purpose:"property-tour",
      source:"manual",
      engagementId:linked.engagementId,
      prospectName:linked.prospectName,
      association:"linked",
      reviewReasons:
        status==="elapsed"
          ?["record-tour-outcome"]
          :[],
      providerFresh:null
    });
  }

  // A local Calendly record missing from the provider
  // inventory is not proof that a cancellation occurred.
  // Keep it visible as an unconfirmed CRM record.
  for(const b of bookings){

    if(b.provider!=="calendly" ||
       b.status!=="scheduled" ||
       seen.has(b.id) ||
       !/^b_[a-f0-9]{40}$/.test(b.id || "") ||
       !PROPERTIES.has(b.propertyId)){
      continue;
    }

    const linked=linkedProspect({
      booking:b,
      bookingId:b.id,
      propertyId:b.propertyId,
      engagements:engagementMap,
      contacts:contactMap,
      scope
    });

    if(!linked ||
       !linked.activeBooking ||
       linked.stage!=="TOUR_SCHEDULED"){
      continue;
    }

    const starts=Date.parse(b.startsAt);
    const ends=Date.parse(b.endsAt);

    if(!Number.isFinite(starts) ||
       !Number.isFinite(ends) ||
       ends<=starts){
      continue;
    }

    appointments.push({
      bookingId:b.id,
      propertyId:b.propertyId,
      displayName:linked.prospectName,
      startsAt:new Date(starts).toISOString(),
      endsAt:new Date(ends).toISOString(),
      status:"confirmation-required",
      purpose:"property-tour",
      source:"crm-record",
      engagementId:linked.engagementId,
      prospectName:linked.prospectName,
      association:"linked",
      reviewReasons:[
        "verify-provider-appointment"
      ],
      providerFresh:false
    });
  }

  appointments.sort((a,b)=>
    a.startsAt.localeCompare(b.startsAt) ||
    a.bookingId.localeCompare(b.bookingId)
  );

  const countStatus=status=>
    appointments.filter(
      a=>a.status===status
    ).length;

  const counts={
    // Do not claim the combined calendar is
    // complete when provider coverage is unavailable.
    upcoming:snapshot.coverage==="complete"
      ?countStatus("upcoming")
      :null,
    inProgress:snapshot.coverage==="complete"
      ?countStatus("in-progress")
      :null,
    manualUpcoming:appointments.filter(a=>
      a.source==="manual" &&
      a.status==="upcoming"
    ).length,
    outcomesRequired:appointments.filter(a=>
      a.reviewReasons.includes(
        "record-tour-outcome"
      )
    ).length,
    needsReview:appointments.filter(a=>
      a.reviewReasons.length>0
    ).length
  };

  return {
    coverage:snapshot.coverage,
    observedAt:snapshot.observedAt || null,
    from:snapshot.from || null,
    through:snapshot.through || null,
    counts,
    appointments,
    deliveryEnabled:false
  };
}

async function buildAppointmentWorkspace(
  crm,{
    env={},
    now=new Date(),
    limit=1000
  }={}
){
  if(!workspaceEnabled(crm,env)){
    return null;
  }

  if(!Number.isInteger(limit) ||
     limit<1 || limit>1000){
    return unavailable();
  }

  try{
    async function read(collection){
      const records=await crm.store.list(
        collection,limit+1
      );

      if(records.length>limit){
        throw Error("Incomplete workspace inventory");
      }

      return records;
    }

    const [
      snapshot,
      bookings,
      engagements,
      contacts,
      reviews,
      commands
    ]=await Promise.all([
      loadAppointmentSnapshot(crm,{now}),
      read("bookings"),
      read("engagements"),
      read("contacts"),
      read(REVIEW_COLLECTION),
      read(COMMAND_COLLECTION)
    ]);

    return projectWorkspace({
      snapshot,
      bookings,
      engagements,
      contacts,
      reviews,
      commands,
      scope:crm.scope,
      now
    });

  }catch(_){
    return unavailable();
  }
}

module.exports={
  workspaceEnabled,
  projectWorkspace,
  buildAppointmentWorkspace
};
