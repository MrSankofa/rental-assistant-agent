"use strict";

const {
  MemoryStore,
  FirestoreStore,
  StoreConflict
} = require("./storage");

const create = (collection, id, value) => ({
  operation: "create",
  collection,
  id,
  value
});

const replace = (
  collection, id, value, expectedVersion
) => ({
  operation: "replace",
  collection,
  id,
  value,
  expectedVersion
});

describe("Phase 26 atomic storage", () => {
  let store;

  beforeEach(() => {
    store = new MemoryStore();
  });

  test("creates multiple records atomically", async () => {
    await store.commit([
      create("contacts", "contact_alpha", {name: "Example"}),
      create("engagements", "engagement_alpha", {
        contactId: "contact_alpha"
      })
    ]);

    expect(await store.get("contacts", "contact_alpha"))
      .not.toBeNull();

    expect(await store.get("engagements", "engagement_alpha"))
      .not.toBeNull();
  });

  test("duplicate create rolls back the complete batch", async () => {
    await store.create(
      "contacts", "contact_alpha", {name: "Original"}
    );

    await expect(store.commit([
      create("engagements", "engagement_alpha", {}),
      create("contacts", "contact_alpha", {name: "Changed"})
    ])).rejects.toBeInstanceOf(StoreConflict);

    expect(await store.get("engagements", "engagement_alpha"))
      .toBeNull();

    expect(
      (await store.get("contacts", "contact_alpha")).value.name
    ).toBe("Original");
  });

  test("replaces a contact and creates its audit together", async () => {
    await store.create("contacts", "contact_alpha", {
      email: "old@example.com"
    });

    const row = await store.get("contacts", "contact_alpha");

    await store.commit([
      replace("contacts", "contact_alpha", {
        email: "new@example.com"
      }, row.version),
      create("audits", "audit_alpha", {
        type: "contact-edited"
      })
    ]);

    expect(
      (await store.get("contacts", "contact_alpha")).value.email
    ).toBe("new@example.com");

    expect(await store.get("audits", "audit_alpha"))
      .not.toBeNull();
  });

  test("stale versions prevent every write", async () => {
    await store.create(
      "contacts", "contact_alpha", {name: "Original"}
    );

    const row = await store.get("contacts", "contact_alpha");

    await store.replace(
      "contacts", "contact_alpha",
      {name: "Concurrent edit"}, row.version
    );

    await expect(store.commit([
      create("audits", "audit_alpha", {}),
      replace("contacts", "contact_alpha", {
        name: "Stale edit"
      }, row.version)
    ])).rejects.toBeInstanceOf(StoreConflict);

    expect(await store.get("audits", "audit_alpha"))
      .toBeNull();

    expect(
      (await store.get("contacts", "contact_alpha")).value.name
    ).toBe("Concurrent edit");
  });

  test("rejects replacement without a version", async () => {
    await expect(store.commit([
      replace("contacts", "contact_alpha", {}, "")
    ])).rejects.toThrow();
  });

  test("rejects duplicate document operations", async () => {
    await expect(store.commit([
      create("contacts", "contact_alpha", {}),
      create("contacts", "contact_alpha", {})
    ])).rejects.toThrow();

    expect(await store.get("contacts", "contact_alpha"))
      .toBeNull();
  });

  test("rejects invalid operations", async () => {
    await expect(store.commit([{
      operation: "delete",
      collection: "contacts",
      id: "contact_alpha"
    }])).rejects.toThrow();
  });

  test("rejects unsafe document paths", async () => {
    await expect(store.commit([
      create("contacts", "../unsafe", {})
    ])).rejects.toThrow();
  });

  test("concurrent claims allow only one winner", async () => {
    const results = await Promise.allSettled([
      store.commit([
        create("contacts", "contact_alpha", {name: "First"}),
        create("audits", "audit_first", {})
      ]),
      store.commit([
        create("contacts", "contact_alpha", {name: "Second"}),
        create("audits", "audit_second", {})
      ])
    ]);

    expect(results.filter(x => x.status === "fulfilled"))
      .toHaveLength(1);

    expect(results.filter(x => x.status === "rejected"))
      .toHaveLength(1);

    expect(await store.list("audits")).toHaveLength(1);
  });
});

describe("Firestore atomic commit request", () => {
  let store;

  beforeEach(() => {
    store = new FirestoreStore({
      projectId: "altruistic-platform",
      scope: "rental-staging",
      databaseId: "rental-email-staging",
      fetchFn: jest.fn()
    });

    store.request = jest.fn().mockResolvedValue({
      writeResults: [{}, {}],
      commitTime: "2026-12-02T13:00:00Z"
    });
  });

  test("uses the scoped atomic commit endpoint", async () => {
    await store.commit([
      create("contacts", "contact_alpha", {name: "Example"}),
      replace("engagements", "engagement_alpha", {
        stage: "CONTACT_CAPTURED"
      }, "2026-12-02T12:00:00Z")
    ]);

    const [method, url, body] = store.request.mock.calls[0];

    expect(method).toBe("POST");

    expect(url).toBe(
      "https://firestore.googleapis.com/v1/projects/" +
      "altruistic-platform/databases/rental-email-staging/" +
      "documents:commit"
    );

    expect(body.writes).toHaveLength(2);

    expect(body.writes[0]).toMatchObject({
      update: {
        name:
          "projects/altruistic-platform/databases/" +
          "rental-email-staging/documents/scopes/" +
          "rental-staging/contacts/contact_alpha",
        fields: {
          payload: {
            stringValue: JSON.stringify({name: "Example"})
          }
        }
      },
      currentDocument: {exists: false}
    });

    expect(body.writes[1]).toMatchObject({
      currentDocument: {
        updateTime: "2026-12-02T12:00:00Z"
      },
      updateMask: {fieldPaths: ["payload"]}
    });
  });

  test("propagates concurrent modification conflicts", async () => {
    store.request.mockRejectedValue(new StoreConflict());

    await expect(store.commit([
      create("contacts", "contact_alpha", {})
    ])).rejects.toBeInstanceOf(StoreConflict);
  });

  test("rejects invalid batches before contacting Firestore", async () => {
    await expect(store.commit([
      create("contacts", "../unsafe", {})
    ])).rejects.toThrow();

    expect(store.request).not.toHaveBeenCalled();
  });
});

describe("Phase 28 atomic absence assertions",()=>{

  const absent={
    operation:"assertAbsent",
    collection:"bookings",
    id:"booking_alpha"
  };

  test("asserts absence without creating a placeholder",async()=>{

    const store=new MemoryStore();

    await store.commit([
      absent,
      create("audits","audit_alpha",{})
    ]);

    expect(await store.get(
      "bookings","booking_alpha"
    )).toBeNull();

    expect(await store.get(
      "audits","audit_alpha"
    )).not.toBeNull();

  });

  test("existing document rejects every write",async()=>{

    const store=new MemoryStore();

    await store.create(
      "bookings","booking_alpha",{
        state:"existing"
      }
    );

    const before=await store.get(
      "bookings","booking_alpha"
    );

    await expect(store.commit([
      create("audits","audit_alpha",{}),
      absent
    ])).rejects.toBeInstanceOf(StoreConflict);

    expect(await store.get(
      "bookings","booking_alpha"
    )).toEqual(before);

    expect(await store.get(
      "audits","audit_alpha"
    )).toBeNull();

  });

  test("absence assertion rejects payload and version arguments",async()=>{

    const store=new MemoryStore();

    await expect(store.commit([{
      ...absent,value:{}
    }])).rejects.toThrow();

    await expect(store.commit([{
      ...absent,expectedVersion:"1"
    }])).rejects.toThrow();

  });

  test("Firestore uses verified conditional deletion encoding",async()=>{

    const store=new FirestoreStore({
      projectId:"altruistic-platform",
      databaseId:"rental-email-staging",
      scope:"rental-staging",
      fetchFn:jest.fn()
    });

    store.request=jest.fn()
      .mockResolvedValue({});

    await store.commit([
      absent,
      create("audits","audit_alpha",{})
    ]);

    const body=store.request.mock.calls[0][2];

    expect(body.writes[0]).toEqual({
      delete:
        "projects/altruistic-platform/databases/"+
        "rental-email-staging/documents/scopes/"+
        "rental-staging/bookings/booking_alpha",
      currentDocument:{
        exists:false
      }
    });

  });

});
