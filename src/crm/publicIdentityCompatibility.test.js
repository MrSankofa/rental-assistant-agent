"use strict";

const crypto = require("crypto");

const {CRM} = require("./workflows");
const {MemoryStore} = require("./storage");

const {
  createManualProspect
} = require("./manualProspects");

const {editContact} = require("./contactEditing");

const {
  resolvePublicContactId
} = require("./publicIdentityCompatibility");

const {
  offerRealTour
} = require("./publicIntake");

const actor = "staff:accounts.google.com:123456789";

const manual = {
  name: "Fictional Prospect",
  email: "first@example.com",
  phone: "",
  source: "Zillow",
  externalReference: "fictional-public-alpha",
  targetId: "virginia",
  interest: "General inquiry",
  recordingConfirmed: true
};

const legacyId = (scope, value) =>
  "c_" + crypto.createHash("sha256")
    .update(scope + "|" + value)
    .digest("hex").slice(0, 40);

function inquiry(changes = {}) {
  return {
    name: manual.name,
    email: manual.email,
    phone: "",
    domain: "rental",
    targetId: "virginia",
    preferredChannel: "email",
    source: "rental-assistant-live-form",
    interest: "General property question",
    consent: {
      recording: true,
      email: false,
      sms: false
    },
    ...changes
  };
}

describe("Phase 26 public identity compatibility", () => {
  let crm;

  beforeEach(() => {
    crm = new CRM(new MemoryStore(), "rental-live");
  });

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

  test("preserves legacy ID for new inquiries", async () => {
    expect(await resolvePublicContactId(
      crm, inquiry()
    )).toBe(legacyId(crm.scope, manual.email));
  });

  test("preserves existing public intake behavior", async () => {
    const receipt = await crm.intake(inquiry());

    expect(receipt).toMatchObject({
      received: true
    });

    expect(receipt.contactId).toBeUndefined();
    expect(receipt.engagementId).toBeUndefined();

    expect(await crm.listContacts()).toHaveLength(1);
    expect(await crm.listEngagements()).toHaveLength(1);
  });

  test("public inquiry reuses staff-corrected email identity", async () => {
    const first = await createManualProspect(
      crm, manual, {actor}
    );

    await edit(first.contactId, {
      email: "corrected@example.com"
    });

    await crm.intake(inquiry({
      email: "corrected@example.com"
    }));

    expect(await crm.listContacts()).toHaveLength(1);
    expect(await crm.listEngagements()).toHaveLength(1);

    expect(await crm.store.get(
      "contacts", first.contactId
    )).not.toBeNull();
  });

  test("enriched provisional contact is reused", async () => {
    const first = await createManualProspect(
      crm,
      {...manual, email: ""},
      {actor}
    );

    await edit(first.contactId, {
      email: "enriched@example.com"
    });

    await crm.intake(inquiry({
      email: "enriched@example.com"
    }));

    expect(await crm.listContacts()).toHaveLength(1);
    expect(await crm.listEngagements()).toHaveLength(1);

    expect(await crm.store.get(
      "contacts", first.contactId
    )).not.toBeNull();
  });

  test("rejects revoked identity without creating duplicates", async () => {
    const first = await createManualProspect(
      crm, manual, {actor}
    );

    await edit(first.contactId, {
      email: "corrected@example.com"
    });

    await expect(crm.intake(inquiry()))
      .rejects.toHaveProperty("status", 409);

    expect(await crm.listContacts()).toHaveLength(1);
  });

  test("does not upgrade existing contact consent", async () => {
    const first = await createManualProspect(
      crm, manual, {actor}
    );

    await crm.intake(inquiry({
      consent: {
        recording: true,
        email: true,
        sms: false
      }
    }));

    const contact = (
      await crm.store.get("contacts", first.contactId)
    ).value;

    expect(contact.consent).toMatchObject({
      recording: false,
      email: false,
      sms: false
    });
  });

  test("conflicting phone and email require staff review", async () => {
    await createManualProspect(
      crm, manual, {actor}
    );

    await createManualProspect(
      crm,
      {
        ...manual,
        name: "Another Fictional Prospect",
        email: "second@example.com",
        phone: "+13135550100",
        externalReference: "fictional-second"
      },
      {actor}
    );

    await expect(crm.intake(inquiry({
      phone: "+13135550100"
    }))).rejects.toHaveProperty("status", 409);

    expect(await crm.listContacts()).toHaveLength(2);
  });

  test("unknown new contact details are not silently attached", async () => {
    await createManualProspect(
      crm, manual, {actor}
    );

    await expect(crm.intake(inquiry({
      phone: "+13135550100"
    }))).rejects.toHaveProperty("status", 409);
  });

  test("rejects archived contact", async () => {
    const first = await createManualProspect(
      crm, manual, {actor}
    );

    const row = await crm.store.get(
      "contacts", first.contactId
    );

    await crm.store.replace(
      "contacts",
      first.contactId,
      {
        ...row.value,
        archivedAt: new Date().toISOString()
      },
      row.version
    );

    await expect(crm.intake(inquiry()))
      .rejects.toHaveProperty("status", 409);
  });

  test("tour handoff resolves the stable contact ID", async () => {
    const first = await createManualProspect(
      crm,
      {...manual, targetId: "ziegler"},
      {actor}
    );

    await edit(first.contactId, {
      email: "corrected@example.com"
    });

    const request = inquiry({
      email: "corrected@example.com",
      targetId: "ziegler",
      interest: "Tour inquiry"
    });

    await crm.intake(request);

    expect(await offerRealTour(crm, request))
      .toBe(true);

    const engagement = (
      await crm.store.get(
        "engagements", first.engagementId
      )
    ).value;

    expect(engagement.stage).toBe("TOUR_OFFERED");
  });

  test("Detroit inquiry does not open an automatic tour", async () => {
    const request = inquiry({
      interest: "Tour inquiry"
    });

    await crm.intake(request);

    expect(await offerRealTour(crm, request))
      .toBe(false);
  });

  test("public responses never expose private contact IDs", async () => {
    await createManualProspect(
      crm, manual, {actor}
    );

    const receipt = await crm.intake(inquiry());

    expect(Object.keys(receipt).sort()).toEqual([
      "message",
      "received"
    ]);
  });
});
