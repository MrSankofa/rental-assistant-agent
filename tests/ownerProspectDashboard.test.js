"use strict";

const fs = require("fs");
const path = require("path");

const html = fs.readFileSync(
  path.join(__dirname,"../public/staff.html"),
  "utf8"
);

describe("Phase 26 owner prospect dashboard", () => {
  test("prospect controls are initially hidden", () => {
    expect(html).toContain(
      '<section id="ownerProspectSection" hidden>'
    );
  });

  test("provides manual prospect form", () => {
    expect(html).toContain('id="ownerAddProspectForm"');
    expect(html).toContain('id="ownerProspectName"');
    expect(html).toContain('id="ownerProspectEmail"');
    expect(html).toContain('id="ownerProspectSource"');
    expect(html).toContain('id="ownerProspectProperty"');
    expect(html).toContain('id="ownerProspectReference"');
    expect(html).toContain('id="ownerProspectNotes"');
  });

  test("requires recording confirmation", () => {
    expect(html).toMatch(
      /id="ownerProspectRecording"[^>]*required/
    );
  });

  test("provides both property choices", () => {
    expect(html).toContain(
      '<option value="ziegler">Dearborn Heights</option>'
    );
    expect(html).toContain(
      '<option value="virginia">Detroit</option>'
    );
  });

  test("supports approved manual sources", () => {
    for (const source of [
      "Zillow",
      "Facebook Marketplace",
      "Furnished Finder",
      "Craigslist",
      "Airbnb",
      "Phone",
      "Email",
      "Referral",
      "Other"
    ]) {
      expect(html).toContain(
        '<option value="' + source + '">'
      );
    }
  });

  test("provides contact editing controls", () => {
    expect(html).toContain('id="ownerEditContactForm"');
    expect(html).toContain('id="ownerEditName"');
    expect(html).toContain('id="ownerEditEmail"');
    expect(html).toContain('id="ownerEditPhone"');
  });

  test("requires explicit server feature availability", () => {
    expect(html).toContain(
      "data.ownerProspectsEnabled === true"
    );
    expect(html).toContain(
      "ownerProspectAvailability(data);"
    );
  });

  test("manual submission uses the staff prospect endpoint", () => {
    expect(html).toContain(
      'json("/api/staff/prospects",'
    );
  });

  test("loads contact identity using engagement reference", () => {
    expect(html).toContain(
      '"/api/staff/prospects/by-engagement/"'
    );
  });

  test("includes optimistic concurrency version", () => {
    expect(html).toContain(
      "expectedVersion: ownerContactSelection.version"
    );
  });

  test("uses safe text rendering for prospect choices", () => {
    expect(html).toContain(
      'option.textContent = label;'
    );
  });

  test("explicitly identifies fictional staging requirements", () => {
    expect(html).toContain("fictional staging records");
    expect(html).toContain("@example.test");
  });
});
