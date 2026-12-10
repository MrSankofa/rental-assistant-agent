"use strict";

const {
  MemoryStore,
  FirestoreStore
}=require("./storage");

const {
  managedIntegrationCorrectionAvailable,
  isolatedCorrectionAvailable
}=require("./identityCorrectionExecution");

function fixture({
  projectId="altruistic-platform",
  databaseId="rental-integration-test",
  scope="rental-staging",
  emulatorHost=""
}={}){

  return {
    scope,
    store:new FirestoreStore({
      projectId,
      databaseId,
      scope,
      emulatorHost,
      fetchFn:async()=>{
        throw Error("Network prohibited");
      }
    })
  };
}

test("dedicated managed integration database is eligible",()=>{

  const crm=fixture();

  expect(
    managedIntegrationCorrectionAvailable(crm)
  ).toBe(true);

  expect(
    isolatedCorrectionAvailable(crm)
  ).toBe(true);
});

test.each([
  "(default)",
  "rental-email-staging",
  "rental-leads-prod"
])("application database remains blocked: %s",databaseId=>{

  const crm=fixture({databaseId});

  expect(
    isolatedCorrectionAvailable(crm)
  ).toBe(false);
});

test("different project is not authorized",()=>{

  expect(isolatedCorrectionAvailable(
    fixture({
      projectId:"another-project"
    })
  )).toBe(false);
});

test("live scope remains protected",()=>{

  expect(isolatedCorrectionAvailable(
    fixture({
      scope:"rental-live"
    })
  )).toBe(false);
});

test("emulator execution is not implicitly authorized",()=>{

  expect(isolatedCorrectionAvailable(
    fixture({
      emulatorHost:"127.0.0.1:8789"
    })
  )).toBe(false);
});

test("database name alone cannot authorize execution",()=>{

  expect(isolatedCorrectionAvailable({
    scope:"rental-staging",
    store:{
      databaseId:"rental-integration-test"
    }
  })).toBe(false);
});

test("existing isolated memory tests remain supported",()=>{

  expect(isolatedCorrectionAvailable({
    scope:"rental-staging",
    store:new MemoryStore()
  })).toBe(true);
});

test("live memory workspace remains blocked",()=>{

  expect(isolatedCorrectionAvailable({
    scope:"rental-live",
    store:new MemoryStore()
  })).toBe(false);
});
