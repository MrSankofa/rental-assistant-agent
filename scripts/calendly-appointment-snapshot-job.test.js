"use strict";

const {
  validate
}=require("./calendly-reconciliation-job");

function env(){
  return {
    CLOUD_RUN_JOB:
      "rental-calendly-reconciliation-live",
    GOOGLE_CLOUD_PROJECT:"altruistic-platform",
    CRM_BACKEND:"firestore",
    CRM_SCOPE:"rental-live",
    CRM_DATABASE:"rental-leads-prod",
    CRM_DELIVERY_MODE:"disabled",
    CRM_PRODUCTION_EMAIL_ENABLED:"false",
    PHASE27_CALENDLY_RECONCILIATION_ENABLED:"true",
    PHASE27_CALENDLY_RECONCILIATION_LIVE_ENABLED:"true",
    PHASE27_CALENDLY_DISCOVERY_ENABLED:"true",
    PHASE27_CALENDLY_DISCOVERY_LIVE_ENABLED:"true",
    PHASE27_CALENDLY_JOB_MODE:"observe",
    PHASE27_CALENDLY_EXCEPTIONS_ENABLED:"true",
    PHASE27_CALENDLY_RECOVERY_ENABLED:"false",
    PHASE27_CALENDLY_RECOVERY_LIVE_ENABLED:"false",
    PHASE28_CALENDLY_SNAPSHOT_ENABLED:"true",
    PHASE28_CALENDLY_SNAPSHOT_LIVE_ENABLED:"true",
    CALENDLY_API_TOKEN:"fictional-provider-token"
  };
}

test("snapshot capability is disabled by default",()=>{
  const e=env();

  delete e.PHASE28_CALENDLY_SNAPSHOT_ENABLED;

  expect(validate(e).snapshotEnabled)
    .toBe(false);
});

test("allows separately authorized observation snapshot",()=>{
  expect(validate(env()).snapshotEnabled)
    .toBe(true);
});

test("production snapshot requires separate authorization",()=>{
  const e=env();

  delete e.PHASE28_CALENDLY_SNAPSHOT_LIVE_ENABLED;

  expect(()=>validate(e)).toThrow();
});

test("report mode cannot publish snapshots",()=>{
  const e=env();

  e.PHASE27_CALENDLY_JOB_MODE="report";

  expect(()=>validate(e)).toThrow();
});

test("snapshot requires provider discovery",()=>{
  const e=env();

  e.PHASE27_CALENDLY_DISCOVERY_ENABLED="false";

  expect(()=>validate(e)).toThrow();
});

test("snapshot release does not enable automatic recovery",()=>{
  const e=env();

  e.PHASE27_CALENDLY_RECOVERY_ENABLED="true";

  expect(()=>validate(e)).toThrow();
});
