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

module.exports={
  managedIntegrationCorrectionAvailable,
  isolatedCorrectionAvailable
};
