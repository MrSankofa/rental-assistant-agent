"use strict";

// Narrow configuration contract for the existing
// authorized routine-email job. Regression tests
// verify compatibility with productionDeliveryGate.RELEASE.

function authorizedRoutineDelivery(env){

  return (
    env.GOOGLE_CLOUD_PROJECT==="altruistic-platform" &&
    env.CLOUD_RUN_JOB==="rental-followups-live" &&
    env.CRM_BACKEND==="firestore" &&
    env.CRM_DATABASE==="rental-leads-prod" &&
    env.CRM_SCOPE==="rental-live" &&
    env.CRM_DELIVERY_MODE==="enabled" &&
    env.CRM_PRODUCTION_EMAIL_ENABLED==="true" &&
    env.CRM_PRODUCTION_EMAIL_APPROVAL===
      "AUTHORIZE_ROUTINE_EMAIL_ONLY" &&
    !env.FIRESTORE_EMULATOR_HOST &&
    env.CRM_STAGING_TEST_MODE!=="true" &&
    env.CRM_PUBLIC_INTAKE_ENABLED!=="true" &&
    env.CRM_REAL_INTAKE_ENABLED!=="true"
  );
}

function deliveryCompatible(env){

  return (
    (
      env.CRM_DELIVERY_MODE==="disabled" &&
      env.CRM_PRODUCTION_EMAIL_ENABLED==="false"
    ) ||
    authorizedRoutineDelivery(env)
  );
}

const DATABASES=Object.freeze({
  "rental-staging":
    "rental-email-staging",

  "rental-live":
    "rental-leads-prod"
});

function flag(env,name){

  const value=env[name];

  if(value===undefined ||
     value==="false"){

    return false;
  }

  if(value==="true"){

    return true;
  }

  throw Error(
    "Invalid coordination configuration"
  );
}

function operationalCoordinationOptions(
  env={}
){

  const dependencyCoordination=flag(
    env,
    "PHASE29_DEPENDENCY_COORDINATION_ENABLED"
  );

  const authenticationGenerationCoordination=flag(
    env,
    "PHASE29_AUTH_GENERATION_ENABLED"
  );

  if(
    dependencyCoordination!==
      authenticationGenerationCoordination
  ){

    throw Error(
      "Coordination capabilities must be enabled together"
    );
  }

  if(!dependencyCoordination){

    return {
      dependencyCoordination:false,
      authenticationGenerationCoordination:false
    };
  }

  if(
    env.GOOGLE_CLOUD_PROJECT!==
      "altruistic-platform" ||

    env.CRM_BACKEND!=="firestore" ||

    !Object.hasOwn(
      DATABASES,
      env.CRM_SCOPE
    ) ||

    env.CRM_DATABASE!==
      DATABASES[env.CRM_SCOPE] ||

    env.FIRESTORE_EMULATOR_HOST ||

    !deliveryCompatible(env)
  ){

    throw Error(
      "Operational coordination target unavailable"
    );
  }

  return {
    dependencyCoordination:true,
    authenticationGenerationCoordination:true
  };
}

module.exports={
  operationalCoordinationOptions
};
