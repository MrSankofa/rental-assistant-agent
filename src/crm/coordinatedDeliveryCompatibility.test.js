"use strict";

const {
  operationalCoordinationOptions
}=require("./operationalCoordination");

const {
  RELEASE,
  authorizeProductionEmail
}=require("./productionDeliveryGate");

const {
  evaluateCorrectionAuthorization
}=require("./identityCorrectionAuthorization");

function coordinated(overrides={}){

  return {
    ...RELEASE,

    PHASE29_DEPENDENCY_COORDINATION_ENABLED:
      "true",

    PHASE29_AUTH_GENERATION_ENABLED:
      "true",

    ...overrides
  };
}

const enabled={
  dependencyCoordination:true,
  authenticationGenerationCoordination:true
};

describe("Authorized production delivery coordination",()=>{

  test("existing authorized live followup job can coordinate writes",()=>{

    expect(
      operationalCoordinationOptions(
        coordinated()
      )
    ).toEqual(enabled);
  });

  test.each(
    Object.keys(RELEASE)
  )("delivery coordination requires exact release field %s",key=>{

    expect(()=>
      operationalCoordinationOptions(
        coordinated({
          [key]:"invalid-configuration"
        })
      )
    ).toThrow();
  });

  test("staging cannot inherit production delivery authorization",()=>{

    expect(()=>
      operationalCoordinationOptions(
        coordinated({
          CRM_SCOPE:"rental-staging",
          CRM_DATABASE:"rental-email-staging"
        })
      )
    ).toThrow();
  });

  test.each([
    "CRM_STAGING_TEST_MODE",
    "CRM_PUBLIC_INTAKE_ENABLED",
    "CRM_REAL_INTAKE_ENABLED"
  ])("unsafe delivery environment remains blocked: %s",key=>{

    expect(()=>
      operationalCoordinationOptions(
        coordinated({
          [key]:"true"
        })
      )
    ).toThrow();
  });

  test("emulated production delivery remains blocked",()=>{

    expect(()=>
      operationalCoordinationOptions(
        coordinated({
          FIRESTORE_EMULATOR_HOST:
            "localhost:8787"
        })
      )
    ).toThrow();
  });

  test("coordination capabilities cannot be activated separately",()=>{

    expect(()=>
      operationalCoordinationOptions(
        coordinated({
          PHASE29_AUTH_GENERATION_ENABLED:
            "false"
        })
      )
    ).toThrow();
  });

  test("coordination does not independently authorize email",()=>{

    const env=coordinated();

    expect(
      operationalCoordinationOptions(env)
    ).toEqual(enabled);

    expect(
      authorizeProductionEmail({env})
    ).toMatchObject({
      allowed:false,
      reason:"missing-record"
    });
  });

  test("coordination does not independently authorize correction",()=>{

    const env=coordinated();

    const options=
      operationalCoordinationOptions(env);

    expect(
      evaluateCorrectionAuthorization({
        projectId:env.GOOGLE_CLOUD_PROJECT,
        scope:env.CRM_SCOPE,
        databaseId:env.CRM_DATABASE,
        managedFirestore:true,
        ...options
      }).allowed
    ).toBe(false);
  });

  test("explicitly disabled delivery remains supported",()=>{

    expect(
      operationalCoordinationOptions(
        coordinated({
          CRM_DELIVERY_MODE:"disabled",
          CRM_PRODUCTION_EMAIL_ENABLED:"false"
        })
      )
    ).toEqual(enabled);
  });

  test("ordinary live web workload cannot enable coordinated delivery",()=>{

    expect(()=>
      operationalCoordinationOptions(
        coordinated({
          CLOUD_RUN_JOB:
            "rental-assistant-live-candidate"
        })
      )
    ).toThrow();
  });

  test("legacy delivery configuration remains unchanged with coordination off",()=>{

    expect(
      operationalCoordinationOptions(
        coordinated({
          PHASE29_DEPENDENCY_COORDINATION_ENABLED:
            "false",

          PHASE29_AUTH_GENERATION_ENABLED:
            "false"
        })
      )
    ).toEqual({
      dependencyCoordination:false,
      authenticationGenerationCoordination:false
    });
  });

});
