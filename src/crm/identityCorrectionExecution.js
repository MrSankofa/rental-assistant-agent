"use strict";

const {
  MemoryStore,
  FirestoreStore
}=require("./storage");

const {
  evaluateCorrectionAuthorization
}=require("./identityCorrectionAuthorization");

const APPLICATION_TARGETS=Object.freeze({
  "rental-staging":{
    databaseId:"rental-email-staging",
    service:"rental-assistant-staff-staging"
  },
  "rental-live":{
    databaseId:"rental-leads-prod",
    service:"rental-assistant-staff-live"
  }
});

function applicationCorrectionAvailable(
  crm,{actor,env=process.env}={}
){

  if(!crm ||
     !env ||
     !Object.hasOwn(APPLICATION_TARGETS,crm.scope)){
    return false;
  }

  const target=APPLICATION_TARGETS[crm.scope];
  const store=crm.store;

  if(!(store instanceof FirestoreStore) ||
     env.K_SERVICE!==target.service ||
     env.GOOGLE_CLOUD_PROJECT!=="altruistic-platform" ||
     env.CRM_SCOPE!==crm.scope ||
     env.CRM_DATABASE!==target.databaseId ||
     env.CRM_BACKEND!=="firestore" ||
     env.CRM_DELIVERY_MODE!=="disabled" ||
     env.CRM_PRODUCTION_EMAIL_ENABLED!=="false" ||
     env.FIRESTORE_EMULATOR_HOST ||
     store.emulator!==false ||
     store.databaseId!==target.databaseId ||
     store.base!==
       "https://firestore.googleapis.com/v1/projects/"+
       "altruistic-platform/databases/"+
       target.databaseId+
       "/documents/scopes/"+crm.scope){
    return false;
  }

  const authorization=evaluateCorrectionAuthorization({
    projectId:env.GOOGLE_CLOUD_PROJECT,
    scope:crm.scope,
    databaseId:store.databaseId,
    managedFirestore:true,
    dependencyCoordination:
      store.dependencyCoordination===true,
    authenticationGenerationCoordination:
      store.authenticationGenerationCoordination===true,
    correctionEnabled:
      env.PHASE26_ANGULAR_STAFF_ENABLED==="true" &&
      env.PHASE29_CONTACT_IDENTITIES_ENABLED==="true" &&
      env.PHASE29_IDENTITY_CORRECTION_ENABLED==="true",
    liveCorrectionEnabled:
      env.PHASE29_LIVE_IDENTITY_CORRECTION_ENABLED==="true",
    storageAcceptanceVerified:
      env.PHASE29_CORRECTION_STORAGE_ACCEPTED==="true",
    writerCoverageVerified:
      env.PHASE29_CORRECTION_WRITERS_VERIFIED==="true",
    dependencyCoverageVerified:
      env.PHASE29_CORRECTION_DEPENDENCIES_VERIFIED==="true",
    providerCoverageVerified:
      env.PHASE29_CORRECTION_PROVIDERS_VERIFIED==="true",
    deliveryCoverageVerified:
      env.PHASE29_CORRECTION_DELIVERY_VERIFIED==="true",
    actorVerified:
      typeof actor==="string" &&
      /^staff:accounts\.google\.com:[0-9]{6,30}$/
        .test(actor)
  });

  return authorization.allowed;
}

function managedIntegrationCorrectionAvailable(crm){

  return Boolean(
    crm?.scope==="rental-staging" &&
    crm.store instanceof FirestoreStore &&
    crm.store.emulator===false &&
    crm.store.databaseId==="rental-integration-test" &&
    crm.store.base===
      "https://firestore.googleapis.com/v1/projects/altruistic-platform/databases/rental-integration-test/documents/scopes/rental-staging"
  );
}

function isolatedCorrectionAvailable(crm){

  return Boolean(
    crm?.scope==="rental-staging" &&
    (
      crm.store instanceof MemoryStore ||
      managedIntegrationCorrectionAvailable(crm)
    )
  );
}

function serviceCorrectionAvailable(crm,options={}){

  if(applicationCorrectionAvailable(crm,options)){
    return true;
  }

  if(!isolatedCorrectionAvailable(crm)){
    return false;
  }

  if(crm.store instanceof MemoryStore){
    return true;
  }

  return (
    managedIntegrationCorrectionAvailable(crm) &&
    crm.store.dependencyCoordination===true &&
    crm.store.authenticationGenerationCoordination===true
  );
}

module.exports={
  applicationCorrectionAvailable,
  serviceCorrectionAvailable,
  managedIntegrationCorrectionAvailable,
  isolatedCorrectionAvailable
};
