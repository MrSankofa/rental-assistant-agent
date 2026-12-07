"use strict";

const {
  bookingId
}=require("./calendlyBookings");

const {
  makeCalendlyCandidateLookup
}=require("./calendlyCandidates");

const {
  verifyApprovedCalendlyOwnership
}=require("./calendlyOwnership");

const {
  projectProviderInventory
}=require("./calendlyAppointmentSnapshot");

const {
  COLLECTION:REVIEW_COLLECTION,
  reviewId,
  applicableReview
}=require("./appointmentReviews");

const INVITEE=
  /^https:\/\/api\.calendly\.com\/scheduled_events\/[A-Za-z0-9-]+\/invitees\/[A-Za-z0-9-]+$/;

function verifiedTourPurpose(invitee){
  const answers=Array.isArray(
    invitee.questions_and_answers
  )?invitee.questions_and_answers:[];

  const matching=answers.filter(a=>
    typeof a?.question==="string" &&
    a.question.trim().toLowerCase()===
      "appointment purpose"
  );

  return matching.length===1 &&
    typeof matching[0].answer==="string" &&
    matching[0].answer.trim().toLowerCase()===
      "property tour";
}

async function assessMissedAppointments(
  crm,inventory,{
    loadCandidates=makeCalendlyCandidateLookup(crm),
    useLandlordReviews=false,
    now=new Date(),
    runId
  }={}
){
  if(!["rental-staging","rental-live"]
       .includes(crm?.scope) ||
     inventory?.complete!==true ||
     !Array.isArray(inventory.appointments) ||
     inventory.appointments.length>1000){
    throw Error("Complete provider inventory required");
  }

  const reviewedAppointments=new Map();

  if(useLandlordReviews){

    const projection=projectProviderInventory(
      crm,inventory,{now,runId}
    );

    for(const appointment of projection.appointments){

      const row=await crm.store.get(
        REVIEW_COLLECTION,
        reviewId(
          crm.scope,appointment.bookingId
        )
      );

      const review=applicableReview(
        row?.value,appointment,crm.scope
      );

      if(review){
        reviewedAppointments.set(
          appointment.bookingId,review
        );
      }
    }
  }

  let landlordReviewsApplied=0;

  const issues=[];
  const seen=new Set();

  let inspected=0;
  let excluded=0;

  for(const entry of inventory.appointments){
    const {scheduledEvent:event,invitee}=entry;

    const ownership=
      verifyApprovedCalendlyOwnership({
        scheduledEvent:event
      });

    if(!ownership.verified ||
       ownership.propertyId!==entry.propertyId ||
       !INVITEE.test(invitee?.uri || "") ||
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

    // Exclude genuine production contacts from staging.
    if(crm.scope==="rental-staging" &&
       !/@example\.test$/i.test(
         invitee.email || ""
       )){
      excluded++;
      continue;
    }

    inspected++;

    const existing=await crm.store.get(
      "bookings",id
    );

    function issue(
      classification,
      engagementId=null
    ){
      issues.push({
        bookingId:id,
        engagementId,
        propertyId:entry.propertyId,
        classification,
        action:"staff-review"
      });
    }

    if(existing){
      const b=existing.value;

      if(b.provider!=="calendly" ||
         b.providerInviteeId!==invitee.uri ||
         b.propertyId!==entry.propertyId){
        issue(
          "provider-booking-identity-conflict",
          b.engagementId || null
        );
        continue;
      }

      if(invitee.status==="canceled" &&
         b.status==="scheduled"){
        issue(
          "missed-provider-cancellation",
          b.engagementId || null
        );
      }

      if(invitee.status==="active" &&
         b.status==="cancelled"){
        issue(
          "provider-cancellation-conflict",
          b.engagementId || null
        );
      }

      if(invitee.status==="active" &&
         (
           Date.parse(event.start_time)!==
             Date.parse(b.startsAt) ||
           Date.parse(event.end_time)!==
             Date.parse(b.endsAt)
         )){
        issue(
          "provider-appointment-time-mismatch",
          b.engagementId || null
        );
      }

      continue;
    }

    if(invitee.status==="canceled"){
      continue;
    }

    if(event.status!=="active" ||
       invitee.status!=="active"){
      issue("provider-status-conflict");
      continue;
    }

    const review=reviewedAppointments.get(id);

    // Only apply the decision after verifying
    // provider ownership, status and the absence
    // of an existing booking conflict.
    if(review?.purpose==="other-appointment"){
      landlordReviewsApplied++;
      continue;
    }

    if(review?.purpose==="property-tour"){
      landlordReviewsApplied++;
    }else if(!verifiedTourPurpose(invitee)){
      issue("undocumented-appointment-purpose");
      continue;
    }

    const email=typeof invitee.email==="string"
      ?invitee.email.trim().toLowerCase()
      :"";

    if(!email ||
       !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/
         .test(email)){
      issue("provider-contact-unavailable");
      continue;
    }

    const candidates=await loadCandidates({
      email,
      propertyId:entry.propertyId
    });

    if(candidates?.complete!==true ||
       !Array.isArray(candidates.contacts) ||
       !Array.isArray(candidates.engagements)){
      throw Error("Incomplete candidate inventory");
    }

    const contacts=candidates.contacts.filter(c=>
      !c.archivedAt &&
      (!c.scope || c.scope===crm.scope) &&
      c.email?.trim().toLowerCase()===email
    );

    if(contacts.length!==1){
      issue("missed-unmatched-appointment");
      continue;
    }

    if(crm.scope==="rental-staging" &&
       (
         !/^Fictional\s+/i.test(
           contacts[0].name || ""
         ) ||
         contacts[0].phone
       )){
      excluded++;
      continue;
    }

    const engagements=
      candidates.engagements.filter(e=>
        e.contactId===contacts[0].id &&
        e.domain==="rental" &&
        e.targetId===entry.propertyId &&
        !e.archivedAt &&
        (!e.scope || e.scope===crm.scope)
      );

    if(engagements.length!==1){
      issue("missed-unmatched-appointment");
      continue;
    }

    const e=engagements[0];

    if(e.stage!=="TOUR_OFFERED" ||
       e.activeTourBookingId){
      issue(
        "missed-appointment-stage-conflict",
        e.id
      );
      continue;
    }

    issue(
      "missed-matched-appointment",
      e.id
    );
  }

  return {
    complete:true,
    inspected,
    excluded,
    from:inventory.from || null,
    through:inventory.through || null,
    issues,
    landlordReviewsApplied,
    automaticImport:false,
    deliveryEnabled:false
  };
}

module.exports={
  assessMissedAppointments
};
