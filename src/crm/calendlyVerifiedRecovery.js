"use strict";

const crypto=require("crypto");

const {
  StoreConflict
}=require("./storage");

const {
  loadRecoveryReview
}=require("./appointmentRecoveryReview");

const {
  bookingId
}=require("./calendlyBookings");

const {
  assessCalendlyReconciliation
}=require("./calendlyReconciliation");

const {
  verifyApprovedCalendlyOwnership
}=require("./calendlyOwnership");

const INVITEE=
  /^(https:\/\/api\.calendly\.com\/scheduled_events\/[A-Za-z0-9-]+)\/invitees\/[A-Za-z0-9-]+$/;

const DATABASES={
  "rental-staging":"rental-email-staging",
  "rental-live":"rental-leads-prod"
};

function authorize(crm,env){
  if(!crm?.store ||
     !DATABASES[crm.scope] ||
     crm.store.databaseId!==DATABASES[crm.scope] ||
     env.CRM_SCOPE!==crm.scope ||
     env.CRM_DATABASE!==DATABASES[crm.scope] ||
     env.GOOGLE_CLOUD_PROJECT!=="altruistic-platform" ||
     env.CRM_BACKEND!=="firestore" ||
     env.CRM_DELIVERY_MODE!=="disabled" ||
     env.CRM_PRODUCTION_EMAIL_ENABLED!=="false" ||
     env.PHASE27_CALENDLY_RECOVERY_ENABLED!=="true" ||
     env.FIRESTORE_EMULATOR_HOST){
    throw Object.assign(
      Error("Verified recovery not authorized"),
      {status:403}
    );
  }

  if(crm.scope==="rental-live" &&
     env.PHASE27_CALENDLY_RECOVERY_LIVE_ENABLED!=="true"){
    throw Object.assign(
      Error("Production recovery not authorized"),
      {status:403}
    );
  }
}

function review(reason){
  return {
    status:"requires-review",
    reason,
    changed:false,
    deliveryEnabled:false
  };
}

function unchanged(reason){
  return {
    status:"unchanged",
    reason,
    changed:false,
    deliveryEnabled:false
  };
}

function sameInstant(a,b){
  return Number.isFinite(Date.parse(a)) &&
    Date.parse(a)===Date.parse(b);
}

function verifiedPurpose(invitee){
  const answers=Array.isArray(
    invitee?.questions_and_answers
  ) ? invitee.questions_and_answers : [];

  const matches=answers.filter(a=>
    typeof a?.question==="string" &&
    a.question.trim().toLowerCase()===
      "appointment purpose"
  );

  return matches.length===1 &&
    typeof matches[0].answer==="string" &&
    matches[0].answer.trim().toLowerCase()===
      "property tour";
}

async function loadContext(crm,id){
  const b=await crm.store.get("bookings",id);

  if(!b || b.value.id!==id ||
     b.value.provider!=="calendly" ||
     !b.value.engagementId ||
     !INVITEE.test(b.value.providerInviteeId || "") ||
     bookingId(b.value.providerInviteeId)!==id){
    return null;
  }

  const e=await crm.store.get(
    "engagements",b.value.engagementId
  );

  if(!e || e.value.id!==b.value.engagementId ||
     !e.value.contactId){
    return null;
  }

  const c=await crm.store.get(
    "contacts",e.value.contactId
  );

  if(!c || c.value.id!==e.value.contactId){
    return null;
  }

  if(crm.scope==="rental-staging" &&
     (
       !/^Fictional\s+/i.test(c.value.name || "") ||
       !/@example\.test$/i.test(c.value.email || "") ||
       c.value.phone
     )){
    return null;
  }

  return {b,e,c};
}

async function eligible(crm,context,now){
  const bookings=await crm.store.list(
    "bookings",1001
  );

  if(bookings.length>1000){
    return {
      action:"staff-review",
      classification:"inventory-limit-exceeded"
    };
  }

  const result=assessCalendlyReconciliation({
    bookings,
    engagements:[context.e.value],
    contacts:[context.c.value],
    scope:crm.scope,
    now
  });

  return result.records.find(
    r=>r.bookingId===context.b.value.id
  ) || null;
}

function verifyProvider(context,provider){
  const b=context.b.value;
  const c=context.c.value;

  const event=provider?.scheduledEvent;
  const invitee=provider?.invitee;

  const ownership=verifyApprovedCalendlyOwnership({
    scheduledEvent:event
  });

  if(!ownership.verified ||
     ownership.propertyId!==b.propertyId){
    return "provider-property-ownership-mismatch";
  }

  const expected=b.providerInviteeId.match(INVITEE)[1];

  if(event?.uri!==expected ||
     invitee?.uri!==b.providerInviteeId ||
     invitee?.event!==expected){
    return "provider-reference-mismatch";
  }

  if(typeof invitee.email!=="string" ||
     invitee.email.trim().toLowerCase()!==
       c.email.trim().toLowerCase()){
    return "provider-email-mismatch";
  }

  if(!sameInstant(b.startsAt,event.start_time) ||
     !sameInstant(b.endsAt,event.end_time)){
    return "provider-appointment-time-mismatch";
  }

  if(b.status==="cancelled"){
    if(invitee.status!=="canceled"){
      return "provider-cancellation-unconfirmed";
    }

    return null;
  }

  if(event.status!=="active" ||
     invitee.status!=="active"){
    return "provider-appointment-not-active";
  }

  if(!verifiedPurpose(invitee)){
    return "provider-purpose-unverified";
  }

  return null;
}

async function recoverVerifiedBooking(
  crm,id,{
    env={},
    fetchProviderResources,
    now=new Date()
  }={}
){
  authorize(crm,env);

  if(!/^b_[a-f0-9]{40}$/.test(id || "") ||
     typeof fetchProviderResources!=="function" ||
     !(now instanceof Date) ||
     !Number.isFinite(now.getTime())){
    throw Object.assign(
      Error("Invalid recovery request"),
      {status:400}
    );
  }

  const initial=await loadContext(crm,id);

  if(!initial){
    return review("booking-context-unavailable");
  }

  if(
    ["completed","no-show"].includes(
      initial.b.value.status
    ) ||
    initial.b.value.landlordOutcome
  ){

    return initial.b.value.providerOutcomeConflict
      ?review("provider-landlord-outcome-conflict")
      :unchanged("landlord-outcome-preserved");
  }

  const assessment=await eligible(
    crm,initial,now
  );

  if(assessment?.action!==
     "verify-provider-before-recovery"){
    return assessment?.action==="none" ||
      assessment?.action==="staff-outcome-required"
      ? unchanged(assessment.classification)
      : review(
          assessment?.classification ||
          "recovery-not-eligible"
        );
  }

  const inviteeUri=initial.b.value.providerInviteeId;
  const scheduledEventUri=inviteeUri.match(INVITEE)[1];

  let provider;

  try{
    provider=await fetchProviderResources({
      scheduledEventUri,
      inviteeUri
    });
  }catch(_){
    return {
      status:"retry-required",
      reason:"provider-unavailable",
      changed:false,
      deliveryEnabled:false
    };
  }

  const current=await loadContext(crm,id);

  if(!current ||
     current.b.version!==initial.b.version ||
     current.e.version!==initial.e.version ||
     current.c.version!==initial.c.version){
    return review("crm-changed-during-verification");
  }

  const latest=await eligible(crm,current,now);

  if(latest?.action!==
     "verify-provider-before-recovery"){
    return review("recovery-eligibility-changed");
  }

  const verificationError=verifyProvider(
    current,provider
  );

  if(verificationError){
    return review(verificationError);
  }

  const b=current.b.value;
  const e=current.e.value;

  const timestamp=now.toISOString();
  const cancellation=b.status==="cancelled";

  let target=e.stage;

  if(cancellation &&
     e.stage==="TOUR_SCHEDULED"){
    if(e.activeTourBookingId!==id){
      return review("cancellation-ownership-ambiguous");
    }

    target="TOUR_CANCELLED";
  }

  if(!cancellation &&
     e.stage==="TOUR_OFFERED"){
    // Do not automatically schedule an elapsed tour.
    if(Date.parse(b.endsAt)<=now.getTime()){
      return review("elapsed-booking-needs-outcome");
    }

    target="TOUR_SCHEDULED";
  }

  if(!cancellation &&
     !["TOUR_OFFERED","TOUR_SCHEDULED"].includes(
       e.stage
     )){
    return review("stage-no-longer-eligible");
  }

  const changedStage=target!==e.stage;

  const updated={
    ...e,
    stage:target,
    updatedAt:timestamp,
    dependencyRevision:
      crypto.randomBytes(16).toString("hex"),
    ...(changedStage?{
      activeTourBookingId:
        target==="TOUR_SCHEDULED"?id:null,
      nextAction:target==="TOUR_SCHEDULED"
        ?"Attend scheduled property tour"
        :"Review cancelled tour",
      nextActionOwner:"staff",
      nextActionAt:timestamp,
      history:[
        ...(e.history || []),
        {
          from:e.stage,
          stage:target,
          actor:"system:calendly-reconciliation",
          at:timestamp,
          evidence:"Current provider appointment verified",
          operation:"provider-verified-recovery"
        }
      ]
    }:{})
  };

  const auditId="p27_"+crypto.createHash("sha256")
    .update(JSON.stringify([
      crm.scope,id,
      current.b.version,
      current.e.version,
      target
    ]))
    .digest("hex").slice(0,40);

  // Do not restore a scheduled rental tour against
  // an incompatible landlord review. Verified
  // cancellations remain independently recoverable.
  const reviewProtection=
    target==="TOUR_SCHEDULED"
      ?await loadRecoveryReview(
        crm,current.b.value
      )
      :null;

  if(reviewProtection?.blocked){
    return review(
      "landlord-purpose-review"
    );
  }

  try{
    await crm.store.commit([
      ...(reviewProtection?.guard
        ?[reviewProtection.guard]
        :[]),
      {
        operation:"replace",
        collection:"contacts",
        id:current.c.value.id,
        expectedVersion:current.c.version,
        value:current.c.value
      },
      {
        operation:"replace",
        collection:"engagements",
        id:e.id,
        expectedVersion:current.e.version,
        value:updated
      },
      {
        operation:"replace",
        collection:"bookings",
        id,
        expectedVersion:current.b.version,
        value:{
          ...b,
          crmSyncStatus:"completed",
          reconciledAt:timestamp,
          updatedAt:timestamp
        }
      },
      {
        operation:"create",
        collection:"audits",
        id:auditId,
        value:{
          id:auditId,
          scope:crm.scope,
          actor:"system:calendly-reconciliation",
          type:"provider-verified-booking-recovery",
          entityId:e.id,
          at:timestamp,
          details:{
            bookingId:id,
            previousStage:e.stage,
            stage:target,
            classification:latest.classification,
            providerStatus:provider.invitee.status
          }
        }
      }
    ]);
  }catch(error){
    if(error instanceof StoreConflict){
      return review("concurrent-recovery-conflict");
    }

    throw error;
  }

  return {
    status:"recovered",
    changed:true,
    stage:target,
    deliveryEnabled:false
  };
}

module.exports={
  recoverVerifiedBooking
};
