"use strict";

const {
  MemoryStore,
  FirestoreStore,
  StoreConflict
}=require("./storage");

async function fixture(){
  const store=new MemoryStore();

  await store.create(
    "contacts","contact-001",{
      id:"contact-001",
      name:"Fictional Contact"
    }
  );

  await store.create(
    "engagements","engagement-001",{
      id:"engagement-001",
      contactId:"contact-001",
      archivedAt:"2026-12-04T12:00:00Z"
    }
  );

  return store;
}

test("atomically deletes dependent documents and preserves audit",async()=>{
  const store=await fixture();

  await store.commit([
    {
      operation:"delete",
      collection:"engagements",
      id:"engagement-001",
      expectedVersion:"1"
    },
    {
      operation:"delete",
      collection:"contacts",
      id:"contact-001",
      expectedVersion:"1"
    },
    {
      operation:"create",
      collection:"audits",
      id:"audit-delete-001",
      value:{
        type:"test-prospect-deleted"
      }
    }
  ]);

  expect(await store.get(
    "contacts","contact-001"
  )).toBeNull();

  expect(await store.get(
    "engagements","engagement-001"
  )).toBeNull();

  expect(await store.get(
    "audits","audit-delete-001"
  )).not.toBeNull();
});

test("stale delete version rolls back the entire batch",async()=>{
  const store=await fixture();

  await expect(store.commit([
    {
      operation:"delete",
      collection:"contacts",
      id:"contact-001",
      expectedVersion:"1"
    },
    {
      operation:"delete",
      collection:"engagements",
      id:"engagement-001",
      expectedVersion:"stale"
    },
    {
      operation:"create",
      collection:"audits",
      id:"audit-delete-002",
      value:{type:"deletion"}
    }
  ])).rejects.toBeInstanceOf(StoreConflict);

  expect(await store.get(
    "contacts","contact-001"
  )).not.toBeNull();

  expect(await store.get(
    "engagements","engagement-001"
  )).not.toBeNull();

  expect(await store.get(
    "audits","audit-delete-002"
  )).toBeNull();
});

test("delete requires a document version",async()=>{
  const store=await fixture();

  await expect(store.commit([{
    operation:"delete",
    collection:"contacts",
    id:"contact-001"
  }])).rejects.toBeInstanceOf(StoreConflict);

  expect(await store.get(
    "contacts","contact-001"
  )).not.toBeNull();
});

test("delete rejects a value payload",async()=>{
  const store=await fixture();

  await expect(store.commit([{
    operation:"delete",
    collection:"contacts",
    id:"contact-001",
    expectedVersion:"1",
    value:{}
  }])).rejects.toThrow("Invalid atomic write");
});

test("cannot delete a missing document",async()=>{
  const store=await fixture();

  await expect(store.commit([{
    operation:"delete",
    collection:"contacts",
    id:"missing-contact",
    expectedVersion:"1"
  }])).rejects.toBeInstanceOf(StoreConflict);
});

test("cannot replace and delete the same document in one batch",async()=>{
  const store=await fixture();

  await expect(store.commit([
    {
      operation:"replace",
      collection:"contacts",
      id:"contact-001",
      expectedVersion:"1",
      value:{name:"Changed"}
    },
    {
      operation:"delete",
      collection:"contacts",
      id:"contact-001",
      expectedVersion:"1"
    }
  ])).rejects.toThrow("Duplicate document");
});

test("concurrent deletion permits only one successful operation",async()=>{
  const store=await fixture();

  const write={
    operation:"delete",
    collection:"contacts",
    id:"contact-001",
    expectedVersion:"1"
  };

  const results=await Promise.allSettled([
    store.commit([write]),
    store.commit([write])
  ]);

  expect(results.filter(
    result=>result.status==="fulfilled"
  )).toHaveLength(1);

  expect(results.filter(
    result=>result.status==="rejected"
  )).toHaveLength(1);
});

test("Firestore encodes atomic deletion with update-time precondition",async()=>{
  const fetchFn=jest.fn(async()=>({
    ok:true,
    status:200,
    json:async()=>({
      writeResults:[{},{}]
    })
  }));

  const store=new FirestoreStore({
    projectId:"altruistic-platform",
    scope:"rental-staging",
    databaseId:"rental-email-staging",
    emulatorHost:"localhost:8080",
    fetchFn
  });

  const version=
    "2026-12-04T12:00:00.123456Z";

  await store.commit([
    {
      operation:"delete",
      collection:"contacts",
      id:"contact-001",
      expectedVersion:version
    },
    {
      operation:"create",
      collection:"audits",
      id:"audit-delete-003",
      value:{type:"deletion"}
    }
  ]);

  expect(fetchFn).toHaveBeenCalledTimes(1);

  const [url,options]=fetchFn.mock.calls[0];

  expect(url).toBe(
    "http://localhost:8080/v1/projects/"+
    "altruistic-platform/databases/"+
    "rental-email-staging/documents:commit"
  );

  expect(options.method).toBe("POST");

  const body=JSON.parse(options.body);

  expect(body.writes[0]).toEqual({
    delete:
      "projects/altruistic-platform/databases/"+
      "rental-email-staging/documents/scopes/"+
      "rental-staging/contacts/contact-001",
    currentDocument:{
      updateTime:version
    }
  });

  expect(body.writes[1].currentDocument)
    .toEqual({exists:false});
});

test("Firestore stale deletion maps to StoreConflict",async()=>{
  const fetchFn=jest.fn(async()=>({
    ok:false,
    status:400,
    json:async()=>({
      error:{
        status:"FAILED_PRECONDITION"
      }
    })
  }));

  const store=new FirestoreStore({
    projectId:"altruistic-platform",
    scope:"rental-staging",
    databaseId:"rental-email-staging",
    emulatorHost:"localhost:8080",
    fetchFn
  });

  await expect(store.commit([{
    operation:"delete",
    collection:"contacts",
    id:"contact-001",
    expectedVersion:
      "2026-12-04T12:00:00.123456Z"
  }])).rejects.toBeInstanceOf(StoreConflict);
});
