"use strict";

const {MemoryStore}=require("./storage");
const {CRM}=require("./workflows");

const {
  observeException,
  resolveException,
  listOpenExceptions
}=require("./calendlyExceptions");

const actor="staff:accounts.google.com:123456789";

const now=new Date("2026-12-06T18:00:00Z");
const later=new Date("2026-12-06T19:00:00Z");

function fixture(){
  const crm=new CRM(
    new MemoryStore(),"rental-staging"
  );

  const issue={
    bookingId:"b_"+"a".repeat(40),
    engagementId:"e_"+"a".repeat(40),
    propertyId:"virginia",
    classification:"unmatched-booking",
    action:"staff-review"
  };

  async function observe(extra={}){
    return observeException(crm,issue,{
      runId:"fictional_run_001",
      now,
      ...extra
    });
  }

  async function resolve(id,extra={}){
    const row=await crm.store.get(
      "calendly-exceptions",id
    );

    return resolveException(crm,id,{
      actor,
      expectedVersion:row.version,
      confirmed:true,
      evidence:"Fictional staff verified resolution",
      now:later,
      ...extra
    });
  }

  return {crm,issue,observe,resolve};
}

test("creates one durable exception",async()=>{
  const f=fixture();

  const r=await f.observe();

  expect(r.created).toBe(true);

  const records=await listOpenExceptions(f.crm);

  expect(records).toHaveLength(1);
  expect(records[0].occurrences).toBe(1);
});

test("same run is idempotent",async()=>{
  const f=fixture();

  await f.observe();
  await f.observe();

  expect((await listOpenExceptions(
    f.crm
  ))[0].occurrences).toBe(1);
});

test("separate runs update the same exception",async()=>{
  const f=fixture();

  await f.observe();

  await f.observe({
    runId:"fictional_run_002",
    now:later
  });

  const records=await listOpenExceptions(f.crm);

  expect(records).toHaveLength(1);
  expect(records[0].occurrences).toBe(2);
  expect(records[0].firstDetectedAt)
    .toBe(now.toISOString());
  expect(records[0].lastDetectedAt)
    .toBe(later.toISOString());
});

test("older observation cannot overwrite newer state",async()=>{
  const f=fixture();

  await f.observe({now:later});

  expect(await f.observe({
    runId:"fictional_run_002"
  })).toMatchObject({
    changed:false,
    stale:true
  });

  expect((await listOpenExceptions(
    f.crm
  ))[0].occurrences).toBe(1);
});

test("concurrent identical observations are deduplicated",async()=>{
  const f=fixture();

  const results=await Promise.all([
    f.observe(),f.observe(),f.observe()
  ]);

  expect(results.filter(r=>r.changed))
    .toHaveLength(1);

  expect(await f.crm.store.list(
    "calendly-observations"
  )).toHaveLength(1);
});

test("resolution requires verified staff and evidence",async()=>{
  const f=fixture();

  const r=await f.observe();

  await expect(f.resolve(r.id,{
    actor:"anonymous"
  })).rejects.toHaveProperty("status",400);

  expect(await listOpenExceptions(f.crm))
    .toHaveLength(1);
});

test("stale resolution cannot overwrite an exception",async()=>{
  const f=fixture();

  const r=await f.observe();

  await expect(f.resolve(r.id,{
    expectedVersion:"stale"
  })).rejects.toHaveProperty("status",409);
});

test("explicit resolution persists an atomic audit",async()=>{
  const f=fixture();

  const r=await f.observe();
  await f.resolve(r.id);

  expect(await listOpenExceptions(f.crm))
    .toEqual([]);

  expect(await f.crm.store.list("audits"))
    .toHaveLength(1);

  const row=await f.crm.store.get(
    "calendly-exceptions",r.id
  );

  expect(row.value.resolution.actor).toBe(actor);
});

test("old observation cannot reopen resolved exception",async()=>{
  const f=fixture();

  const r=await f.observe();
  await f.resolve(r.id);

  await f.observe({
    runId:"fictional_run_002",
    now
  });

  expect(await listOpenExceptions(f.crm))
    .toEqual([]);
});

test("recurring problem reopens and preserves resolution",async()=>{
  const f=fixture();

  const r=await f.observe();
  await f.resolve(r.id);

  const reopened=await f.observe({
    runId:"fictional_run_003",
    now:new Date("2026-12-06T20:00:00Z")
  });

  expect(reopened.reopened).toBe(true);

  const records=await listOpenExceptions(f.crm);

  expect(records[0].reopenCount).toBe(1);
  expect(records[0].previousResolution.actor)
    .toBe(actor);
});

test("different classifications have separate records",async()=>{
  const f=fixture();

  await f.observe();

  await observeException(f.crm,{
    ...f.issue,
    classification:"invalid-appointment-time"
  },{
    runId:"fictional_run_001",
    now
  });

  expect(await listOpenExceptions(f.crm))
    .toHaveLength(2);
});

test("refuses incomplete exception inventory",async()=>{
  const f=fixture();

  await f.observe();

  await observeException(f.crm,{
    ...f.issue,
    classification:"provider-email-mismatch"
  },{
    runId:"fictional_run_001",
    now
  });

  await expect(listOpenExceptions(
    f.crm,{limit:1}
  )).rejects.toHaveProperty("status",409);
});

test("observation at resolution timestamp cannot reopen exception",async()=>{
  const f=fixture();

  const r=await f.observe();

  await f.resolve(r.id);

  expect(await f.observe({
    runId:"fictional_same_time_run",
    now:later
  })).toMatchObject({
    changed:false,
    stale:true
  });

  expect(await listOpenExceptions(f.crm))
    .toEqual([]);
});
