"use strict";

const {CRM} = require("./workflows");
const {MemoryStore, StoreConflict} = require("./storage");
const {createManualProspect} = require("./manualProspects");
const {resolveIdentity} = require("./contactIdentityRegistry");

const actor = "staff:accounts.google.com:123456789";

const publicInput = {
  name: "Fictional Cross Channel",
  email: "crosschannel@example.com",
  phone: "+13135550100",
  preferredChannel: "email",
  domain: "rental",
  targetId: "virginia",
  source: "rental-assistant-live-form",
  interest: "General property question",
  consent: {
    recording: true,
    email: false,
    sms: false
  }
};

const manualInput = {
  name: publicInput.name,
  email: publicInput.email,
  phone: publicInput.phone,
  targetId: publicInput.targetId,
  source: "Zillow",
  interest: "General inquiry",
  externalReference: "fictional-cross-channel",
  recordingConfirmed: true
};

describe("Phase 26 atomic public intake", () => {
  let crm;

  beforeEach(() => {
    crm = new CRM(new MemoryStore(), "rental-live");
  });

  test("public intake registers all contact identities", async () => {
    await crm.intake(publicInput);

    const email = await resolveIdentity(crm, {
      type: "email",
      value: publicInput.email
    });

    const phone = await resolveIdentity(crm, {
      type: "phone",
      value: publicInput.phone
    });

    expect(email.origin).toBe("registry");
    expect(phone.origin).toBe("registry");
    expect(email.contactId).toBe(phone.contactId);
  });

  test("failed public commit leaves no partial records", async () => {
    const spy = jest.spyOn(crm.store, "commit")
      .mockRejectedValue(new StoreConflict());

    try {
      await expect(crm.intake(publicInput))
        .rejects.toHaveProperty("status", 409);
    } finally {
      spy.mockRestore();
    }

    for (const collection of [
      "contacts",
      "contactidentities",
      "engagements",
      "interactions",
      "audits"
    ]) {
      expect(await crm.store.list(collection))
        .toHaveLength(0);
    }
  });

  test("simultaneous public and manual intake converge", async () => {
    await Promise.all([
      crm.intake(publicInput),
      createManualProspect(crm, manualInput, {actor})
    ]);

    expect(await crm.listContacts()).toHaveLength(1);
    expect(await crm.listEngagements()).toHaveLength(1);
  });

  test("simultaneous different email claims cannot share a phone", async () => {
    const outcomes = await Promise.allSettled([
      crm.intake(publicInput),
      crm.intake({
        ...publicInput,
        name: "Another Fictional Person",
        email: "another@example.com"
      })
    ]);

    expect(outcomes.filter(
      x => x.status === "fulfilled"
    )).toHaveLength(1);

    expect(outcomes.filter(
      x => x.status === "rejected"
    )).toHaveLength(1);

    expect(await crm.listContacts()).toHaveLength(1);
  });

  test("concurrent public retries create one contact and engagement", async () => {
    await Promise.all([
      crm.intake(publicInput),
      crm.intake(publicInput),
      crm.intake(publicInput)
    ]);

    expect(await crm.listContacts()).toHaveLength(1);
    expect(await crm.listEngagements()).toHaveLength(1);
    expect(await crm.store.list("audits")).toHaveLength(1);
    expect(await crm.store.list("interactions")).toHaveLength(1);
  });

  test("public intake preserves a later pipeline stage", async () => {
    await crm.intake(publicInput);

    const engagement = (await crm.listEngagements())[0];

    await crm.transition(
      engagement.id,
      {stage: "TOUR_OFFERED"},
      actor
    );

    await crm.intake(publicInput);

    expect((await crm.history(engagement.id)).stage)
      .toBe("TOUR_OFFERED");
  });

  test("public intake cannot modify an archived engagement", async () => {
    await crm.intake(publicInput);

    const engagement = (await crm.listEngagements())[0];

    const row = await crm.store.get(
      "engagements", engagement.id
    );

    await crm.store.replace(
      "engagements",
      engagement.id,
      {
        ...row.value,
        archivedAt: new Date().toISOString()
      },
      row.version
    );

    const before = await crm.store.get(
      "engagements", engagement.id
    );

    await expect(crm.intake({
      ...publicInput,
      interest: "Human follow-up"
    })).rejects.toHaveProperty("status", 409);

    expect(await crm.store.get(
      "engagements", engagement.id
    )).toEqual(before);
  });

  test("public retry preserves a manually created contact's consent", async () => {
    const first = await createManualProspect(
      crm, manualInput, {actor}
    );

    await crm.intake({
      ...publicInput,
      consent: {
        recording: true,
        email: true,
        sms: false
      }
    });

    const row = await crm.store.get(
      "contacts", first.contactId
    );

    expect(row.value.consent.email).toBe(false);
    expect(row.value.consent.recording).toBe(false);
  });

  test("public response contains no internal identifiers", async () => {
    const result = await crm.intake(publicInput);

    expect(Object.keys(result).sort()).toEqual([
      "message", "received"
    ]);
  });

  test("phone-only intake reuses its registered identity", async () => {
    await crm.intake(publicInput);

    await crm.intake({
      ...publicInput,
      email: "",
      preferredChannel: "none"
    });

    expect(await crm.listContacts()).toHaveLength(1);
    expect(await crm.listEngagements()).toHaveLength(1);
  });
});
