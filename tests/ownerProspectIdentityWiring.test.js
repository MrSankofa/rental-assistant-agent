"use strict";

const fs = require("fs");
const path = require("path");

const source = fs.readFileSync(
  path.join(__dirname,"../server.js"),
  "utf8"
);

const start = source.indexOf(
  "if (await handleOwnerProspectRoute({"
);

const end = source.indexOf(
  'if (pathname.startsWith("/api/staff/leases/"))',
  start
);

const route = source.slice(start,end);

describe("Owner prospect identity wiring", () => {
  test("owner prospect route exists", () => {
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
  });

  test("uses the explicit staging IAP audience", () => {
    expect(route).toMatch(
      /audience:liveStaffMode\s*\?\s*"\/projects\/951837038410\/locations\/us-east5\/services\/rental-assistant-staff-live"\s*:\s*"\/projects\/951837038410\/locations\/us-east5\/services\/rental-assistant-staff-staging"/
    );
  });

  test("retains configured email allowlist", () => {
    expect(route).toContain(
      "allowedEmails:process.env.CRM_STAFF_ALLOWED_EMAILS"
    );
  });

  test("returns the cryptographically verified actor", () => {
    expect(route).toContain("return staff.actor;");
  });
});
