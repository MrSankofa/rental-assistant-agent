"use strict";

const {MemoryStore}=require("./storage");

const {
  createGuardedTask
}=require("./guardedTaskCreation");

const engagementId="e_"+"a".repeat(40);

const task={
  id:"fictional-task-001",
  engagementId,
  status:"pending-approval"
};

async function fixture(){
  const store=new MemoryStore();

  await store.create(
    "engagements",engagementId,{
      id:engagementId,
      stage:"CONTACT_CAPTURED"
    }
  );

  const row=await store.get(
    "engagements",engagementId
  );

  return {store,row};
}

test("task creation advances dependency version",async()=>{
  const {store,row}=await fixture();

  expect(await createGuardedTask(
    store,task,row
  )).toBe(true);

  const current=await store.get(
    "engagements",engagementId
  );

  expect(current.version)
    .not.toBe(row.version);

  expect(current.value.dependencyRevision)
    .toBeTruthy();
});

test("archive rejects stale task writer",async()=>{
  const {store,row}=await fixture();

  await store.replace(
    "engagements",engagementId,{
      ...row.value,
      archivedAt:new Date().toISOString()
    },row.version
  );

  expect(await createGuardedTask(
    store,task,row
  )).toBe(false);

  expect(await store.get(
    "tasks",task.id
  )).toBeNull();
});

test("deletion rejects stale task writer",async()=>{
  const {store,row}=await fixture();

  await store.commit([{
    operation:"delete",
    collection:"engagements",
    id:engagementId,
    expectedVersion:row.version
  }]);

  expect(await createGuardedTask(
    store,task,row
  )).toBe(false);

  expect(await store.get(
    "tasks",task.id
  )).toBeNull();
});

test("task creation invalidates stale archive",async()=>{
  const {store,row}=await fixture();

  await createGuardedTask(store,task,row);

  await expect(store.commit([{
    operation:"replace",
    collection:"engagements",
    id:engagementId,
    expectedVersion:row.version,
    value:{
      ...row.value,
      archivedAt:new Date().toISOString()
    }
  }])).rejects.toThrow("Concurrent modification");
});
