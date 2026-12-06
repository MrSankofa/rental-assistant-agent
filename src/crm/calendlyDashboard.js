"use strict";

const {
  assessCalendlyReconciliation
}=require("./calendlyReconciliation");

const {
  listOpenExceptions
}=require("./calendlyExceptions");

const LABELS=Object.freeze({
  "missed-matched-appointment":"Calendly tour missing from CRM",
  "missed-unmatched-appointment":"Unmatched appointment found in Calendly",
  "missed-provider-cancellation":"Calendly cancellation missing from CRM",
  "provider-cancellation-conflict":"Provider cancellation status disagrees",
  "missed-appointment-stage-conflict":"Missing appointment requires pipeline review",
  "provider-booking-identity-conflict":"Provider booking identity conflict",
  "undocumented-appointment-purpose":"Appointment purpose requires confirmation",
  "provider-status-conflict":"Appointment status requires review",
  "provider-contact-unavailable":"Appointment contact unavailable",
  "upcoming-appointment":"Upcoming tour",
  "appointment-in-progress":"Tour in progress",
  "elapsed-awaiting-outcome":"Tour outcome required",
  "interrupted-booking-sync":"Booking synchronization interrupted",
  "incomplete-booking-sync":"Booking synchronization incomplete",
  "cancellation-stage-mismatch":"Cancellation requires synchronization",
  "incomplete-cancellation-sync":"Cancellation synchronization incomplete",
  "unmatched-booking":"Unmatched Calendly appointment",
  "unmatched-cancellation":"Unmatched cancellation",
  "provider-email-mismatch":"Appointment identity requires review",
  "provider-property-ownership-mismatch":"Appointment property requires review",
  "provider-unavailable":"Calendly verification temporarily unavailable",
  "provider-purpose-unverified":"Appointment purpose requires review",
  "provider-appointment-time-mismatch":"Appointment time requires review",
  "multiple-open-bookings":"Multiple open appointments",
  "competing-booking-ownership":"Conflicting appointment ownership",
  "missing-active-booking-reference":"Scheduled tour has no booking reference",
  "invalid-active-booking-reference":"Invalid active booking reference",
  "appointment-stage-mismatch":"Appointment and pipeline stage disagree",
  "historical-cancellation":"Cancelled tour",
  "historical-closed-booking":"Historical tour"
});

function label(classification){
  return LABELS[classification] ||
    "Calendly record requires review";
}

function dashboardEnabled(crm,env){
  const staging=
    crm?.scope==="rental-staging" &&
    crm.store?.databaseId==="rental-email-staging" &&
    env.K_SERVICE==="rental-assistant-staff-staging";

  const live=
    crm?.scope==="rental-live" &&
    crm.store?.databaseId==="rental-leads-prod" &&
    env.K_SERVICE==="rental-assistant-staff-live" &&
    env.CRM_REAL_STAFF_ENABLED==="true" &&
    env.PHASE27_CALENDLY_DASHBOARD_LIVE_ENABLED==="true";

  return Boolean(
    (staging || live) &&
    env.GOOGLE_CLOUD_PROJECT==="altruistic-platform" &&
    env.CRM_BACKEND==="firestore" &&
    env.CRM_SCOPE===crm.scope &&
    env.CRM_DATABASE===crm.store.databaseId &&
    env.CRM_STAFF_ENABLED==="true" &&
    env.PHASE26_ANGULAR_STAFF_ENABLED==="true" &&
    env.PHASE27_CALENDLY_DASHBOARD_ENABLED==="true" &&
    env.CRM_DELIVERY_MODE==="disabled" &&
    env.CRM_PRODUCTION_EMAIL_ENABLED==="false" &&
    env.CRM_PUBLIC_INTAKE_ENABLED!=="true" &&
    env.CRM_REAL_INTAKE_ENABLED!=="true" &&
    !env.FIRESTORE_EMULATOR_HOST
  );
}

function unavailable(){
  return {
    coverage:"unavailable",
    counts:null,
    attentionEngagementIds:[],
    appointments:[],
    issues:[],
    historicalExceptions:[],
    deliveryEnabled:false
  };
}

async function buildCalendlyDashboard(
  crm,{
    env={},
    now=new Date(),
    limit=1000
  }={}
){
  if(!dashboardEnabled(crm,env)){
    return null;
  }

  if(!Number.isInteger(limit) ||
     limit<1 || limit>1000 ||
     !(now instanceof Date) ||
     !Number.isFinite(now.getTime())){
    return unavailable();
  }

  try{
    async function read(collection){
      const records=await crm.store.list(
        collection,limit+1
      );

      if(records.length>limit){
        throw Error("Incomplete dashboard inventory");
      }

      return records;
    }

    const [
      bookings,engagements,contacts,exceptions
    ]=await Promise.all([
      read("bookings"),
      read("engagements"),
      read("contacts"),
      listOpenExceptions(crm,{limit})
    ]);

    const assessment=assessCalendlyReconciliation({
      bookings,
      engagements,
      contacts,
      scope:crm.scope,
      now,
      complete:true
    });

    const bookingMap=new Map(
      bookings.map(b=>[b.id,b])
    );

    const engagementMap=new Map(
      engagements.map(e=>[e.id,e])
    );

    function key(issue){
      return JSON.stringify([
        issue.bookingId || null,
        issue.engagementId || null
      ]);
    }

    function project(issue){
      const b=bookingMap.get(issue.bookingId);
      const e=engagementMap.get(issue.engagementId);

      return {
        bookingId:issue.bookingId || null,
        engagementId:issue.engagementId || null,
        propertyId:
          issue.propertyId || e?.targetId || null,
        classification:issue.classification,
        action:issue.action,
        label:label(issue.classification),
        startsAt:b?.startsAt || null,
        endsAt:b?.endsAt || null
      };
    }

    const issues=[
      ...assessment.records.filter(
        r=>r.action!=="none"
      ),
      ...assessment.engagementIssues
    ].map(project);

    const currentKeys=new Set(
      issues.map(key)
    );

    const historicalExceptions=exceptions
      .filter(e=>!currentKeys.has(key(e)))
      .map(e=>({
        ...project(e),
        exceptionId:e.id,
        occurrences:e.occurrences,
        lastDetectedAt:e.lastDetectedAt,
        requiresResolutionReview:true
      }));

    // Merge durable details into currently observed issues.
    // Do not count the same booking twice in the attention KPI.
    for(const issue of issues){
      const stored=exceptions.filter(
        e=>key(e)===key(issue)
      );

      issue.persistedExceptionCount=stored.length;

      issue.persistedExceptions=stored.map(e=>({
        exceptionId:e.id,
        classification:e.classification,
        label:label(e.classification),
        action:e.action,
        occurrences:e.occurrences,
        lastDetectedAt:e.lastDetectedAt
      }));

      if(stored.length){
        issue.lastDetectedAt=stored
          .map(e=>e.lastDetectedAt)
          .sort().at(-1);
      }
    }

    const appointments=assessment.records
      .filter(r=>[
        "upcoming-appointment",
        "appointment-in-progress",
        "elapsed-awaiting-outcome"
      ].includes(r.classification))
      .map(project);

    const attentionEngagementIds=[
      ...new Set(
        [...issues,...historicalExceptions]
          .map(i=>i.engagementId)
          .filter(Boolean)
      )
    ];

    return {
      coverage:"complete",
      assessedAt:now.toISOString(),
      counts:{
        upcoming:
          assessment.counts["upcoming-appointment"] || 0,
        inProgress:
          assessment.counts["appointment-in-progress"] || 0,
        outcomesRequired:
          assessment.outcomesRequired,
        recoveryCandidates:
          assessment.recoveryCandidates,
        staffReviewRequired:
          assessment.staffReviewRequired,
        unresolvedHistorical:
          historicalExceptions.length
      },
      attentionEngagementIds,
      appointments,
      issues,
      historicalExceptions,
      deliveryEnabled:false
    };

  }catch(_){
    return unavailable();
  }
}

module.exports={
  dashboardEnabled,
  buildCalendlyDashboard
};
