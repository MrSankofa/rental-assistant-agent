"use strict";

const {
  MemoryStore,
  FirestoreStore
}=require("./storage");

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

function serviceCorrectionAvailable(crm){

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
  serviceCorrectionAvailable,
  managedIntegrationCorrectionAvailable,
  isolatedCorrectionAvailable
};
