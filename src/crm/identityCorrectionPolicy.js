"use strict";

const fail=message=>
  Object.assign(Error(message),{status:400});

const ACTIONS=new Set([
  "correct",
  "delete-incorrect"
]);

const EVIDENCE_FIELDS=[
  "coverageComplete",
  "ownershipConflict",
  "activeAuthentication",
  "unresolvedDelivery",
  "activeAppointmentDependency",
  "historicalUsage"
];

function validateCorrectionOperation(input){
  if(!input ||
     typeof input!=="object" ||
     Array.isArray(input) ||
     !ACTIONS.has(input.action) ||
     input.confirmed!==true ||
     typeof input.expectedVersion!=="string" ||
     !input.expectedVersion ||
     !/^ci_[a-f0-9]{40}$/.test(
       input.identityId || ""
     ) ||
     typeof input.reason!=="string" ||
     input.reason.trim().length<3 ||
     input.reason.length>300){
    throw fail(
      "Confirmed versioned identity correction required"
    );
  }

  const allowed=new Set([
    "action",
    "identityId",
    "reason",
    "confirmed",
    "expectedVersion",
    ...(input.action==="correct"
      ?["value"]
      :[])
  ]);

  if(Object.keys(input).some(
    key=>!allowed.has(key)
  )){
    throw fail(
      "Unexpected identity correction field"
    );
  }

  const result={
    action:input.action,
    identityId:input.identityId,
    reason:input.reason.trim(),
    confirmed:true,
    expectedVersion:input.expectedVersion
  };

  if(input.action==="correct"){
    if(typeof input.value!=="string" ||
       !input.value.trim() ||
       input.value.length>254){
      throw fail(
        "Valid replacement identity required"
      );
    }

    result.value=input.value.trim();
  }

  return result;
}

function assessIdentityCorrection({
  identity,
  action,
  evidence
}={}){
  const blockers=[];

  function block(
    code,
    message,
    resolutionAction
  ){
    blockers.push({
      code,
      message,
      resolutionAction
    });
  }

  const validIdentity=Boolean(
    identity &&
    /^ci_[a-f0-9]{40}$/.test(
      identity.id || ""
    ) &&
    ["email","phone"].includes(identity.type) &&
    typeof identity.primary==="boolean"
  );

  if(!validIdentity){
    block(
      "IDENTITY_UNAVAILABLE",
      "The selected identity is unavailable.",
      "refresh-identity-records"
    );
  }

  if(!ACTIONS.has(action)){
    block(
      "INVALID_IDENTITY_OPERATION",
      "The identity operation is unsupported.",
      "refresh-identity-records"
    );
  }

  if(identity?.primary &&
     action==="delete-incorrect"){
    block(
      "PRIMARY_REPLACEMENT_REQUIRED",
      "Correct or replace the primary identity first.",
      "correct-primary"
    );
  }

  if(!evidence ||
     evidence.coverageComplete!==true ||
     EVIDENCE_FIELDS.some(
       key=>typeof evidence[key]!=="boolean"
     )){
    block(
      "DEPENDENCY_COVERAGE_INCOMPLETE",
      "Identity dependencies have not been fully verified.",
      "refresh-dependency-review"
    );
  }

  if(evidence?.ownershipConflict===true){
    block(
      "IDENTITY_OWNERSHIP_CONFLICT",
      "Another identity owner requires reconciliation.",
      "review-identity-ownership"
    );
  }

  if(evidence?.activeAuthentication===true){
    block(
      "ACTIVE_AUTHENTICATION_DEPENDENCY",
      "Authentication activity requires security review.",
      "review-authentication"
    );
  }

  if(evidence?.unresolvedDelivery===true){
    block(
      "DELIVERY_DEPENDENCY",
      "Outstanding delivery must be reconciled.",
      "review-delivery"
    );
  }

  if(evidence?.activeAppointmentDependency===true){
    block(
      "APPOINTMENT_DEPENDENCY",
      "An appointment depends on this identity.",
      "review-appointment"
    );
  }

  if(evidence?.historicalUsage===true){
    block(
      "HISTORICAL_USAGE_REVIEW",
      "Previous identity usage requires review.",
      "review-identity-history"
    );
  }

  if(
    ["historical","listing-relay"]
      .includes(identity?.purpose)
  ){
    block(
      "HISTORICAL_IDENTITY_REVIEW",
      "Previously valid identity history must be protected.",
      "review-identity-history"
    );
  }

  const allowed=blockers.length===0;

  return {
    allowed,
    releaseOwnership:allowed,
    rotateIdentityEpoch:Boolean(
      allowed && identity?.primary
    ),
    resetConsent:Boolean(
      allowed && identity?.primary
    ),
    blockers
  };
}

module.exports={
  validateCorrectionOperation,
  assessIdentityCorrection
};
