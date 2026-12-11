"use strict";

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

    env.CRM_DELIVERY_MODE!=="disabled" ||

    env.CRM_PRODUCTION_EMAIL_ENABLED!=="false"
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
