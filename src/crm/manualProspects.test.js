"use strict";

const {CRM} = require("./workflows");
const {MemoryStore} = require("./storage");
const {routeFollowup} = require("./autonomyPolicy");

const {
  createManualProspect
} = require("./manualProspects");

const actor = "staff:accounts.google.com:123456789";

const baseline = {
  name: "Fictional Prospect",
  email: "fictional@example.com",
  phone: "",
  source: "Zillow",
  externalReference: "fictional-inquiry-alpha",
  targetId: "virginia",
  interest: "General inquiry",
  notes: "Fictional acceptance record",
  recordingConfirmed: true
};

describe("Phase 26A manual prospect creation", () => {
  let crm;

  beforeEach(() => {
    crm = new CRM(new MemoryStore(), "rental-staging");
  });

  test("creates a staff-managed contact and engagement", async () => {
    const result = await createManualProspect(
      crm, baseline, {actor}
    );

    const contact = (
      await crm.store.get("contacts", result.contactId)
    ).value;

    const engagement = (
      await crm.store.get("engagements", result.engagementId)
    ).value;

    expect(contact).toMatchObject({
      name: baseline.name,
      email: baseline.email,
      preferredChannel: "none",
      consent: {
        recording: false,
        email: false,
        sms: false
      }
    });

    expect(engagement).toMatchObject({
      domain: "rental",
      targetId: "virginia",
      contactId: result.contactId,
      source: "Zillow",
      stage: "CONTACT_CAPTURED",
      needsStaffReview: true
    });
  });

  test("accepts a provisional contact without email or phone", async () => {
    const result = await createManualProspect(
      crm,
      {...baseline, email: "", phone: ""},
      {actor}
    );

    const contact = (
      await crm.store.get("contacts", result.contactId)
    ).value;

    expect(contact).toMatchObject({
      name: baseline.name,
      email: "",
      phone: "",
      provisional: true
    });
  });

  test("rejects provisional contact without external reference", async () => {
    await expect(createManualProspect(
      crm,
      {
        ...baseline,
        email: "",
        phone: "",
        externalReference: ""
      },
      {actor}
    )).rejects.toHaveProperty("status", 400);

    expect(await crm.listContacts()).toHaveLength(0);
  });

  test("repeated submission does not create duplicate records", async () => {
    const first = await createManualProspect(
      crm, baseline, {actor}
    );

    const second = await createManualProspect(
      crm, baseline, {actor}
    );

    expect(second.contactId).toBe(first.contactId);
    expect(second.engagementId).toBe(first.engagementId);

    expect(await crm.listContacts()).toHaveLength(1);
    expect(await crm.listEngagements()).toHaveLength(1);
  });

  test("one contact can have two property engagements", async () => {
    const first = await createManualProspect(
      crm, baseline, {actor}
    );

    const second = await createManualProspect(
      crm,
      {
        ...baseline,
        targetId: "ziegler",
        externalReference: "fictional-inquiry-beta"
      },
      {actor}
    );

    expect(first.contactId).toBe(second.contactId);
    expect(first.engagementId).not.toBe(second.engagementId);

    expect(await crm.listContacts()).toHaveLength(1);
    expect(await crm.listEngagements()).toHaveLength(2);
  });

  test("does not overwrite a conflicting identity", async () => {
    await createManualProspect(crm, baseline, {actor});

    await expect(createManualProspect(
      crm,
      {...baseline, name: "Different Person"},
      {actor}
    )).rejects.toHaveProperty("status", 409);
  });

  test("manual intake does not establish automated email consent", async () => {
    const result = await createManualProspect(
      crm,
      {
        ...baseline,
        targetId: "ziegler",
        consent: {
          recording: true,
          email: true,
          sms: true
        }
      },
      {actor}
    );

    const contact = (
      await crm.store.get("contacts", result.contactId)
    ).value;

    const engagement = (
      await crm.store.get("engagements", result.engagementId)
    ).value;

    expect(contact.consent.email).toBe(false);
    expect(contact.consent.sms).toBe(false);

    expect(routeFollowup(contact, engagement))
      .toBe("staff-review");
  });

  test("requires explicit staff confirmation before recording", async () => {
    await expect(createManualProspect(
      crm,
      {...baseline, recordingConfirmed: false},
      {actor}
    )).rejects.toHaveProperty("status", 400);

    expect(await crm.listContacts()).toHaveLength(0);
  });

  test("rejects unauthorized actor", async () => {
    await expect(createManualProspect(
      crm, baseline, {actor: "prospect"}
    )).rejects.toHaveProperty("status", 403);

    expect(await crm.listContacts()).toHaveLength(0);
  });

  test("rejects unknown rental property", async () => {
    await expect(createManualProspect(
      crm,
      {...baseline, targetId: "unknown-property"},
      {actor}
    )).rejects.toHaveProperty("status", 400);

    expect(await crm.listContacts()).toHaveLength(0);
  });

  test("records an auditable staff intake event", async () => {
    const result = await createManualProspect(
      crm, baseline, {actor}
    );

    const audits = await crm.store.list("audits");

    expect(audits).toEqual(expect.arrayContaining([
      expect.objectContaining({
        actor,
        type: "manual-prospect-created",
        entityId: result.engagementId
      })
    ]));
  });
});
