"use strict";

const {CRM} = require("./workflows");
const {MemoryStore, StoreConflict} = require("./storage");
const {createManualProspect} = require("./manualProspects");
const {resolveIdentity, identityId} =
  require("./contactIdentityRegistry");
const {editContact} = require("./contactEditing");

const actor = "staff:accounts.google.com:123456789";

const input = {
  name: "Fictional Prospect",
  email: "first@example.com",
  phone: "",
  source: "Zillow",
  externalReference: "fictional-contact-edit-alpha",
  targetId: "virginia",
  interest: "General inquiry",
  recordingConfirmed: true
};

describe("Phase 26 contact editing", () => {
  let crm;
  let prospect;

  beforeEach(async () => {
    crm = new CRM(new MemoryStore(), "rental-staging");
    prospect = await createManualProspect(
      crm, input, {actor}
    );
  });

  async function edit(changes, options = {}) {
    const row = await crm.store.get(
      "contacts", prospect.contactId
    );

    return editContact(
      crm,
      prospect.contactId,
      {
        ...changes,
        expectedVersion: row.version,
        confirmed: true
      },
      {actor, ...options}
    );
  }

  test("corrects a name without changing contact identity", async () => {
    const result = await edit({
      name: "Corrected Prospect"
    });

    expect(result.contactId).toBe(prospect.contactId);

    const row = await crm.store.get(
      "contacts", prospect.contactId
    );

    expect(row.value.name).toBe("Corrected Prospect");
  });

  test("preserves existing engagement records", async () => {
    const before = await crm.store.get(
      "engagements", prospect.engagementId
    );

    await edit({
      email: "updated@example.com"
    });

    const after = await crm.store.get(
      "engagements", prospect.engagementId
    );

    expect(after).toEqual(before);
  });

  test("new email resolves to the original contact ID", async () => {
    await edit({
      email: " Updated@Example.com "
    });

    const resolved = await resolveIdentity(crm, {
      type: "email",
      value: "updated@example.com"
    });

    expect(resolved.contactId).toBe(prospect.contactId);
  });

  test("old email identity is revoked", async () => {
    await edit({
      email: "updated@example.com"
    });

    const oldId = identityId(crm.scope, {
      type: "email",
      value: input.email
    });

    const old = await crm.store.get(
      "contactidentities", oldId
    );

    expect(old.value.revokedAt).toBeTruthy();

    await expect(resolveIdentity(crm, {
      type: "email",
      value: input.email
    })).rejects.toHaveProperty("status", 409);
  });

  test("adds an email to a provisional prospect", async () => {
    const provisional = await createManualProspect(
      crm,
      {
        ...input,
        name: "Provisional Prospect",
        email: "",
        externalReference: "fictional-provisional-beta"
      },
      {actor}
    );

    const before = await crm.store.get(
      "contacts", provisional.contactId
    );

    await editContact(
      crm,
      provisional.contactId,
      {
        email: "provisional@example.com",
        expectedVersion: before.version,
        confirmed: true
      },
      {actor}
    );

    const after = await crm.store.get(
      "contacts", provisional.contactId
    );

    expect(after.value.provisional).toBe(false);

    expect(
      (await resolveIdentity(crm, {
        type: "email",
        value: "provisional@example.com"
      })).contactId
    ).toBe(provisional.contactId);
  });

  test("adds a normalized phone number", async () => {
    await edit({
      phone: "+1 (313) 555-0100"
    });

    const result = await resolveIdentity(crm, {
      type: "phone",
      value: "+13135550100"
    });

    expect(result.contactId).toBe(prospect.contactId);
  });

  test("rejects email belonging to another contact", async () => {
    await createManualProspect(
      crm,
      {
        ...input,
        name: "Other Fictional Prospect",
        email: "other@example.com",
        externalReference: "fictional-other"
      },
      {actor}
    );

    await expect(edit({
      email: "other@example.com"
    })).rejects.toHaveProperty("status", 409);
  });

  test("changing an email clears its communication consent", async () => {
    const row = await crm.store.get(
      "contacts", prospect.contactId
    );

    await crm.store.replace(
      "contacts",
      prospect.contactId,
      {
        ...row.value,
        preferredChannel: "email",
        consent: {
          recording: true,
          email: true,
          sms: false
        }
      },
      row.version
    );

    await edit({
      email: "updated@example.com"
    });

    const after = await crm.store.get(
      "contacts", prospect.contactId
    );

    expect(after.value.consent.recording).toBe(true);
    expect(after.value.consent.email).toBe(false);
    expect(after.value.preferredChannel).toBe("none");
  });

  test("name correction preserves existing consent", async () => {
    const row = await crm.store.get(
      "contacts", prospect.contactId
    );

    const consent = {
      recording: true,
      email: true,
      sms: false
    };

    await crm.store.replace(
      "contacts",
      prospect.contactId,
      {...row.value, consent},
      row.version
    );

    await edit({
      name: "Corrected Name"
    });

    const after = await crm.store.get(
      "contacts", prospect.contactId
    );

    expect(after.value.consent).toEqual(consent);
  });

  test("cannot grant consent through contact editing", async () => {
    await expect(edit({
      consent: {
        recording: true,
        email: true
      }
    })).rejects.toHaveProperty("status", 400);
  });

  test("rejects unauthorized actor", async () => {
    await expect(edit({
      name: "Unauthorized Edit"
    }, {actor: "prospect"}))
      .rejects.toHaveProperty("status", 403);
  });

  test("requires explicit staff confirmation", async () => {
    const row = await crm.store.get(
      "contacts", prospect.contactId
    );

    await expect(editContact(
      crm,
      prospect.contactId,
      {
        name: "Unconfirmed Edit",
        expectedVersion: row.version,
        confirmed: false
      },
      {actor}
    )).rejects.toHaveProperty("status", 400);
  });

  test("rejects stale record versions", async () => {
    const old = await crm.store.get(
      "contacts", prospect.contactId
    );

    await edit({
      name: "First Update"
    });

    await expect(editContact(
      crm,
      prospect.contactId,
      {
        name: "Stale Update",
        expectedVersion: old.version,
        confirmed: true
      },
      {actor}
    )).rejects.toHaveProperty("status", 409);
  });

  test("failed atomic commit leaves the contact unchanged", async () => {
    const before = await crm.store.get(
      "contacts", prospect.contactId
    );

    const auditCount = (
      await crm.store.list("audits")
    ).length;

    const spy = jest.spyOn(crm.store, "commit")
      .mockRejectedValueOnce(new StoreConflict());

    await expect(edit({
      email: "failed@example.com"
    })).rejects.toHaveProperty("status", 409);

    spy.mockRestore();

    expect(await crm.store.get(
      "contacts", prospect.contactId
    )).toEqual(before);

    expect(await crm.store.list("audits"))
      .toHaveLength(auditCount);
  });

  test("records staff audit without raw email values", async () => {
    await edit({
      email: "updated@example.com"
    });

    const audit = (
      await crm.store.list("audits")
    ).find(x => x.type === "contact-edited");

    expect(audit).toMatchObject({
      actor,
      entityId: prospect.contactId,
      details: {
        changedFields: ["email"]
      }
    });

    expect(JSON.stringify(audit))
      .not.toContain("updated@example.com");
  });

  test("rejects editing archived contacts", async () => {
    const row = await crm.store.get(
      "contacts", prospect.contactId
    );

    await crm.store.replace(
      "contacts",
      prospect.contactId,
      {
        ...row.value,
        archivedAt: new Date().toISOString()
      },
      row.version
    );

    await expect(edit({
      name: "Archived Edit"
    })).rejects.toHaveProperty("status", 409);
  });
});
