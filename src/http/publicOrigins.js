"use strict";

const ORIGINAL_ORIGIN=
  "https://rental-assistant-live-candidate-mucnnafpaa-ul.a.run.app";

const FIREBASE_ORIGINS=Object.freeze([
  "https://rentals.altruisticdevelopment.com",
  "https://altruistic-rentals.web.app"
]);

function brandedEnabled(env){
  return env.PHASE26_BRANDED_DOMAIN_ENABLED==="true" &&
    env.K_SERVICE==="rental-assistant-live-candidate" &&
    env.GOOGLE_CLOUD_PROJECT==="altruistic-platform" &&
    env.CRM_BACKEND==="firestore" &&
    env.CRM_DATABASE==="rental-leads-prod" &&
    env.CRM_SCOPE==="rental-live" &&
    env.PUBLIC_ORIGIN===ORIGINAL_ORIGIN &&
    env.CRM_STAFF_ENABLED!=="true" &&
    env.CRM_REAL_STAFF_ENABLED!=="true" &&
    env.CRM_STAGING_TEST_MODE!=="true" &&
    !env.FIRESTORE_EMULATOR_HOST;
}

function publicOrigins(env){
  const primary=env.PUBLIC_ORIGIN;

  if(typeof primary!=="string" ||
     !/^https:\/\/[a-z0-9.-]+$/.test(primary)){
    return [];
  }

  return brandedEnabled(env)
    ?[primary,...FIREBASE_ORIGINS]
    :[primary];
}

function allowedPublicOrigin(origin,env){
  return typeof origin==="string" &&
    publicOrigins(env).includes(origin);
}

function firebaseOrigin(origin,env){
  return brandedEnabled(env) &&
    FIREBASE_ORIGINS.includes(origin);
}

module.exports={
  ORIGINAL_ORIGIN,
  FIREBASE_ORIGINS,
  brandedEnabled,
  publicOrigins,
  allowedPublicOrigin,
  firebaseOrigin
};
