"use strict";

const {
  FirestoreStore,
  MemoryStore
}=require("./storage");

const {
  applicationCorrectionAvailable,
  serviceCorrectionAvailable
}=require("./identityCorrectionExecution");

const actor="staff:accounts.google.com:123456789";

function fixture({
  scope="rental-staging",
  databaseId="rental-email-staging",
  projectId="altruistic-platform",
  coordinated=true,
  emulatorHost=""
}={}){

  return {
    scope,
    store:new FirestoreStore({
      projectId,
      databaseId,
      scope,
      emulatorHost,
      dependencyCoordination:coordinated,
      authenticationGenerationCoordination:coordinated,
      fetchFn:async()=>{
        throw Error("Network prohibited");
      }
    })
  };
}

function configuration(overrides={}){

  return {
    K_SERVICE:"rental-assistant-staff-staging",
    GOOGLE_CLOUD_PROJECT:"altruistic-platform",
    CRM_SCOPE:"rental-staging",
    CRM_DATABASE:"rental-email-staging",
    CRM_BACKEND:"firestore",
    CRM_DELIVERY_MODE:"disabled",
    CRM_PRODUCTION_EMAIL_ENABLED:"false",
    PHASE26_ANGULAR_STAFF_ENABLED:"true",
    PHASE29_CONTACT_IDENTITIES_ENABLED:"true",
    PHASE29_IDENTITY_CORRECTION_ENABLED:"true",
    PHASE29_CORRECTION_STORAGE_ACCEPTED:"true",
    PHASE29_CORRECTION_WRITERS_VERIFIED:"true",
    PHASE29_CORRECTION_DEPENDENCIES_VERIFIED:"true",
    PHASE29_CORRECTION_PROVIDERS_VERIFIED:"true",
    PHASE29_CORRECTION_DELIVERY_VERIFIED:"true",
    ...overrides
  };
}

function available(
  crm=fixture(),
  env=configuration(),
  staff=actor
){
  return applicationCorrectionAvailable(
    crm,{actor:staff,env}
  );
}

test("accepts authorized coordinated staging application",
  ()=>{
    expect(available()).toBe(true);
  }
);

test("application authorization connects to service execution",
  ()=>{
    expect(serviceCorrectionAvailable(
      fixture(),{
        actor,
        env:configuration()
      }
    )).toBe(true);
  }
);

test.each([
  "PHASE26_ANGULAR_STAFF_ENABLED",
  "PHASE29_CONTACT_IDENTITIES_ENABLED",
  "PHASE29_IDENTITY_CORRECTION_ENABLED",
  "PHASE29_CORRECTION_STORAGE_ACCEPTED",
  "PHASE29_CORRECTION_WRITERS_VERIFIED",
  "PHASE29_CORRECTION_DEPENDENCIES_VERIFIED",
  "PHASE29_CORRECTION_PROVIDERS_VERIFIED",
  "PHASE29_CORRECTION_DELIVERY_VERIFIED"
])("rejects missing release condition %s",field=>{

  const env=configuration();

  delete env[field];

  expect(available(fixture(),env)).toBe(false);
});

test("rejects public agent service",()=>{

  expect(available(
    fixture(),
    configuration({
      K_SERVICE:"rental-assistant-staging"
    })
  )).toBe(false);
});

test("rejects unauthorized actor",()=>{

  expect(available(
    fixture(),configuration(),"prospect"
  )).toBe(false);
});

test("rejects missing actor",()=>{

  expect(applicationCorrectionAvailable(
    fixture(),{env:configuration()}
  )).toBe(false);
});

test("rejects uncoordinated storage",()=>{

  expect(available(
    fixture({coordinated:false})
  )).toBe(false);
});

test("rejects unrelated project",()=>{

  expect(available(
    fixture({projectId:"another-project"})
  )).toBe(false);
});

test("rejects mismatched database",()=>{

  expect(available(
    fixture({databaseId:"rental-leads-prod"})
  )).toBe(false);
});

test("rejects emulator storage",()=>{

  expect(available(
    fixture({emulatorHost:"127.0.0.1:8789"})
  )).toBe(false);
});

test("rejects enabled delivery on staff service",()=>{

  expect(available(
    fixture(),
    configuration({CRM_DELIVERY_MODE:"enabled"})
  )).toBe(false);
});

test("rejects production email activation",()=>{

  expect(available(
    fixture(),
    configuration({
      CRM_PRODUCTION_EMAIL_ENABLED:"true"
    })
  )).toBe(false);
});

test("memory storage cannot claim application authorization",()=>{

  expect(available({
    scope:"rental-staging",
    store:new MemoryStore()
  })).toBe(false);
});

function liveFixture(){

  return fixture({
    scope:"rental-live",
    databaseId:"rental-leads-prod"
  });
}

function liveConfiguration(overrides={}){

  return configuration({
    K_SERVICE:"rental-assistant-staff-live",
    CRM_SCOPE:"rental-live",
    CRM_DATABASE:"rental-leads-prod",
    ...overrides
  });
}

test("live correction requires independent activation",()=>{

  expect(available(
    liveFixture(),liveConfiguration()
  )).toBe(false);
});

test("live correction accepts complete release authorization",()=>{

  expect(available(
    liveFixture(),
    liveConfiguration({
      PHASE29_LIVE_IDENTITY_CORRECTION_ENABLED:"true"
    })
  )).toBe(true);
});

test("live activation cannot replace writer evidence",()=>{

  expect(available(
    liveFixture(),
    liveConfiguration({
      PHASE29_LIVE_IDENTITY_CORRECTION_ENABLED:"true",
      PHASE29_CORRECTION_WRITERS_VERIFIED:"false"
    })
  )).toBe(false);
});
