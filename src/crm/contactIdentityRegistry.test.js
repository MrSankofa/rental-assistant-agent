"use strict";

const {CRM} = require("./workflows");
const {MemoryStore} = require("./storage");
const crypto = require("crypto");

const {
  normalizeIdentity,
  identityId,
  resolveIdentity,
  claimIdentity
} = require("./contactIdentityRegistry");

const actor = "staff:accounts.google.com:123456789";

const legacyId = (scope, value) =>
  "c_" + crypto.createHash("sha256")
    .update(scope + "|" + value)
    .digest("hex").slice(0, 40);

describe("Phase 26 contact identity registry", () => {
  let crm;
  let contactId;

  beforeEach(async () => {
    crm = new CRM(new MemoryStore(), "rental-staging");

    contactId = legacyId(
      crm.scope, "first@example.com"
    );

    await crm.store.create("contacts", contactId, {
      id: contactId,
      name: "Fictional Prospect",
      email: "first@example.com",
      phone: "",
      consent: {
        recording: false,
        email: false,
        sms: false
      }
    });
  });

  test("normalizes email identities", () => {
    expect(normalizeIdentity({
      type: "email",
      value: " First@Example.com "
    })).toEqual({
      type: "email",
      value: "first@example.com"
    });
  });

  test("normalizes phone identities", () => {
    expect(normalizeIdentity({
      type: "phone",
      value: "+1 (313) 555-0100"
    })).toEqual({
      type: "phone",
      value: "+13135550100"
    });
  });

  test("external identities require a source", () => {
    expect(() => normalizeIdentity({
      type: "external",
      value: "conversation-alpha"
    })).toThrow();
  });

  test("external identities are source-specific", () => {
    const a = identityId(crm.scope, {
      type: "external",
      source: "Zillow",
      value: "conversation-alpha"
    });

    const b = identityId(crm.scope, {
      type: "external",
      source: "Other",
      value: "conversation-alpha"
    });

    expect(a).not.toBe(b);
  });

  test("identity keys are scope-specific", () => {
    const identity = {
      type: "email",
      value: "first@example.com"
    };

    expect(identityId("rental-staging", identity))
      .not.toBe(identityId("rental-live", identity));
  });

  test("resolves an existing legacy contact", async () => {
    const result = await resolveIdentity(crm, {
      type: "email",
      value: "FIRST@example.com"
    });

    expect(result).toMatchObject({
      contactId,
      origin: "legacy"
    });
  });

  test("unknown identity returns null", async () => {
    expect(await resolveIdentity(crm, {
      type: "email",
      value: "unknown@example.com"
    })).toBeNull();
  });

  test("claims an identity without changing contact ID", async () => {
    const identity = {
      type: "external",
      source: "Zillow",
      value: "conversation-alpha"
    };

    await claimIdentity(
      crm, identity, contactId, {actor}
    );

    expect(await resolveIdentity(crm, identity))
      .toMatchObject({
        contactId,
        origin: "registry"
      });
  });

  test("repeated claim is idempotent", async () => {
    const identity = {
      type: "email",
      value: "first@example.com"
    };

    await claimIdentity(
      crm, identity, contactId, {actor}
    );

    await claimIdentity(
      crm, identity, contactId, {actor}
    );

    expect(await crm.store.list("contactidentities"))
      .toHaveLength(1);

    expect(await crm.store.list("audits"))
      .toHaveLength(1);
  });

  test("identity already owned by another contact is rejected", async () => {
    const secondId = legacyId(
      crm.scope, "second@example.com"
    );

    await crm.store.create("contacts", secondId, {
      id: secondId,
      name: "Second Fictional Prospect",
      email: "second@example.com"
    });

    await expect(claimIdentity(crm, {
      type: "email",
      value: "first@example.com"
    }, secondId, {actor}))
      .rejects.toHaveProperty("status", 409);
  });

  test("unknown contact cannot claim identity", async () => {
    await expect(claimIdentity(crm, {
      type: "email",
      value: "unknown@example.com"
    }, legacyId(crm.scope, "missing"), {actor}))
      .rejects.toHaveProperty("status", 404);
  });

  test("unauthorized actor cannot claim an identity", async () => {
    await expect(claimIdentity(crm, {
      type: "email",
      value: "first@example.com"
    }, contactId, {actor: "prospect"}))
      .rejects.toHaveProperty("status", 403);
  });

  test("concurrent external claims allow one owner", async () => {
    const secondId = legacyId(
      crm.scope, "second@example.com"
    );

    await crm.store.create("contacts", secondId, {
      id: secondId,
      name: "Second Fictional Prospect",
      email: "second@example.com"
    });

    const identity = {
      type: "external",
      source: "Zillow",
      value: "conversation-race"
    };

    const results = await Promise.allSettled([
      claimIdentity(crm, identity, contactId, {actor}),
      claimIdentity(crm, identity, secondId, {actor})
    ]);

    expect(results.filter(x => x.status === "fulfilled"))
      .toHaveLength(1);

    expect(results.filter(x => x.status === "rejected"))
      .toHaveLength(1);

    expect(await crm.store.list("contactidentities"))
      .toHaveLength(1);
  });

  test("identity claims never modify consent", async () => {
    const before = await crm.store.get(
      "contacts", contactId
    );

    await claimIdentity(crm, {
      type: "external",
      source: "Zillow",
      value: "conversation-alpha"
    }, contactId, {actor});

    const after = await crm.store.get(
      "contacts", contactId
    );

    // Identity claims participate in the contact's
    // atomic version boundary without modifying its data.
    expect(after.value).toEqual(before.value);
    expect(after.value.consent).toEqual(before.value.consent);
    expect(after.version).not.toBe(before.version);
  });
});
