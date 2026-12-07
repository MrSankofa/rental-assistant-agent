"use strict";

const fs = require("node:fs");
const path = require("node:path");

const server = fs.readFileSync(
  path.join(__dirname, "../server.js"),
  "utf8"
);

describe("Phase 28 private appointment route registration", () => {

  const registration = server.match(
    /if\s*\(\s*pathname === "\/api\/staff\/prospects"[\s\S]*?\)\s*\{\s*if \(await handleOwnerProspectRoute\(\{/
  );

  test("registers the existing owner prospect handler", () => {
    expect(registration).not.toBeNull();
  });

  test.each([
    "/api/staff/prospects/",
    "/api/staff/appointments/",
    "/api/staff/calendly-exceptions/"
  ])("dispatches %s to the private owner handler", prefix => {

    expect(registration).not.toBeNull();

    expect(registration[0]).toContain(
      `pathname.startsWith("${prefix}")`
    );

  });

  test("private staff perimeter precedes owner route dispatch", () => {

    const perimeter = server.indexOf(
      'if (!privateStaffMode)'
    );

    const dispatcher = server.indexOf(
      'if (await handleOwnerProspectRoute({'
    );

    expect(perimeter).toBeGreaterThanOrEqual(0);
    expect(dispatcher).toBeGreaterThan(perimeter);

  });

  test("owner route dispatch precedes legacy live staff rejection", () => {

    const dispatcher = server.indexOf(
      'if (await handleOwnerProspectRoute({'
    );

    const legacyRejection = server.indexOf(
      'error:"Live staff actions disabled"'
    );

    expect(dispatcher).toBeGreaterThanOrEqual(0);
    expect(legacyRejection).toBeGreaterThan(dispatcher);

  });

});
