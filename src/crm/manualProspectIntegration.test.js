"use strict";

const {CRM} = require("./workflows");
const {MemoryStore, StoreConflict} = require("./storage");
const {createManualProspect} = require("./manualProspects");
const {editContact} = require("./contactEditing");
const {resolveIdentity} = require("./contactIdentityRegistry");

const actor = "staff:accounts.google.com:123456789";

const baseline = {
  name: "Fictional Prospect",
  email: "first@example.com",
  phone: "",
  source: "Zillow",
  externalReference: "fictional-integration-alpha",
  targetId: "virginia",
  interest: "General inquiry",
  recordingConfirmed: true
};

describe("Phase 26 atomic manual prospect integration", () => {
  let crm;

  beforeEach(() => {
    crm = new CRM(new MemoryStore(), "rental-staging");
  });

  const create = (changes = {}) =>
    createManualProspect(
      crm, {...baseline, ...changes}, {actor}
    );

  async function edit(contactId, changes) {
    const row = await crm.store.get(
      "contacts", contactId
    );

    return editContact(
      crm,
      contactId,
      {
        ...changes,
        expectedVersion: row.version,
        confirmed: true
      },
      {actor}
    );
  }

  test("registers email and external identity together", async () => {
    const result = await create();

    const email = await resolveIdentity(crm, {
      type: "email",
      value: baseline.email
    });

    const external = await resolveIdentity(crm, {
      type: "external",
      source: baseline.source,
      value: baseline.externalReference
    });

    expect(email.contactId).toBe(result.contactId);
    expect(external.contactId).toBe(result.contactId);
    expect(email.origin).toBe("registry");
  });

  test("registers both email and phone identities", async () => {
    const result = await create({
      phone: "+13135550100"
    });

    expect(
      (await resolveIdentity(crm, {
        type: "phone",
        value: "+13135550100"
      })).contactId
    ).toBe(result.contactId);
  });

  test("provisional contact resolves by external reference", async () => {
    const result = await create({email: ""});

    const resolved = await resolveIdentity(crm, {
      type: "external",
      source: baseline.source,
      value: baseline.externalReference
    });

    expect(resolved.contactId).toBe(result.contactId);
  });

  test("reuses original contact after email correction", async () => {
    const first = await create();

    await edit(first.contactId, {
      email: "updated@example.com"
    });

    const second = await create({
      email: "updated@example.com",
      targetId: "ziegler",
      externalReference: "fictional-second-property"
    });

    expect(second.contactId).toBe(first.contactId);

    expect(await crm.listContacts()).toHaveLength(1);
    expect(await crm.listEngagements()).toHaveLength(2);
  });

  test("enriched provisional contact retains its original ID", async () => {
    const first = await create({email: ""});

    await edit(first.contactId, {
      email: "enriched@example.com"
    });

    const second = await create({
      email: "enriched@example.com"
    });

    expect(second.contactId).toBe(first.contactId);
    expect(second.engagementId).toBe(first.engagementId);

    expect(await crm.listContacts()).toHaveLength(1);
  });

  test("rejects revoked email identities", async () => {
    const first = await create();

    await edit(first.contactId, {
      email: "updated@example.com"
    });

    await expect(create())
      .rejects.toHaveProperty("status", 409);

    expect(await crm.listContacts()).toHaveLength(1);
  });

  test("conflicting email and external identities are rejected", async () => {
    await create();

    await create({
      name: "Another Fictional Prospect",
      email: "second@example.com",
      externalReference: "fictional-integration-beta"
    });

    await expect(create({
      email: "second@example.com"
    })).rejects.toHaveProperty("status", 409);

    expect(await crm.listContacts()).toHaveLength(2);
  });

  test("atomic write failure creates no partial records", async () => {
    const spy = jest.spyOn(crm.store, "commit")
      .mockRejectedValue(new StoreConflict());

    try {
      await expect(create())
        .rejects.toHaveProperty("status", 409);
    } finally {
      spy.mockRestore();
    }

    for (const collection of [
      "contacts",
      "engagements",
      "contactidentities",
      "audits"
    ]) {
      expect(await crm.store.list(collection))
        .toHaveLength(0);
    }
  });

  test("concurrent identical requests converge on one prospect", async () => {
    const results = await Promise.all([
      create(),
      create(),
      create()
    ]);

    expect(new Set(
      results.map(x => x.contactId)
    ).size).toBe(1);

    expect(new Set(
      results.map(x => x.engagementId)
    ).size).toBe(1);

    expect(await crm.listContacts()).toHaveLength(1);
    expect(await crm.listEngagements()).toHaveLength(1);
    expect(await crm.store.list("audits")).toHaveLength(1);
  });

  test("concurrent conflicting external claims create one contact", async () => {
    const results = await Promise.allSettled([
      create(),
      create({
        name: "Another Fictional Prospect",
        email: "second@example.com"
      })
    ]);

    expect(results.filter(
      x => x.status === "fulfilled"
    )).toHaveLength(1);

    expect(results.filter(
      x => x.status === "rejected"
    )).toHaveLength(1);

    expect(await crm.listContacts()).toHaveLength(1);
    expect(await crm.listEngagements()).toHaveLength(1);
  });

  test("does not silently overwrite existing contact information", async () => {
    await create();

    await expect(create({
      phone: "+13135550100"
    })).rejects.toHaveProperty("status", 409);
  });

  test("preserves existing prospect consent", async () => {
    const first = await create();

    const row = await crm.store.get(
      "contacts", first.contactId
    );

    const consent = {
      recording: true,
      email: true,
      sms: false
    };

    await crm.store.replace(
      "contacts", first.contactId,
      {...row.value, consent},
      row.version
    );

    await create({
      targetId: "ziegler",
      externalReference: "fictional-new-engagement"
    });

    const after = await crm.store.get(
      "contacts", first.contactId
    );

    expect(after.value.consent).toEqual(consent);
  });

  test("repeat intake preserves existing pipeline stage", async () => {
    const first = await create();

    await crm.transition(
      first.engagementId,
      {stage: "TOUR_OFFERED"},
      actor
    );

    const second = await create();

    expect(second.stage).toBe("TOUR_OFFERED");

    expect(await crm.listEngagements())
      .toHaveLength(1);
  });
});
