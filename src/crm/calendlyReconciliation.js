"use strict";

const {
  bookingId
}=require("./calendlyBookings");

const {
  isApprovedProperty
}=require("./calendlyEventRegistry");

const EARLY_TOUR_STAGES=new Set([
  "CONTACT_CAPTURED",
  "TOUR_OFFERED",
  "TOUR_SCHEDULED",
  "TOUR_CANCELLED",
  "NO_SHOW"
]);

const CLOSED_STAGES=new Set([
  "DENIED",
  "WITHDRAWN",
  "MOVE_IN_COMPLETED"
]);

const INVITEE_URI=
  /^https:\/\/api\.calendly\.com\/scheduled_events\/[a-zA-Z0-9-]+\/invitees\/[a-zA-Z0-9-]+$/;

function assessCalendlyReconciliation({
  bookings=[],
  engagements=[],
  contacts=[],
  scope,
  now=new Date(),
  complete=true
}={}){
  if(!["rental-staging","rental-live"].includes(scope)){
    throw Error("Invalid reconciliation scope");
  }

  if(complete!==true){
    throw Error("Incomplete reconciliation inventory");
  }

  if(!Number.isFinite(now.getTime())){
    throw Error("Invalid reconciliation time");
  }

  if(![bookings,engagements,contacts].every(Array.isArray)){
    throw Error("Invalid reconciliation inventory");
  }

  for(const collection of [
    bookings,engagements,contacts
  ]){
    const seen=new Set();

    for(const record of collection){
      if(!record ||
         typeof record.id!=="string" ||
         !/^[A-Za-z0-9_-]{8,120}$/.test(record.id) ||
         seen.has(record.id)){
        throw Error("Invalid or duplicate inventory record");
      }

      seen.add(record.id);
    }
  }

  const byEngagement=new Map(
    engagements.map(e=>[e.id,e])
  );

  const byContact=new Map(
    contacts.map(c=>[c.id,c])
  );

  const byBooking=new Map(
    bookings.map(b=>[b.id,b])
  );

  const openByEngagement=new Map();

  for(const b of bookings){
    if(b.engagementId &&
       ["scheduled","pending-review"].includes(b.status)){
      const list=openByEngagement.get(
        b.engagementId
      ) || [];

      list.push(b);
      openByEngagement.set(b.engagementId,list);
    }
  }

  const records=[];

  function add(b,classification,action="none"){
    records.push({
      bookingId:b.id,
      engagementId:b.engagementId || null,
      propertyId:b.propertyId || null,
      classification,
      action
    });
  }

  for(const b of bookings){

    if(b.provider!=="calendly"){
      continue;
    }

    if(!INVITEE_URI.test(b.providerInviteeId || "") ||
       bookingId(b.providerInviteeId)!==b.id){
      add(b,"invalid-provider-identity","staff-review");
      continue;
    }

    if(b.status==="cancelled" &&
       !b.engagementId &&
       b.cancellationReceivedBeforeBooking===true){
      add(b,"unmatched-cancellation","staff-review");
      continue;
    }

    if(!isApprovedProperty(b.propertyId)){
      add(b,"invalid-property","staff-review");
      continue;
    }

    if(!b.engagementId){
      add(b,"unmatched-booking","staff-review");
      continue;
    }

    const e=byEngagement.get(b.engagementId);

    if(!e ||
       e.domain!=="rental" ||
       e.targetId!==b.propertyId ||
       (e.scope && e.scope!==scope)){
      add(b,"engagement-ownership-mismatch","staff-review");
      continue;
    }

    if(e.archivedAt || e.supersededBy){
      add(b,"inactive-engagement","staff-review");
      continue;
    }

    const contact=byContact.get(e.contactId);

    if(!contact ||
       contact.archivedAt ||
       (contact.scope && contact.scope!==scope) ||
       typeof contact.email!=="string" ||
       !contact.email.trim()){
      add(b,"contact-identity-unavailable","staff-review");
      continue;
    }

    if(b.status==="pending-review" ||
       b.crmSyncStatus==="requires-review"){
      add(b,"existing-review-required","staff-review");
      continue;
    }

    if(b.status==="cancelled"){

      if(e.activeTourBookingId &&
         e.activeTourBookingId!==b.id){
        add(b,"historical-cancellation");
        continue;
      }

      if(e.stage==="TOUR_SCHEDULED"){
        const open=openByEngagement.get(e.id) || [];

        if(e.activeTourBookingId!==b.id ||
           open.length>0){
          add(b,"ambiguous-cancellation","staff-review");
          continue;
        }

        add(
          b,
          "cancellation-stage-mismatch",
          "verify-provider-before-recovery"
        );
        continue;
      }

      if(b.crmSyncStatus!=="completed"){
        add(
          b,
          "incomplete-cancellation-sync",
          "verify-provider-before-recovery"
        );
        continue;
      }

      add(b,"historical-cancellation");
      continue;
    }

    if(["completed","no-show"].includes(b.status)){
      if(e.activeTourBookingId===b.id ||
         (e.stage==="TOUR_SCHEDULED" &&
          !e.activeTourBookingId)){
        add(b,"closed-booking-stage-mismatch","staff-review");
        continue;
      }

      add(b,"historical-closed-booking");
      continue;
    }

    if(b.status!=="scheduled"){
      add(b,"unknown-booking-status","staff-review");
      continue;
    }

    if(!["pending","completed"].includes(b.crmSyncStatus)){
      add(b,"unknown-sync-status","staff-review");
      continue;
    }

    const starts=Date.parse(b.startsAt);
    const ends=Date.parse(b.endsAt);

    if(!Number.isFinite(starts) ||
       !Number.isFinite(ends) ||
       ends<=starts){
      add(b,"invalid-appointment-time","staff-review");
      continue;
    }

    if(CLOSED_STAGES.has(e.stage)){
      add(b,"appointment-on-closed-prospect","staff-review");
      continue;
    }

    if(e.activeTourBookingId &&
       e.activeTourBookingId!==b.id){
      add(b,"competing-booking-ownership","staff-review");
      continue;
    }

    if((openByEngagement.get(e.id) || []).length>1){
      add(b,"multiple-open-bookings","staff-review");
      continue;
    }

    if(!EARLY_TOUR_STAGES.has(e.stage)){
      add(b,"appointment-stage-mismatch","staff-review");
      continue;
    }

    if(e.stage==="TOUR_OFFERED" &&
       !e.activeTourBookingId &&
       b.crmSyncStatus==="pending"){
      add(
        b,
        "interrupted-booking-sync",
        "verify-provider-before-recovery"
      );
      continue;
    }

    if(e.stage!=="TOUR_SCHEDULED" ||
       e.activeTourBookingId!==b.id){
      add(b,"appointment-stage-mismatch","staff-review");
      continue;
    }

    if(b.crmSyncStatus!=="completed"){
      add(
        b,
        "incomplete-booking-sync",
        "verify-provider-before-recovery"
      );
      continue;
    }

    if(ends<=now.getTime()){
      add(
        b,
        "elapsed-awaiting-outcome",
        "staff-outcome-required"
      );
      continue;
    }

    if(starts<=now.getTime()){
      add(b,"appointment-in-progress");
      continue;
    }

    add(b,"upcoming-appointment");
  }

  const engagementIssues=[];

  for(const e of engagements){
    if(e.domain!=="rental" ||
       e.archivedAt ||
       (e.scope && e.scope!==scope)){
      continue;
    }

    if(e.activeTourBookingId){
      const b=byBooking.get(e.activeTourBookingId);

      if(!b ||
         b.engagementId!==e.id ||
         b.propertyId!==e.targetId ||
         !["scheduled","pending-review"].includes(b.status)){
        engagementIssues.push({
          engagementId:e.id,
          classification:"invalid-active-booking-reference",
          action:"staff-review"
        });
      }
    }else if(e.stage==="TOUR_SCHEDULED"){
      engagementIssues.push({
        engagementId:e.id,
        classification:"missing-active-booking-reference",
        action:"staff-review"
      });
    }
  }

  const counts={};

  for(const r of records){
    counts[r.classification]=
      (counts[r.classification] || 0)+1;
  }

  return {
    scope,
    inspected:records.length,
    manualBookingsExcluded:
      bookings.filter(b=>b.provider!=="calendly").length,
    counts,
    records,
    engagementIssues,
    recoveryCandidates:records.filter(
      r=>r.action==="verify-provider-before-recovery"
    ).length,
    staffReviewRequired:
      records.filter(
        r=>r.action==="staff-review"
      ).length+engagementIssues.length,
    outcomesRequired:records.filter(
      r=>r.action==="staff-outcome-required"
    ).length,
    automaticRemediation:false,
    deliveryEnabled:false
  };
}

module.exports={
  assessCalendlyReconciliation
};
