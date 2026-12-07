"use strict";

// These instructions are public-safe descriptions,
// not arbitrary landlord notes or CRM task content.
const GUIDANCE=Object.freeze({
  INQUIRY_NEW:
    "Ask about the rental property and available next steps.",
  UNDER_LANDLORD_REVIEW:
    "Your application is being reviewed by the rental team.",
  RENTREDI_ONBOARDING:
    "Review the onboarding instructions provided by the rental team.",
  LEASE_SIGNING_SCHEDULED:
    "Review the confirmed lease signing arrangements.",
  DISCLOSURES_READY_AND_DELIVERED:
    "Review the rental disclosures provided by the rental team.",
  MOVE_IN_FUNDS_VERIFIED:
    "Confirm remaining move-in arrangements with the rental team.",
  KEYS_RELEASED:
    "Review the property access and move-in instructions.",
  MOVE_IN_CHECKLIST_PENDING:
    "Complete the move-in checklist with the rental team.",

  CONTACT_CAPTURED:
    "Continue discussing your rental inquiry.",
  TOUR_OFFERED:
    "Review available tour scheduling options.",
  TOUR_SCHEDULED:
    "Review your confirmed tour information.",
  TOUR_COMPLETED:
    "Ask about the next steps in your rental inquiry.",
  TOUR_CANCELLED:
    "Ask about available scheduling options.",
  TOUR_NO_SHOW:
    "Contact the rental team about next steps.",
  NO_SHOW:
    "Contact the rental team about next steps.",
  APPLICATION_INVITED:
    "Review the application instructions provided by the rental team.",
  APPLICATION_RECEIVED:
    "Your application has been received for review.",
  MORE_INFO_REQUESTED:
    "Contact the rental team about additional information.",
  APPLICATION_UNDER_REVIEW:
    "Your application is being reviewed.",
  APPROVED:
    "Review the next steps confirmed by the rental team.",
  DENIED:
    "Contact the rental team if you have questions.",
  WITHDRAWN:
    "Contact the rental team to discuss future inquiries.",
  LEASE_PREPARATION:
    "Contact the rental team about lease preparation.",
  LEASE_SENT:
    "Review the lease instructions provided by the rental team.",
  LEASE_SIGNED:
    "Review the remaining requirements with the rental team.",
  MOVE_IN_COMPLETED:
    "Contact the rental team for assistance."
});

// Customer-facing descriptions must not replace
// canonical CRM lifecycle stages in business logic.
const STAGE_DESCRIPTIONS=Object.freeze({
  INQUIRY_NEW:"Rental inquiry started",
  CONTACT_CAPTURED:"Rental inquiry received",
  TOUR_OFFERED:"Tour scheduling options available",
  TOUR_SCHEDULED:"Tour recorded as scheduled",
  TOUR_COMPLETED:"Tour recorded as completed",
  TOUR_CANCELLED:"Tour cancelled",
  TOUR_NO_SHOW:"Tour needs follow-up",
  NO_SHOW:"Tour needs follow-up",
  APPLICATION_INVITED:"Application invitation recorded",
  APPLICATION_RECEIVED:"Application received",
  MORE_INFO_REQUESTED:"Additional information requested",
  APPLICATION_UNDER_REVIEW:"Application under review",
  UNDER_LANDLORD_REVIEW:"Application under review",
  APPROVED:"Application approved",
  DENIED:"Rental application declined",
  WITHDRAWN:"Rental inquiry withdrawn",
  RENTREDI_ONBOARDING:"Rental onboarding",
  LEASE_PREPARATION:"Lease preparation",
  LEASE_SENT:"Lease sent for review",
  LEASE_SIGNING_SCHEDULED:"Lease signing arrangements recorded",
  LEASE_SIGNED:"Lease signed",
  DISCLOSURES_READY_AND_DELIVERED:"Rental disclosures delivered",
  MOVE_IN_FUNDS_VERIFIED:"Move-in funds verified",
  KEYS_RELEASED:"Property access released",
  MOVE_IN_CHECKLIST_PENDING:"Move-in checklist pending",
  MOVE_IN_COMPLETED:"Move-in completed",
  REVIEW_REQUIRED:"Rental team confirmation required"
});

function describeProspectStage(stage){
  return Object.hasOwn(STAGE_DESCRIPTIONS,stage)
    ?STAGE_DESCRIPTIONS[stage]
    :STAGE_DESCRIPTIONS.REVIEW_REQUIRED;
}

function safeProspectContext(context){
  if(!context ||
     !["virginia","ziegler"].includes(
       context.propertyId
     )){
    throw Error("Prospect context unavailable");
  }

  const stage=Object.hasOwn(
    GUIDANCE,context.stage
  )?context.stage:"REVIEW_REQUIRED";

  return {
    propertyId:context.propertyId,
    stage,
    nextAction:GUIDANCE[stage] ||
      "Contact the rental team about your next steps.",
    prospectName:
      typeof context.prospectName==="string"
        ?context.prospectName.slice(0,120)
        :"",
    engagementId:context.engagementId
  };
}

module.exports={
  safeProspectContext,
  describeProspectStage
};
