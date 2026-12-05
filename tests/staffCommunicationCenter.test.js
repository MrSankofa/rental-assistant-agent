"use strict";

const fs = require("fs");
const path = require("path");

const read = file => fs.readFileSync(
  path.join(__dirname,"..",file),"utf8"
);

const html = read("public/staff.html");
const server = read("server.js");

describe("Staff Communication Center", () => {
  test("communication and pipeline have dedicated workspaces", () => {
    expect(html).toContain(
      'id="communicationCenter"'
    );

    expect(html).toContain(
      'id="workspacePipelineSection"'
    );

    expect(html).toContain(
      'panels.messages.append(messageLayout)'
    );

    expect(html).toContain(
      'byId("communicationCenter")'
    );

    expect(html).toContain(
      'panels.pipeline.append('
    );
  });

  test.each([
    "communicationPlatform",
    "communicationTemplate",
    "communicationDraft",
    "communicationCopy",
    "communicationReset",
    "communicationStatus"
  ])("provides control %s", id => {
    expect(html).toContain('id="' + id + '"');
  });

  test("loads the catalog through the private staff route", () => {
    expect(html).toContain(
      'src="/api/staff/message-templates.js"'
    );
  });

  test("asset route remains inside private staff boundary", () => {
    const boundary = server.indexOf(
      'if (pathname === "/staff" || pathname.startsWith("/api/staff/"))'
    );

    const guard = server.indexOf(
      "if (!privateStaffMode)",boundary
    );

    const route = server.indexOf(
      'pathname === "/api/staff/message-templates.js"'
    );

    expect(boundary).toBeGreaterThan(-1);
    expect(guard).toBeGreaterThan(boundary);
    expect(route).toBeGreaterThan(guard);
    expect(route).toBeLessThan(
      server.indexOf(
        'pathname === "/api/staff/identity"',guard
      )
    );
  });

  test("external handoffs require explicit platform review", () => {
    expect(html).toContain(
      'id="communicationHandoffConfirmed"'
    );
  });

  test("message editing is independent of CRM forms", () => {
    const start = html.indexOf(
      'id="communicationCenter"'
    );

    const section = html.slice(
      start,html.indexOf("</section>",start)
    );

    expect(section).not.toContain("<form");
    expect(section).not.toContain("ownerProspectsEnabled");
    expect(section).toContain("Nothing is sent automatically");
  });

  test("initializes the communication center", () => {
    expect(html).toContain(
      "StaffMessageTemplates.mount(document,navigator)"
    );
  });
});
