"use strict";

const {
  makeStore,
  FirestoreStore,
  MemoryStore
}=require("./storage");

const {
  operationalCoordinationOptions
}=require("./operationalCoordination");

// Factory tests must never perform external requests.
// Jest does not necessarily expose Node's native fetch.

let originalFetchDescriptor;

beforeEach(()=>{

  originalFetchDescriptor=
    Object.getOwnPropertyDescriptor(
      globalThis,"fetch"
    );

  Object.defineProperty(
    globalThis,"fetch",{
      configurable:true,
      writable:true,
      value:jest.fn(async()=>{

        throw Error(
          "Network access prohibited in configuration tests"
        );

      })
    }
  );
});

afterEach(()=>{

  if(originalFetchDescriptor){

    Object.defineProperty(
      globalThis,
      "fetch",
      originalFetchDescriptor
    );

  }else{

    delete globalThis.fetch;

  }
});


function staging(overrides={}){

  return {
    GOOGLE_CLOUD_PROJECT:
      "altruistic-platform",

    CRM_BACKEND:"firestore",
    CRM_SCOPE:"rental-staging",
    CRM_DATABASE:"rental-email-staging",

    CRM_DELIVERY_MODE:"disabled",
    CRM_PRODUCTION_EMAIL_ENABLED:"false",

    PHASE29_DEPENDENCY_COORDINATION_ENABLED:
      "true",

    PHASE29_AUTH_GENERATION_ENABLED:
      "true",

    ...overrides
  };
}

function live(overrides={}){

  return staging({
    CRM_SCOPE:"rental-live",
    CRM_DATABASE:"rental-leads-prod",
    ...overrides
  });
}

test("existing application configuration remains disabled",()=>{

  const options=
    operationalCoordinationOptions({});

  expect(options).toEqual({
    dependencyCoordination:false,
    authenticationGenerationCoordination:false
  });
});

test("explicitly disabled configuration remains supported",()=>{

  const options=
    operationalCoordinationOptions(
      staging({
        PHASE29_DEPENDENCY_COORDINATION_ENABLED:
          "false",

        PHASE29_AUTH_GENERATION_ENABLED:
          "false"
      })
    );

  expect(options).toEqual({
    dependencyCoordination:false,
    authenticationGenerationCoordination:false
  });
});

test("staging supports paired activation",()=>{

  expect(
    operationalCoordinationOptions(
      staging()
    )
  ).toEqual({
    dependencyCoordination:true,
    authenticationGenerationCoordination:true
  });
});

test("live supports paired activation without enabling correction",()=>{

  expect(
    operationalCoordinationOptions(
      live()
    )
  ).toEqual({
    dependencyCoordination:true,
    authenticationGenerationCoordination:true
  });
});

test("dependency coordination cannot activate alone",()=>{

  expect(()=>
    operationalCoordinationOptions(
      staging({
        PHASE29_AUTH_GENERATION_ENABLED:
          "false"
      })
    )
  ).toThrow(
    "Coordination capabilities must be enabled together"
  );
});

test("authentication coordination cannot activate alone",()=>{

  expect(()=>
    operationalCoordinationOptions(
      staging({
        PHASE29_DEPENDENCY_COORDINATION_ENABLED:
          "false"
      })
    )
  ).toThrow(
    "Coordination capabilities must be enabled together"
  );
});

test.each([
  "yes",
  "1",
  "TRUE",
  ""
])("invalid coordination configuration is rejected: %s",value=>{

  expect(()=>
    operationalCoordinationOptions(
      staging({
        PHASE29_AUTH_GENERATION_ENABLED:
          value
      })
    )
  ).toThrow(
    "Invalid coordination configuration"
  );
});

test("incorrect project is rejected",()=>{

  expect(()=>
    operationalCoordinationOptions(
      staging({
        GOOGLE_CLOUD_PROJECT:
          "another-project"
      })
    )
  ).toThrow();
});

test("default database is rejected",()=>{

  expect(()=>
    operationalCoordinationOptions(
      staging({
        CRM_DATABASE:"(default)"
      })
    )
  ).toThrow();
});

test("cross-environment staging database access is rejected",()=>{

  expect(()=>
    operationalCoordinationOptions(
      live({
        CRM_DATABASE:
          "rental-email-staging"
      })
    )
  ).toThrow();
});

test("cross-environment production database access is rejected",()=>{

  expect(()=>
    operationalCoordinationOptions(
      staging({
        CRM_DATABASE:
          "rental-leads-prod"
      })
    )
  ).toThrow();
});

test("unknown CRM scope is rejected",()=>{

  expect(()=>
    operationalCoordinationOptions(
      staging({
        CRM_SCOPE:"rental-mvp"
      })
    )
  ).toThrow();
});

test("emulator activation is rejected",()=>{

  expect(()=>
    operationalCoordinationOptions(
      staging({
        FIRESTORE_EMULATOR_HOST:
          "localhost:8789"
      })
    )
  ).toThrow();
});

test("operational activation cannot use memory storage",()=>{

  expect(()=>
    makeStore(
      staging({
        CRM_BACKEND:"memory"
      })
    )
  ).toThrow();
});

test("operational activation requires disabled general delivery",()=>{

  expect(()=>
    operationalCoordinationOptions(
      staging({
        CRM_DELIVERY_MODE:"live"
      })
    )
  ).toThrow();
});

test("operational activation cannot enable general production email",()=>{

  expect(()=>
    operationalCoordinationOptions(
      live({
        CRM_PRODUCTION_EMAIL_ENABLED:
          "true"
      })
    )
  ).toThrow();
});

test("storage factory applies verified staging options",()=>{

  const store=makeStore(staging());

  expect(store)
    .toBeInstanceOf(FirestoreStore);

  expect(store.scope)
    .toBe("rental-staging");

  expect(store.databaseId)
    .toBe("rental-email-staging");

  expect(
    store.dependencyCoordination
  ).toBe(true);

  expect(
    store.authenticationGenerationCoordination
  ).toBe(true);
});

test("storage factory applies verified live options",()=>{

  const store=makeStore(live());

  expect(store)
    .toBeInstanceOf(FirestoreStore);

  expect(store.scope)
    .toBe("rental-live");

  expect(store.databaseId)
    .toBe("rental-leads-prod");

  expect(
    store.dependencyCoordination
  ).toBe(true);

  expect(
    store.authenticationGenerationCoordination
  ).toBe(true);
});

test("legacy Firestore factory behavior remains unchanged",()=>{

  const store=makeStore({
    CRM_BACKEND:"firestore"
  });

  expect(store.databaseId)
    .toBe("(default)");

  expect(
    store.dependencyCoordination
  ).toBe(false);

  expect(
    store.authenticationGenerationCoordination
  ).toBe(false);
});

test("legacy local memory behavior remains unchanged",()=>{

  const store=makeStore({
    CRM_BACKEND:"memory",
    NODE_ENV:"test"
  });

  expect(store)
    .toBeInstanceOf(MemoryStore);

  expect(
    store.dependencyCoordination
  ).toBe(false);

  expect(
    store.authenticationGenerationCoordination
  ).toBe(false);
});

test("coordination activation does not authorize permanent correction",async()=>{

  const {
    isolatedExecutionAvailable
  }=require("./identityCorrectionService");

  const {
    isolatedCorrectionAvailable
  }=require("./identityCorrectionExecution");

  const crm={
    scope:"rental-staging",
    store:makeStore(staging())
  };

  expect(
    isolatedExecutionAvailable(crm)
  ).toBe(false);

  expect(
    isolatedCorrectionAvailable(crm)
  ).toBe(false);
});
