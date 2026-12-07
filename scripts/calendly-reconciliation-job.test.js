"use strict";

const {
  validate,
  executionId,
  run
}=require("./calendly-reconciliation-job");

function fixture(){
  return {
    CLOUD_RUN_JOB:
      "rental-calendly-reconciliation-staging",
    CLOUD_RUN_EXECUTION:
      "rental-calendly-reconciliation-staging-test",
    GOOGLE_CLOUD_PROJECT:"altruistic-platform",
    CRM_BACKEND:"firestore",
    CRM_DATABASE:"rental-email-staging",
    CRM_SCOPE:"rental-staging",
    CRM_DELIVERY_MODE:"disabled",
    CRM_PRODUCTION_EMAIL_ENABLED:"false",
    PHASE27_CALENDLY_RECONCILIATION_ENABLED:"true"
  };
}

function live(){
  return {
    ...fixture(),
    CLOUD_RUN_JOB:
      "rental-calendly-reconciliation-live",
    CRM_DATABASE:"rental-leads-prod",
    CRM_SCOPE:"rental-live"
  };
}

test("defaults to read-only report mode",()=>{
  expect(validate(fixture())).toMatchObject({
    mode:"report",
    persistExceptions:false,
    applyRecovery:false
  });
});

test("rejects unapproved job identity",()=>{
  expect(()=>validate({
    ...fixture(),
    CLOUD_RUN_JOB:"untrusted-job"
  })).toThrow();
});

test("rejects mismatched database",()=>{
  expect(()=>validate({
    ...fixture(),
    CRM_DATABASE:"rental-leads-prod"
  })).toThrow();
});

test("production requires separate authorization",()=>{
  expect(()=>validate(live())).toThrow();
});

test("allows explicitly authorized live report",()=>{
  expect(validate({
    ...live(),
    PHASE27_CALENDLY_RECONCILIATION_LIVE_ENABLED:"true"
  })).toMatchObject({
    scope:"rental-live",
    applyRecovery:false,
    persistExceptions:false
  });
});

test("observe mode requires explicit exception flag",()=>{
  expect(()=>validate({
    ...fixture(),
    PHASE27_CALENDLY_JOB_MODE:"observe"
  })).toThrow();
});

test("observe mode does not authorize recovery",()=>{
  expect(validate({
    ...fixture(),
    PHASE27_CALENDLY_JOB_MODE:"observe",
    PHASE27_CALENDLY_EXCEPTIONS_ENABLED:"true"
  })).toMatchObject({
    persistExceptions:true,
    applyRecovery:false
  });
});

test("recover mode requires provider credentials",()=>{
  expect(()=>validate({
    ...fixture(),
    PHASE27_CALENDLY_JOB_MODE:"recover",
    PHASE27_CALENDLY_EXCEPTIONS_ENABLED:"true",
    PHASE27_CALENDLY_RECOVERY_ENABLED:"true"
  })).toThrow();
});

test("staging recovery requires explicit gates",()=>{
  expect(validate({
    ...fixture(),
    PHASE27_CALENDLY_JOB_MODE:"recover",
    PHASE27_CALENDLY_EXCEPTIONS_ENABLED:"true",
    PHASE27_CALENDLY_RECOVERY_ENABLED:"true",
    CALENDLY_API_TOKEN:"fictional-token-for-testing"
  })).toMatchObject({
    persistExceptions:true,
    applyRecovery:true
  });
});

test("live recovery requires separate authorization",()=>{
  expect(()=>validate({
    ...live(),
    PHASE27_CALENDLY_JOB_MODE:"recover",
    PHASE27_CALENDLY_RECONCILIATION_LIVE_ENABLED:"true",
    PHASE27_CALENDLY_EXCEPTIONS_ENABLED:"true",
    PHASE27_CALENDLY_RECOVERY_ENABLED:"true",
    CALENDLY_API_TOKEN:"fictional-token-for-testing"
  })).toThrow();
});

test("rejects outbound delivery credentials",()=>{
  expect(()=>validate({
    ...fixture(),
    RESEND_API_KEY:"fictional-key"
  })).toThrow();
});

test("rejects Firestore emulator",()=>{
  expect(()=>validate({
    ...fixture(),
    FIRESTORE_EMULATOR_HOST:"localhost:8080"
  })).toThrow();
});

test("execution retries retain the same run identity",()=>{
  expect(executionId(fixture()))
    .toBe(executionId(fixture()));
});

test("independent executions have different identities",()=>{
  expect(executionId(fixture())).not.toBe(
    executionId({
      ...fixture(),
      CLOUD_RUN_EXECUTION:"another-execution"
    })
  );
});

test("report mode does not create API client or leak records",async()=>{
  const env=fixture();
  const log=jest.fn();
  const makeApi=jest.fn();

  const reconcile=jest.fn(async()=>({
    runId:"fictional-run",
    inspected:1,
    failures:0,
    retryRequired:0,
    issues:[{
      email:"private@example.test",
      token:"private-test-token"
    }]
  }));

  await run({
    env,
    log,
    makeApi,
    makeCrm:scope=>({scope}),
    reconcile
  });

  expect(makeApi).not.toHaveBeenCalled();

  expect(reconcile.mock.calls[0][1])
    .toMatchObject({
      applyRecovery:false,
      persistExceptions:false
    });

  expect(JSON.stringify(log.mock.calls))
    .not.toContain("private@example.test");

  expect(JSON.stringify(log.mock.calls))
    .not.toContain("private-test-token");
});

test("provider failure signals job retry",async()=>{
  await expect(run({
    env:fixture(),
    makeCrm:scope=>({scope}),
    log:jest.fn(),
    reconcile:async()=>({
      retryRequired:1,
      failures:0
    })
  })).rejects.toThrow(
    "Reconciliation requires retry"
  );
});

test("provider discovery requires API credentials",()=>{
  expect(()=>validate({
    ...fixture(),
    PHASE27_CALENDLY_DISCOVERY_ENABLED:"true"
  })).toThrow(
    "Provider discovery not authorized"
  );
});

test("live provider discovery requires separate authorization",()=>{
  expect(()=>validate({
    ...live(),
    PHASE27_CALENDLY_RECONCILIATION_LIVE_ENABLED:"true",
    PHASE27_CALENDLY_DISCOVERY_ENABLED:"true",
    CALENDLY_API_TOKEN:"fictional-test-token"
  })).toThrow(
    "Provider discovery not authorized"
  );
});

test("discovery can run without authorizing CRM writes",()=>{
  expect(validate({
    ...fixture(),
    PHASE27_CALENDLY_DISCOVERY_ENABLED:"true",
    CALENDLY_API_TOKEN:"fictional-test-token"
  })).toMatchObject({
    discoveryEnabled:true,
    applyRecovery:false,
    persistExceptions:false
  });
});

test("scheduled worker publishes inventory and passes review authorization",async()=>{
  const {
    MemoryStore
  }=require("../src/crm/storage");

  const {
    COLLECTION,
    SNAPSHOT_ID
  }=require("../src/crm/calendlyAppointmentSnapshot");

  const store=new MemoryStore();

  const now=new Date(
    "2026-12-06T23:00:00Z"
  );

  const env={
    ...fixture(),
    PHASE27_CALENDLY_JOB_MODE:"observe",
    PHASE27_CALENDLY_EXCEPTIONS_ENABLED:"true",
    PHASE27_CALENDLY_DISCOVERY_ENABLED:"true",
    PHASE28_CALENDLY_SNAPSHOT_ENABLED:"true",
    PHASE28_RECONCILIATION_REVIEWS_ENABLED:"true",
    CALENDLY_API_TOKEN:"fictional-provider-token"
  };

  const inventory={
    complete:true,
    from:"2026-11-22T23:00:00Z",
    through:"2027-01-05T23:00:00Z",
    appointments:[]
  };

  const assessDiscovery=jest.fn(
    async()=>({
      inspected:0,
      excluded:0,
      from:inventory.from,
      through:inventory.through,
      issues:[],
      landlordReviewsApplied:0
    })
  );

  const log=jest.fn();

  const result=await run({
    env,
    now,
    log,
    makeCrm:scope=>({scope,store}),
    makeInventory:()=>({
      discover:async()=>inventory
    }),
    assessDiscovery,
    reconcile:async()=>({
      runId:"fictional-integrated-worker-run",
      failures:0,
      retryRequired:0,
      exceptionsObserved:0,
      exceptionsCreated:0,
      exceptionsReopened:0
    })
  });

  expect(
    assessDiscovery.mock.calls[0][2]
  ).toMatchObject({
    useLandlordReviews:true,
    runId:"fictional-integrated-worker-run"
  });

  expect(result.snapshot.published)
    .toBe(true);

  expect((await store.get(
    COLLECTION,SNAPSHOT_ID
  )).value.appointments).toEqual([]);

  expect(result.deliveryEnabled)
    .toBe(false);

  expect(JSON.stringify(log.mock.calls))
    .not.toContain("fictional-provider-token");
});
