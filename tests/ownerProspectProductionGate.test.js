"use strict";

const {
  ownerProspectsEnabled
} = require("../src/http/ownerProspectRoutes");

const live = {
  K_SERVICE:"rental-assistant-staff-live",
  GOOGLE_CLOUD_PROJECT:"altruistic-platform",
  CRM_BACKEND:"firestore",
  CRM_DATABASE:"rental-leads-prod",
  CRM_SCOPE:"rental-live",
  CRM_STAFF_ENABLED:"true",
  CRM_REAL_STAFF_ENABLED:"true",
  CRM_PUBLIC_INTAKE_ENABLED:"false",
  CRM_REAL_INTAKE_ENABLED:"false",
  CRM_STAGING_TEST_MODE:"false",
  CRM_DELIVERY_MODE:"disabled",
  CRM_PRODUCTION_EMAIL_ENABLED:"false",
  CRM_STAFF_ALLOWED_EMAILS:"owner@example.test",
  PHASE26_OWNER_PROSPECTS_ENABLED:"true",
  PHASE26_OWNER_PROSPECTS_LIVE_ENABLED:"true",
  PUBLIC_ORIGIN:
    "https://rental-assistant-staff-live-mucnnafpaa-ul.a.run.app"
};

describe("Phase 26 restricted production gate", () => {
  test("requires explicit production authorization", () => {
    expect(ownerProspectsEnabled(live)).toBe(true);
  });

  test.each([
    ["PHASE26_OWNER_PROSPECTS_ENABLED","false"],
    ["PHASE26_OWNER_PROSPECTS_LIVE_ENABLED","false"],
    ["CRM_STAFF_ENABLED","false"],
    ["CRM_REAL_STAFF_ENABLED","false"],
    ["CRM_DATABASE","rental-email-staging"],
    ["CRM_SCOPE","rental-staging"],
    ["CRM_DELIVERY_MODE","simulation"],
    ["CRM_PUBLIC_INTAKE_ENABLED","true"],
    ["CRM_REAL_INTAKE_ENABLED","true"],
    ["CRM_PRODUCTION_EMAIL_ENABLED","true"],
    ["CRM_STAGING_TEST_MODE","true"],
    ["K_SERVICE","rental-assistant-live-candidate"],
    ["FIRESTORE_EMULATOR_HOST","localhost:8080"],
    ["CRM_STAFF_ALLOWED_EMAILS",""],
    ["PUBLIC_ORIGIN","https://untrusted.example"]
  ])("rejects invalid %s=%s", (key,value) => {
    expect(ownerProspectsEnabled({
      ...live,[key]:value
    })).toBe(false);
  });
});
