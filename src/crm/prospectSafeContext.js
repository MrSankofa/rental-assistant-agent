"use strict";

// These instructions are public-safe descriptions,
// not arbitrary landlord notes or CRM task content.
const GUIDANCE=Object.freeze({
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
  safeProspectContext
};
