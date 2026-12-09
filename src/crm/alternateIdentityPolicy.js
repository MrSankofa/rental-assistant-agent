"use strict";

const {
  normalizeIdentity,
  identityId
}=require("./contactIdentityRegistry");

const fail=message=>
  Object.assign(Error(message),{status:400});

const PURPOSES=new Set([
  "personal",
  "listing-relay",
  "historical",
  "alternate"
]);

function normalizeAlternateIdentity(input){
  if(!input ||
     !["email","phone"].includes(input.type)){
    throw fail("Email or phone identity required");
  }

  const identity=normalizeIdentity(input);

  if(identity.type==="email"){
    if(/[<>\u0000-\u001f\u007f]/.test(
      identity.value
    )){
      throw fail("Invalid email identity");
    }

    return identity;
  }

  let value=identity.value;

  // Rental Assistant currently serves US properties.
  // An explicit international country code is retained.
  if(/^[0-9]{10}$/.test(value)){
    value="+1"+value;
  }else if(/^1[0-9]{10}$/.test(value)){
    value="+"+value;
  }

  if(!/^\+[1-9][0-9]{9,14}$/.test(value)){
    throw fail(
      "Use a US phone number or explicit international country code"
    );
  }

  return {type:"phone",value};
}

function identityFingerprint(scope,input){
  return identityId(
    scope,normalizeAlternateIdentity(input)
  );
}

function validateIdentityPurpose(purpose){
  if(!PURPOSES.has(purpose)){
    throw fail("Valid identity purpose required");
  }

  return purpose;
}

function identityPermissions(identity){
  const eligible=Boolean(
    identity &&
    PURPOSES.has(identity.purpose) &&
    !identity.retiredAt &&
    !identity.revokedAt
  );

  // Alternate identities are reconciliation-only.
  // Authentication and communication remain controlled
  // by their existing independent security services.
  return {
    matching:eligible,
    authentication:false,
    communication:false
  };
}

function validateIdentityOperation(input){
  if(!input ||
     typeof input!=="object" ||
     Array.isArray(input) ||
     !["add","make-primary","retire"]
       .includes(input.action) ||
     input.confirmed!==true ||
     typeof input.expectedVersion!=="string" ||
     !input.expectedVersion ||
     typeof input.reason!=="string" ||
     input.reason.trim().length<3 ||
     input.reason.length>300){
    throw fail(
      "Confirmed versioned identity operation required"
    );
  }

  const common=[
    "action",
    "expectedVersion",
    "reason",
    "confirmed"
  ];

  const allowed=new Set([
    ...common,
    ...(input.action==="add"
      ?["type","value","purpose"]
      :["identityId"])
  ]);

  if(Object.keys(input).some(key=>!allowed.has(key))){
    throw fail("Unexpected identity operation field");
  }

  const result={
    action:input.action,
    expectedVersion:input.expectedVersion,
    reason:input.reason.trim(),
    confirmed:true
  };

  if(input.action==="add"){
    return {
      ...result,
      identity:normalizeAlternateIdentity({
        type:input.type,
        value:input.value
      }),
      purpose:validateIdentityPurpose(input.purpose)
    };
  }

  if(!/^ci_[a-f0-9]{40}$/.test(
    input.identityId || ""
  )){
    throw fail("Valid identity reference required");
  }

  return {
    ...result,
    identityId:input.identityId
  };
}

module.exports={
  normalizeAlternateIdentity,
  identityFingerprint,
  validateIdentityPurpose,
  identityPermissions,
  validateIdentityOperation
};
