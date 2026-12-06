"use strict";

const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const assert = require("node:assert/strict");
const { chromium, expect } = require("@playwright/test");

const root = path.resolve(
  "staff-ui/dist/staff-ui/browser"
);

assert.ok(
  fs.existsSync(path.join(root, "index.html")),
  "Build Angular before browser acceptance"
);

const firstId = "e_" + "1".repeat(40);
const secondId = "e_" + "2".repeat(40);
const thirdId = "e_" + "3".repeat(40);

const pipeline = [
  {
    id: firstId,
    property: "virginia",
    stage: "APPLICATION_INVITED",
    interest: "Private room inquiry",
    nextAction: "Record application received",
    source: "Zillow",
    requestedOfferingId: "virginia-2a",
    staffNotes: "Fictional tour completed.",
    createdAt: "2026-12-01T15:00:00Z",
    updatedAt: "2026-12-05T18:00:00Z",
    application: {
      invitedAt: "2026-12-05T18:00:00Z"
    },
    contact: {
      name: "Fictional Jordan",
      email: "jordan@example.test"
    }
  },
  {
    id: secondId,
    property: "virginia",
    stage: "TOUR_SCHEDULED",
    interest: "Room 2B",
    source: "Facebook",
    nextAction: "Record tour outcome",
    requestedOfferingId: "virginia-2b",
    createdAt: "2026-12-02T15:00:00Z",
    updatedAt: "2026-12-04T18:00:00Z",
    contact: {
      name: "Fictional Jazzmin",
      email: "jazzmin@example.test"
    }
  },
  {
    id: thirdId,
    property: "ziegler",
    stage: "CONTACT_CAPTURED",
    interest: "Entire residence",
    source: "Zillow",
    nextAction: "Review inquiry",
    requestedOfferingId: "ziegler-home",
    createdAt: "2026-12-02T15:00:00Z",
    updatedAt: "2026-12-03T18:00:00Z",
    contact: {
      name: "Fictional Brandon",
      email: "brandon@example.test"
    }
  }
];

const offerings = [
  {
    offeringId: "virginia-2a",
    propertyId: "virginia",
    label: "Detroit Room 2A",
    rentCents: 60000
  },
  {
    offeringId: "virginia-2b",
    propertyId: "virginia",
    label: "Detroit Room 2B",
    rentCents: 70000
  },
  {
    offeringId: "ziegler-home",
    propertyId: "ziegler",
    label: "Dearborn Heights",
    rentCents: 155000
  }
].map(row => ({
  ...row,
  moveInStatus: "future",
  availableFrom: "2027-01-01",
  acceptingInquiries: true,
  acceptingTourRequests: true,
  acceptingApplications: false,
  version: 1
}));

const dashboard = {
  workspace: "staging",
  pipeline,
  tasks: [
    {
      id: "fictional-task",
      engagementId: thirdId,
      summary: "Review inquiry",
      status: "pending-approval"
    }
  ],
  reminders: [],
  ownerProspectsEnabled: true,
  fullContactEditEnabled: true,
  manualToursEnabled: true,
  prospectArchiveEnabled: true,
  combinedFGHEnabled: true,
  personalizedLinksEnabled: true,
  rentalInventoryEnabled: true,
  leaseOwnerWorkflowEnabled: true,
  actionsEnabled: true,
  overview: {
    total: pipeline.length,
    scheduled: 1,
    needsAttention: 1,
    byProperty: {
      virginia: 2,
      ziegler: 1
    }
  }
};

function send(res, value, status = 200) {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  });

  res.end(JSON.stringify(value));
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  const pathname = url.pathname;

  // This fixture never performs persistent writes.
  if (req.method !== "GET") {
    return send(res, {
      error: "Read-only visual fixture"
    }, 405);
  }

  if (pathname === "/api/staff/dashboard") {
    return send(res, dashboard);
  }

  if (pathname === "/api/staff/rental-inventory") {
    return send(res, { offerings });
  }

  if (pathname === "/api/staff/prospects/archived") {
    return send(res, { records: [] });
  }

  const prospectPath = pathname.match(
    /^\/api\/staff\/prospects\/by-engagement\/(e_[a-f0-9]{40})(\/edit|\/archive)?$/
  );

  if (prospectPath) {
    const prospect = pipeline.find(
      row => row.id === prospectPath[1]
    );

    if (!prospect) {
      return send(res, { error: "Not found" }, 404);
    }

    if (prospectPath[2] === "/edit") {
      return send(res, {
        engagementId: prospect.id,
        targetId: prospect.property,
        interest: prospect.interest,
        source: prospect.source,
        staffNotes: prospect.staffNotes || "",
        propertyCorrectionAvailable: false,
        version: 1
      });
    }

    if (prospectPath[2] === "/archive") {
      return send(res, {
        engagementId: prospect.id,
        stage: prospect.stage,
        canArchive: false,
        blockers: [
          "Resolve the current rental lifecycle first."
        ],
        version: 1
      });
    }

    return send(res, {
      ...prospect.contact,
      contactId: "c_" + "1".repeat(40),
      version: 1
    });
  }

  if (pathname.startsWith("/api/")) {
    console.error(
      "UNIMPLEMENTED_FIXTURE_ENDPOINT:",
      pathname
    );

    return send(res, {
      error: "Fixture endpoint unavailable"
    }, 404);
  }

  if (pathname === "/favicon.ico") {
    res.writeHead(204);
    return res.end();
  }

  const filename = pathname === "/"
    ? "index.html" : pathname.slice(1);

  const file = path.resolve(root, filename);

  if (!file.startsWith(root + path.sep) ||
      !fs.existsSync(file) ||
      !fs.statSync(file).isFile()) {

    res.writeHead(404);
    return res.end();
  }

  const types = {
    ".html": "text/html",
    ".js": "application/javascript",
    ".css": "text/css",
    ".svg": "image/svg+xml"
  };

  res.writeHead(200, {
    "Content-Type":
      types[path.extname(file)] ||
      "application/octet-stream"
  });

  fs.createReadStream(file).pipe(res);
});

async function main() {

  await new Promise(resolve =>
    server.listen(0, "127.0.0.1", resolve)
  );

  let browser;

  try {
    browser = await chromium.launch({
      headless: true,
      args: ["--no-sandbox"]
    });

    const page = await browser.newPage({
      viewport: {
        width: 1672,
        height: 941
      }
    });

    const errors = [];

    page.on("pageerror", error => {
      errors.push(error.message);
    });

    await page.goto(
      "http://127.0.0.1:" +
      server.address().port + "/"
    );

    await page.locator(
      ".prospect-table tbody tr"
    ).first().waitFor();

    await expect(
      page.locator(".prospect-table tbody tr")
    ).toHaveCount(3, { timeout: 8000 });

    console.log("ANGULAR_PIPELINE_RENDER_PASS");

    const jordanIdentity=page.locator(
      ".prospect-table .prospect-identity"
    ).filter({
      hasText:"Fictional Jordan"
    });

    assert.equal(
      await jordanIdentity.count(),1
    );

    await jordanIdentity.click();

    await page.locator(".prospect-inspector")
      .waitFor();

    await page.getByText(
      "Fictional tour completed.",
      { exact: true }
    ).waitFor();

    console.log("ANGULAR_PROSPECT_INSPECTOR_PASS");

    const screenshotDir = path.resolve(
      "staff-ui/visual-acceptance"
    );

    fs.mkdirSync(screenshotDir, {
      recursive: true
    });

    await page.screenshot({
      path: path.join(
        screenshotDir,
        "pipeline-desktop.png"
      ),
      fullPage: true
    });

    const search = page.getByRole("searchbox", {
      name: "Search prospects"
    });

    await search.fill("jazzmin@example.test");

    await expect(
      page.locator(".prospect-table tbody tr")
    ).toHaveCount(1, { timeout: 8000 });

    await search.fill("");

    await expect(
      page.locator(".prospect-table tbody tr")
    ).toHaveCount(3, { timeout: 8000 });

    console.log("ANGULAR_CONTACT_SEARCH_PASS");

    const boardButton=page.getByRole("button", {
      name: "Board",
      exact: true
    });

    await boardButton.click();

    await expect(boardButton).toHaveAttribute(
      "aria-pressed","true"
    );

    await expect(
      page.locator(".stage-groups.kanban")
    ).toBeVisible({timeout:8000});

    await expect(
      page.locator(".board-card")
    ).toHaveCount(3, { timeout: 8000 });

    await page.getByRole("button", {
      name: "By stage",
      exact: true
    }).click();

    await expect(
      page.locator(".stage-group")
    ).toHaveCount(3, { timeout: 8000 });

    console.log("ANGULAR_BOARD_AND_GROUP_VIEW_PASS");

    const nav = page.getByRole("navigation", {
      name: "Main navigation"
    });

    await nav.getByRole("button", {
      name: "Properties",
      exact: true
    }).click();

    await page.locator(".record-list-item")
      .first().click();

    await page.screenshot({
      path: path.join(
        screenshotDir,
        "properties-desktop.png"
      ),
      fullPage: true
    });

    console.log("ANGULAR_PROPERTY_INSPECTOR_PASS");

    await nav.getByRole("button", {
      name: "Archive",
      exact: true
    }).click();

    await page.locator(".record-list-item")
      .first().click();

    await page.getByText(
      "Resolve the current rental lifecycle first.",
      { exact: true }
    ).waitFor();

    await page.screenshot({
      path: path.join(
        screenshotDir,
        "archive-desktop.png"
      ),
      fullPage: true
    });

    console.log("ANGULAR_ARCHIVE_BLOCKER_PASS");

    await nav.getByRole("button", {
      name: "Pipeline",
      exact: true
    }).click();

    await page.getByRole("button", {
      name: "+ New prospect",
      exact: true
    }).click();

    await expect(
      page.getByRole("dialog", {
        name: "New prospect"
      })
    ).toBeVisible({ timeout: 8000 });

    await page.screenshot({
      path: path.join(
        screenshotDir,
        "new-prospect-drawer.png"
      )
    });

    await page.getByRole("dialog", {
      name: "New prospect"
    }).getByRole("button", {
      name: "Close",
      exact: true
    }).click();

    console.log("ANGULAR_NEW_PROSPECT_DRAWER_PASS");

    await page.setViewportSize({
      width: 390,
      height: 844
    });

    const dimensions = await page.evaluate(() => ({
      width: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth
    }));

    assert.ok(
      dimensions.scroll <= dimensions.width + 2,
      JSON.stringify(dimensions)
    );

    await page.screenshot({
      path: path.join(
        screenshotDir,
        "pipeline-mobile.png"
      )
    });

    console.log("ANGULAR_MOBILE_LAYOUT_PASS");

    assert.deepEqual(errors, []);

    console.log("BROWSER_RUNTIME_ERRORS: 0");
    console.log("SCREENSHOTS:", screenshotDir);
    console.log("ANGULAR_BROWSER_ACCEPTANCE_PASS");

  } finally {
    if (browser) await browser.close();

    await new Promise(resolve =>
      server.close(resolve)
    );
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
