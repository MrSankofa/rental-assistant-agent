"use strict";

const {
  MemoryStore,
  FirestoreStore,
  StoreConflict
}=require("./storage");

const {
  COLLECTION,
  ID,
  touchesProtectedDependencies,
  readDependencyRevision
}=require("./dependencyRevision");

const {
  prepareAuthenticationWrites
}=require("./authenticationGenerationWrites");

const contactId="c_"+"a".repeat(40);
const taskId="task_"+"b".repeat(40);
const otherId="task_"+"c".repeat(40);

const taskWrite=(id=taskId)=>({
  operation:"create",
  collection:"tasks",
  id,
  value:{id}
});

const revision=(version,character="a")=>({
  version,
  value:{
    id:ID,
    schemaVersion:1,
    revision:character.repeat(40),
    updatedAt:"2026-12-11T00:00:00.000Z"
  }
});

function memory(){
  return new MemoryStore({
    dependencyCoordination:true
  });
}

function firestore(){
  return new FirestoreStore({
    projectId:"altruistic-platform",
    databaseId:"rental-email-staging",
    scope:"rental-staging",
    emulatorHost:"localhost:8080",
    dependencyCoordination:true,
    fetchFn:jest.fn(async()=>{
      throw Error("Unexpected network request");
    })
  });
}

describe("Dependency mutation classification",()=>{

  test.each(["assertAbsent","assertVersion"])(
    "%s is not a protected mutation",
    operation=>{
      expect(touchesProtectedDependencies([{
        operation,collection:"contacts"
      }])).toBe(false);
    }
  );

  test.each(["create","replace","delete"])(
    "%s is a protected mutation",
    operation=>{
      expect(touchesProtectedDependencies([{
        operation,collection:"contacts"
      }])).toBe(true);
    }
  );

  test("mixed batch still detects protected mutations",()=>{
    expect(touchesProtectedDependencies([
      {
        operation:"assertVersion",
        collection:"contacts"
      },
      taskWrite()
    ])).toBe(true);
  });

  test("unprotected mutation does not coordinate",()=>{
    expect(touchesProtectedDependencies([{
      operation:"create",
      collection:"audits"
    }])).toBe(false);
  });

  test("contact assertion cannot rotate authentication generations",async()=>{
    const store={
      authenticationGenerationCoordination:true,
      scope:"rental-staging",
      get:jest.fn()
    };

    const writes=[{
      operation:"assertVersion",
      collection:"contacts",
      id:contactId,
      expectedVersion:"1"
    }];

    expect(await prepareAuthenticationWrites(
      store,writes,StoreConflict
    )).toEqual(writes);

    expect(store.get).not.toHaveBeenCalled();
  });

});

describe("MemoryStore coordinated contention",()=>{

  test("assertion-only batch does not initialize revision",async()=>{
    const store=memory();

    await store.commit([{
      operation:"assertAbsent",
      collection:"tasks",
      id:taskId
    }]);

    expect(await readDependencyRevision(store)).toBeNull();
  });

  test("version assertion does not advance revision",async()=>{
    const store=memory();

    await store.commit([taskWrite()]);

    const before=await readDependencyRevision(store);
    const row=await store.get("tasks",taskId);

    await store.commit([{
      operation:"assertVersion",
      collection:"tasks",
      id:taskId,
      expectedVersion:row.version
    }]);

    expect(await readDependencyRevision(store)).toEqual(before);
    expect(await store.get("tasks",taskId)).toEqual(row);
  });

  test("failed assertion does not advance revision",async()=>{
    const store=memory();

    await store.commit([taskWrite()]);

    const before=await readDependencyRevision(store);

    await expect(store.commit([{
      operation:"assertVersion",
      collection:"tasks",
      id:taskId,
      expectedVersion:"stale"
    }])).rejects.toBeInstanceOf(StoreConflict);

    expect(await readDependencyRevision(store)).toEqual(before);
  });

  test("concurrent ordinary initialization preserves both writes",async()=>{
    const store=memory();

    await Promise.all([
      store.commit([taskWrite()]),
      store.commit([taskWrite(otherId)])
    ]);

    expect(await store.get("tasks",taskId)).not.toBeNull();
    expect(await store.get("tasks",otherId)).not.toBeNull();

    expect((await readDependencyRevision(store)).version)
      .toBe("2");
  });

  test("concurrent ordinary mutations both survive revision contention",async()=>{
    const store=memory();

    await store.commit([taskWrite()]);

    const thirdId="task_"+"d".repeat(40);

    await Promise.all([
      store.commit([taskWrite(otherId)]),
      store.commit([taskWrite(thirdId)])
    ]);

    expect(await store.get("tasks",otherId)).not.toBeNull();
    expect(await store.get("tasks",thirdId)).not.toBeNull();

    expect((await readDependencyRevision(store)).version)
      .toBe("3");
  });

  test("explicit revision is never silently refreshed",async()=>{
    const store=memory();

    const snapshot=await readDependencyRevision(store);

    const result=await Promise.allSettled([
      store.commit([taskWrite()],{
        expectedDependencyRevision:snapshot
      }),
      store.commit([taskWrite(otherId)],{
        expectedDependencyRevision:snapshot
      })
    ]);

    expect(result.filter(row=>row.status==="fulfilled"))
      .toHaveLength(1);

    expect(result.filter(row=>row.status==="rejected"))
      .toHaveLength(1);
  });

  test("duplicate ordinary create cannot overwrite original record",async()=>{
    const store=memory();

    await store.commit([taskWrite()]);

    const before=await readDependencyRevision(store);
    const attempt=jest.spyOn(store,"commitOnce");

    await expect(store.commit([{
      ...taskWrite(),
      value:{id:taskId,changed:true}
    }])).rejects.toBeInstanceOf(StoreConflict);

    expect(attempt).toHaveBeenCalledTimes(1);

    expect(await store.get("tasks",taskId)).toEqual({
      value:{id:taskId},
      version:"1"
    });

    expect(await readDependencyRevision(store)).toEqual(before);
  });

});

describe("Firestore coordinated contention contract",()=>{

  test("ordinary revision conflict retries original mutation",async()=>{
    const store=firestore();

    store.get=jest.fn()
      .mockResolvedValueOnce(revision("v1"))
      .mockResolvedValueOnce(revision("v2","b"))
      .mockResolvedValueOnce(revision("v2","b"));

    store.request=jest.fn()
      .mockRejectedValueOnce(new StoreConflict())
      .mockResolvedValueOnce({writeResults:[]});

    await store.commit([taskWrite()]);

    expect(store.request).toHaveBeenCalledTimes(2);

    const first=store.request.mock.calls[0][2].writes;
    const second=store.request.mock.calls[1][2].writes;

    expect(first[0]).toEqual(second[0]);

    expect(first[1].currentDocument.updateTime).toBe("v1");
    expect(second[1].currentDocument.updateTime).toBe("v2");
  });

  test("revision initialization conflict can retry",async()=>{
    const store=firestore();

    store.get=jest.fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(revision("v1"))
      .mockResolvedValueOnce(revision("v1"));

    store.request=jest.fn()
      .mockRejectedValueOnce(new StoreConflict())
      .mockResolvedValueOnce({writeResults:[]});

    await store.commit([taskWrite()]);

    expect(store.request).toHaveBeenCalledTimes(2);

    expect(
      store.request.mock.calls[0][2].writes[1].currentDocument
    ).toEqual({exists:false});

    expect(
      store.request.mock.calls[1][2].writes[1].currentDocument
    ).toEqual({updateTime:"v1"});
  });

  test("unchanged revision does not trigger retry",async()=>{
    const store=firestore();

    store.get=jest.fn().mockResolvedValue(revision("v1"));

    store.request=jest.fn()
      .mockRejectedValue(new StoreConflict());

    await expect(store.commit([taskWrite()]))
      .rejects.toBeInstanceOf(StoreConflict);

    expect(store.request).toHaveBeenCalledTimes(1);
  });

  test("explicit dependency precondition never retries",async()=>{
    const store=firestore();
    const snapshot=revision("v1");

    store.get=jest.fn().mockResolvedValue(snapshot);

    store.request=jest.fn()
      .mockRejectedValue(new StoreConflict());

    await expect(store.commit([taskWrite()],{
      expectedDependencyRevision:snapshot
    })).rejects.toBeInstanceOf(StoreConflict);

    expect(store.request).toHaveBeenCalledTimes(1);
    expect(store.get).toHaveBeenCalledTimes(1);
  });

  test("uncertain network outcome is never replayed",async()=>{
    const store=firestore();

    store.get=jest.fn().mockResolvedValue(revision("v1"));

    store.request=jest.fn()
      .mockRejectedValue(Error("Connection lost"));

    await expect(store.commit([taskWrite()]))
      .rejects.toThrow("Connection lost");

    expect(store.request).toHaveBeenCalledTimes(1);
    expect(store.get).toHaveBeenCalledTimes(1);
  });

  test("unexpected missing commit result is not replayed",async()=>{
    const store=firestore();

    store.get=jest.fn().mockResolvedValue(revision("v1"));

    store.request=jest.fn()
      .mockResolvedValue({missing:true});

    await expect(store.commit([taskWrite()]))
      .rejects.toBeInstanceOf(StoreConflict);

    expect(store.request).toHaveBeenCalledTimes(1);
  });

  test("retry is bounded to three attempts",async()=>{
    const store=firestore();

    store.get=jest.fn()
      .mockResolvedValueOnce(revision("v1"))
      .mockResolvedValueOnce(revision("v2","b"))
      .mockResolvedValueOnce(revision("v2","b"))
      .mockResolvedValueOnce(revision("v3","c"))
      .mockResolvedValueOnce(revision("v3","c"));

    store.request=jest.fn()
      .mockRejectedValue(new StoreConflict());

    await expect(store.commit([taskWrite()]))
      .rejects.toBeInstanceOf(StoreConflict);

    expect(store.request).toHaveBeenCalledTimes(3);
  });

  test("retry preserves caller document version",async()=>{
    const store=firestore();

    store.get=jest.fn()
      .mockResolvedValueOnce(revision("v1"))
      .mockResolvedValueOnce(revision("v2","b"))
      .mockResolvedValueOnce(revision("v2","b"));

    store.request=jest.fn()
      .mockRejectedValueOnce(new StoreConflict())
      .mockResolvedValueOnce({writeResults:[]});

    await store.commit([{
      operation:"replace",
      collection:"tasks",
      id:taskId,
      expectedVersion:"original-task-version",
      value:{id:taskId,changed:true}
    }]);

    for(const call of store.request.mock.calls){
      expect(call[2].writes[0].currentDocument)
        .toEqual({updateTime:"original-task-version"});
    }
  });

  test("retry preserves caller absence assertion",async()=>{
    const store=firestore();

    store.get=jest.fn()
      .mockResolvedValueOnce(revision("v1"))
      .mockResolvedValueOnce(revision("v2","b"))
      .mockResolvedValueOnce(revision("v2","b"));

    store.request=jest.fn()
      .mockRejectedValueOnce(new StoreConflict())
      .mockResolvedValueOnce({writeResults:[]});

    await store.commit([
      taskWrite(),
      {
        operation:"assertAbsent",
        collection:"tasks",
        id:otherId
      }
    ]);

    const first=store.request.mock.calls[0][2].writes;
    const second=store.request.mock.calls[1][2].writes;

    expect(first[1]).toEqual(second[1]);

    expect(second[1].currentDocument)
      .toEqual({exists:false});
  });

  test("unprotected commit never reads dependency revision",async()=>{
    const store=firestore();

    store.get=jest.fn();

    store.request=jest.fn()
      .mockRejectedValue(new StoreConflict());

    await expect(store.commit([{
      operation:"create",
      collection:"audits",
      id:"fictional-audit",
      value:{id:"fictional-audit"}
    }])).rejects.toBeInstanceOf(StoreConflict);

    expect(store.get).not.toHaveBeenCalled();
    expect(store.request).toHaveBeenCalledTimes(1);
  });

  test("assertion-only commit contains no revision mutation",async()=>{
    const store=firestore();

    store.get=jest.fn();

    store.request=jest.fn()
      .mockResolvedValue({writeResults:[]});

    await store.commit([{
      operation:"assertVersion",
      collection:"tasks",
      id:taskId,
      expectedVersion:"task-version"
    }]);

    expect(store.get).not.toHaveBeenCalled();

    const writes=store.request.mock.calls[0][2].writes;

    expect(writes).toHaveLength(1);
    expect(writes[0].verify).toBeDefined();
  });

});
