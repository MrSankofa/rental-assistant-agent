"use strict";

const {Readable} = require("stream");

const {CRM} = require("../crm/workflows");
const {MemoryStore} = require("../crm/storage");

const {
  ownerProspectsEnabled,
  handleOwnerProspectRoute
} = require("./ownerProspectRoutes");

const actor = "staff:accounts.google.com:123456789";

const env = {
  K_SERVICE: "rental-assistant-staff-staging",
  GOOGLE_CLOUD_PROJECT: "altruistic-platform",
  CRM_STAFF_ENABLED: "true",
  CRM_BACKEND: "firestore",
  CRM_DATABASE: "rental-email-staging",
  CRM_SCOPE: "rental-staging",
  CRM_DELIVERY_MODE: "disabled",
  PHASE26_OWNER_PROSPECTS_ENABLED: "true",
  PUBLIC_ORIGIN: "https://staging.example.test"
};

const prospect = {
  name: "Fictional Prospect",
  email: "fictional-owner@example.test",
  phone: "",
  source: "Zillow",
  externalReference: "fictional-owner-alpha",
  targetId: "virginia",
  interest: "General inquiry",
  notes: "Fictional staff acceptance",
  recordingConfirmed: true
};

describe("Phase 26 owner prospect HTTP routes", () => {
  let crm;
  let verifyActor;

  beforeEach(() => {
    crm = new CRM(new MemoryStore(), "rental-staging");

    crm.store.databaseId = "rental-email-staging";

    verifyActor = jest.fn().mockResolvedValue(actor);
  });

  async function request({
    pathname = "/api/staff/prospects",
    method = "POST",
    body = prospect,
    headers = {},
    environment = env,
    verifier = verifyActor
  } = {}) {
    const req = Readable.from([
      Buffer.from(JSON.stringify(body))
    ]);

    req.method = method;

    req.headers = {
      origin: env.PUBLIC_ORIGIN,
      "content-type": "application/json",
      "x-goog-iap-jwt-assertion": "fictional-assertion",
      ...headers
    };

    const res = {
      writeHead: jest.fn(),
      end: jest.fn()
    };

    const handled = await handleOwnerProspectRoute({
      req,res,pathname,crm,
      env:environment,
      verifyActor:verifier
    });

    return {
      handled,
      status: res.writeHead.mock.calls[0]?.[0],
      body: res.end.mock.calls.length
        ? JSON.parse(res.end.mock.calls[0][0])
        : null
    };
  }

  test("feature is disabled by default", () => {
    expect(ownerProspectsEnabled({
      ...env,
      PHASE26_OWNER_PROSPECTS_ENABLED: "false"
    })).toBe(false);
  });

  test("allows the isolated staging configuration", () => {
    expect(ownerProspectsEnabled(env)).toBe(true);
  });

  test("never enables this initial feature in production", () => {
    expect(ownerProspectsEnabled({
      ...env,
      K_SERVICE: "rental-assistant-staff-live",
      CRM_DATABASE: "rental-leads-prod",
      CRM_SCOPE: "rental-live"
    })).toBe(false);
  });

  test("rejects a public service", () => {
    expect(ownerProspectsEnabled({
      ...env,
      K_SERVICE: "rental-assistant-live-candidate"
    })).toBe(false);
  });

  test("disabled route performs no writes", async () => {
    const result = await request({
      environment: {
        ...env,
        PHASE26_OWNER_PROSPECTS_ENABLED: "false"
      }
    });

    expect(result.status).toBe(404);
    expect(await crm.listContacts()).toHaveLength(0);
  });

  test("rejects failed staff verification", async () => {
    const result = await request({
      verifier: async () => {
        throw Error("Invalid identity");
      }
    });

    expect(result.status).toBe(403);
    expect(await crm.listContacts()).toHaveLength(0);
  });

  test("rejects cross-origin mutation", async () => {
    const result = await request({
      headers: {origin: "https://untrusted.example"}
    });

    expect(result.status).toBe(403);
    expect(await crm.listContacts()).toHaveLength(0);
  });

  test("rejects non-JSON mutation", async () => {
    const result = await request({
      headers: {"content-type": "text/plain"}
    });

    expect(result.status).toBe(415);
    expect(await crm.listContacts()).toHaveLength(0);
  });

  test("creates fictional prospect without delivery", async () => {
    const result = await request();

    expect(result.status).toBe(201);

    expect(result.body).toMatchObject({
      contactId: expect.any(String),
      engagementId: expect.any(String),
      engagementCreated: true
    });

    const contact = (
      await crm.store.get(
        "contacts", result.body.contactId
      )
    ).value;

    expect(contact.consent.email).toBe(false);
    expect(contact.consent.sms).toBe(false);
    expect(await crm.listTasks()).toHaveLength(0);
  });

  test("allows fictional provisional prospects", async () => {
    const result = await request({
      body: {...prospect,email:""}
    });

    expect(result.status).toBe(201);
  });

  test("rejects non-fictional staging email", async () => {
    const result = await request({
      body: {
        ...prospect,
        email: "person@gmail.com"
      }
    });

    expect(result.status).toBe(400);
    expect(await crm.listContacts()).toHaveLength(0);
  });

  test("rejects staging phone numbers", async () => {
    const result = await request({
      body: {
        ...prospect,
        phone: "+13135550100"
      }
    });

    expect(result.status).toBe(400);
    expect(await crm.listContacts()).toHaveLength(0);
  });

  test("does not trust a client-supplied actor", async () => {
    const result = await request({
      body: {
        ...prospect,
        actor: "staff:accounts.google.com:999999999"
      }
    });

    expect(result.status).toBe(400);
    expect(await crm.listContacts()).toHaveLength(0);
  });

  test("loads an editable contact by engagement", async () => {
    const created = await request();

    const result = await request({
      method:"GET",
      pathname:
        "/api/staff/prospects/by-engagement/" +
        created.body.engagementId
    });

    expect(result.status).toBe(200);

    expect(result.body).toMatchObject({
      contactId:created.body.contactId,
      name:prospect.name,
      email:prospect.email,
      version:expect.any(String)
    });

    expect(result.body.staffRecording)
      .toBeUndefined();
  });

  test("edits a contact with an explicit version", async () => {
    const created = await request();

    const path =
      "/api/staff/prospects/" +
      created.body.contactId;

    const loaded = await request({
      method:"GET",pathname:path
    });

    const result = await request({
      pathname:path,
      body:{
        name:"Fictional Corrected",
        expectedVersion:loaded.body.version,
        confirmed:true
      }
    });

    expect(result.status).toBe(200);
    expect(result.body.updated).toBe(true);

    const after = await request({
      method:"GET",pathname:path
    });

    expect(after.body.name)
      .toBe("Fictional Corrected");
  });

  test("rejects stale edits", async () => {
    const created = await request();

    const result = await request({
      pathname:
        "/api/staff/prospects/" +
        created.body.contactId,
      body:{
        name:"Fictional Corrected",
        expectedVersion:"stale-version",
        confirmed:true
      }
    });

    expect(result.status).toBe(409);
  });

  test("returns not found for an unknown contact", async () => {
    const result = await request({
      method:"GET",
      pathname:
        "/api/staff/prospects/c_" + "a".repeat(40)
    });

    expect(result.status).toBe(404);
  });

  test("unrelated endpoints are not consumed", async () => {
    const result = await request({
      pathname:"/api/staff/dashboard",
      method:"GET"
    });

    expect(result.handled).toBe(false);
  });
});
