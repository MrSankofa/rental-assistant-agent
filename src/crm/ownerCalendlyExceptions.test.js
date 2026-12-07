"use strict";

const {MemoryStore}=require("./storage");

const {
  observeException
}=require("./calendlyExceptions");

const {
  inspectOwnerException,
  resolveOwnerException
}=require("./ownerCalendlyExceptions");

const actor=
  "staff:accounts.google.com:123456789";

const now=new Date(
  "2026-12-06T23:00:00Z"
);

async function fixture(){
  const crm={
    scope:"rental-staging",
    store:new MemoryStore()
  };

  const result=await observeException(
    crm,{
      bookingId:"b_"+"a".repeat(40),
      engagementId:null,
      propertyId:"virginia",
      classification:"undocumented-appointment-purpose",
      action:"staff-review"
    },{
      now,
      runId:"fictional-observation-001"
    }
  );

  const id=result.id;

  const inspection=await inspectOwnerException(
    crm,id,{actor}
  );

  return {
    crm,id,inspection
  };
}

test("private exception inspection returns current version",async()=>{
  const f=await fixture();

  expect(f.inspection).toMatchObject({
    exceptionId:f.id,
    status:"open",
    occurrences:1
  });

  expect(f.inspection.version)
    .toBeDefined();
});

test("unverified staff cannot inspect exception",async()=>{
  const f=await fixture();

  await expect(inspectOwnerException(
    f.crm,f.id,{actor:"anonymous"}
  )).rejects.toMatchObject({
    status:403
  });
});

test("confirmed resolution uses existing audited service",async()=>{
  const f=await fixture();

  const result=await resolveOwnerException(
    f.crm,f.id,{
      expectedVersion:f.inspection.version,
      evidence:"Verified appointment purpose with prospect.",
      confirmed:true
    },{actor,now}
  );

  expect(result.status).toBe("resolved");

  const audits=await f.crm.store.list(
    "audits"
  );

  expect(audits).toHaveLength(1);

  expect(audits[0]).toMatchObject({
    actor,
    type:"calendly-exception-resolved"
  });
});

test("rejects browser-supplied staff identity",async()=>{
  const f=await fixture();

  await expect(resolveOwnerException(
    f.crm,f.id,{
      expectedVersion:f.inspection.version,
      evidence:"Verified appointment purpose.",
      confirmed:true,
      actor
    },{actor,now}
  )).rejects.toMatchObject({
    status:400
  });
});

test("rejects stale exception version",async()=>{
  const f=await fixture();

  await expect(resolveOwnerException(
    f.crm,f.id,{
      expectedVersion:"stale",
      evidence:"Verified appointment purpose.",
      confirmed:true
    },{actor,now}
  )).rejects.toMatchObject({
    status:409
  });
});

test("requires explicit resolution confirmation",async()=>{
  const f=await fixture();

  await expect(resolveOwnerException(
    f.crm,f.id,{
      expectedVersion:f.inspection.version,
      evidence:"Verified appointment purpose.",
      confirmed:false
    },{actor,now}
  )).rejects.toMatchObject({
    status:400
  });
});

test("exception resolution does not create bookings",async()=>{
  const f=await fixture();

  await resolveOwnerException(
    f.crm,f.id,{
      expectedVersion:f.inspection.version,
      evidence:"Verified appointment purpose.",
      confirmed:true
    },{actor,now}
  );

  expect(await f.crm.store.list(
    "bookings"
  )).toHaveLength(0);

  expect(await f.crm.store.list(
    "engagements"
  )).toHaveLength(0);
});
