"use strict";

const {
  MemoryStore,
  StoreConflict
}=require("./storage");

const {
  COLLECTION,
  ID,
  readDependencyRevision
}=require("./dependencyRevision");

const contactId=
  "c_"+"a".repeat(40);

const engagementId=
  "e_"+"b".repeat(40);

const taskId=
  "task_"+"c".repeat(40);

const contact={
  id:contactId,
  email:"fictional@example.test"
};

function coordinatedStore(){

  return new MemoryStore({
    dependencyCoordination:true
  });
}

test("coordination is disabled by default",async()=>{

  const store=new MemoryStore();

  await store.create(
    "contacts",contactId,contact
  );

  expect(
    await readDependencyRevision(store)
  ).toBeNull();
});

test("protected create advances dependency revision",async()=>{

  const store=coordinatedStore();

  expect(await store.create(
    "contacts",contactId,contact
  )).toBe(true);

  const revision=
    await readDependencyRevision(store);

  expect(revision.value.revision)
    .toMatch(/^[a-f0-9]{40}$/);
});

test("protected replace advances dependency revision",async()=>{

  const store=coordinatedStore();

  await store.create(
    "contacts",contactId,contact
  );

  const before=
    await readDependencyRevision(store);

  const row=await store.get(
    "contacts",contactId
  );

  await store.replace(
    "contacts",contactId,{
      ...row.value,
      name:"Fictional Updated Prospect"
    },row.version
  );

  const after=
    await readDependencyRevision(store);

  expect(after.value.revision)
    .not.toBe(before.value.revision);
});

test("protected atomic batch advances revision once",async()=>{

  const store=coordinatedStore();

  await store.commit([
    {
      operation:"create",
      collection:"contacts",
      id:contactId,
      value:contact
    },
    {
      operation:"create",
      collection:"engagements",
      id:engagementId,
      value:{
        id:engagementId,
        contactId
      }
    }
  ]);

  const revision=
    await readDependencyRevision(store);

  expect(revision.version).toBe("1");

  expect(await store.get(
    "contacts",contactId
  )).not.toBeNull();

  expect(await store.get(
    "engagements",engagementId
  )).not.toBeNull();
});

test("failed mutation never advances dependency revision",async()=>{

  const store=coordinatedStore();

  await store.create(
    "contacts",contactId,contact
  );

  const before=
    await readDependencyRevision(store);

  expect(await store.create(
    "contacts",contactId,contact
  )).toBe(false);

  expect(
    await readDependencyRevision(store)
  ).toEqual(before);

  await expect(store.replace(
    "contacts",contactId,contact,
    "stale"
  )).rejects.toBeInstanceOf(
    StoreConflict
  );

  expect(
    await readDependencyRevision(store)
  ).toEqual(before);
});

test("unprotected audit writes do not advance revision",async()=>{

  const store=coordinatedStore();

  await store.create(
    "contacts",contactId,contact
  );

  const before=
    await readDependencyRevision(store);

  await store.create(
    "audits","fictional-audit",{
      id:"fictional-audit"
    }
  );

  expect(
    await readDependencyRevision(store)
  ).toEqual(before);
});

test("stale dependency inspection rejects atomic correction",async()=>{

  const store=coordinatedStore();

  await store.create(
    "contacts",contactId,contact
  );

  const snapshot=
    await readDependencyRevision(store);

  const before=await store.get(
    "contacts",contactId
  );

  // A different writer creates a dependency
  // without directly modifying the contact.

  await store.create(
    "tasks",taskId,{
      id:taskId,
      contactId
    }
  );

  await expect(store.commit([{
    operation:"replace",
    collection:"contacts",
    id:contactId,
    expectedVersion:before.version,
    value:{
      ...before.value,
      email:"replacement@example.test"
    }
  }],{
    expectedDependencyRevision:snapshot
  })).rejects.toBeInstanceOf(
    StoreConflict
  );

  expect(await store.get(
    "contacts",contactId
  )).toEqual(before);
});

test("current dependency revision permits atomic mutation",async()=>{

  const store=coordinatedStore();

  await store.create(
    "contacts",contactId,contact
  );

  const snapshot=
    await readDependencyRevision(store);

  const row=await store.get(
    "contacts",contactId
  );

  await store.commit([{
    operation:"replace",
    collection:"contacts",
    id:contactId,
    expectedVersion:row.version,
    value:{
      ...row.value,
      email:"replacement@example.test"
    }
  }],{
    expectedDependencyRevision:snapshot
  });

  expect((await store.get(
    "contacts",contactId
  )).value.email)
    .toBe("replacement@example.test");

  expect(
    await readDependencyRevision(store)
  ).not.toEqual(snapshot);
});

test("explicit dependency precondition requires coordination",async()=>{

  const store=new MemoryStore();

  await expect(store.commit([{
    operation:"create",
    collection:"contacts",
    id:contactId,
    value:contact
  }],{
    expectedDependencyRevision:null
  })).rejects.toThrow(
    "Dependency coordination is disabled"
  );
});

test("application code cannot overwrite storage-managed revision",async()=>{

  const store=coordinatedStore();

  await expect(store.commit([{
    operation:"create",
    collection:COLLECTION,
    id:ID,
    value:{
      id:ID,
      revision:"invalid"
    }
  }])).rejects.toThrow(
    "Dependency revision is storage-managed"
  );

  expect(await store.get(
    COLLECTION,ID
  )).toBeNull();
});

test("failed coordinated batch cannot partially mutate dependencies",async()=>{

  const store=coordinatedStore();

  await store.create(
    "contacts",contactId,contact
  );

  const before=
    await readDependencyRevision(store);

  await expect(store.commit([
    {
      operation:"create",
      collection:"tasks",
      id:taskId,
      value:{id:taskId}
    },
    {
      operation:"replace",
      collection:"contacts",
      id:contactId,
      expectedVersion:"stale",
      value:contact
    }
  ])).rejects.toBeInstanceOf(
    StoreConflict
  );

  expect(await store.get(
    "tasks",taskId
  )).toBeNull();

  expect(
    await readDependencyRevision(store)
  ).toEqual(before);
});

test("protected deletion advances dependency revision",async()=>{

  const store=coordinatedStore();

  await store.create(
    "contacts",contactId,contact
  );

  const before=
    await readDependencyRevision(store);

  const row=await store.get(
    "contacts",contactId
  );

  await store.commit([{
    operation:"delete",
    collection:"contacts",
    id:contactId,
    expectedVersion:row.version
  }]);

  expect(await store.get(
    "contacts",contactId
  )).toBeNull();

  expect(
    await readDependencyRevision(store)
  ).not.toEqual(before);
});

test("concurrent initialization permits only one matching revision",async()=>{

  const store=coordinatedStore();

  const writes=[
    {
      operation:"create",
      collection:"contacts",
      id:contactId,
      value:contact
    },
    {
      operation:"create",
      collection:"tasks",
      id:taskId,
      value:{id:taskId}
    }
  ];

  const results=
    await Promise.allSettled(
      writes.map(write=>
        store.commit([write],{
          expectedDependencyRevision:null
        })
      )
    );

  expect(results.filter(
    result=>result.status==="fulfilled"
  )).toHaveLength(1);

  expect(results.find(
    result=>result.status==="rejected"
  ).reason).toBeInstanceOf(
    StoreConflict
  );
});
