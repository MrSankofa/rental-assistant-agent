"use strict";

const {CRM}=require("./workflows");
const {MemoryStore,StoreConflict}=require("./storage");
const {createManualProspect}=require("./manualProspects");
const {inspectArchive}=require("./prospectArchive");

const {
  inspectContactResolution,
  resolveContactWork
}=require("./contactResolution");

const actor="staff:accounts.google.com:123456789";
const now=new Date("2026-12-09T15:00:00Z");
const due="2026-12-14T14:00:00.000Z";

async function fixture(){
  const crm=new CRM(new MemoryStore(),"rental-staging");

  const lead=await createManualProspect(crm,{
    name:"Fictional Contact Resolution",
    email:"contact-resolution@example.test",
    phone:"",
    source:"Facebook Marketplace",
    externalReference:"phase29-fictional-contact",
    targetId:"virginia",
    interest:"Rental inquiry",
    notes:"Controlled resolution fixture",
    recordingConfirmed:true
  },{actor});

  const task={
    id:"fictional-followup-001",
    engagementId:lead.engagementId,
    engagementStage:"CONTACT_CAPTURED",
    owner:"staff",
    source:"scheduler",
    policyVersion:"rental-followup-v1",
    messagePurpose:"routine-rental-followup",
    status:"pending-approval",
    approved:false,
    summary:"Review new inquiry"
  };

  await crm.store.create("tasks",task.id,task);

  async function resolve(overrides={}){
    const inspection=await inspectContactResolution(
      crm,lead.engagementId,{actor}
    );

    return resolveContactWork(
      crm,lead.engagementId,{
        action:"complete",
        disposition:"defer",
        reason:"Called prospect; no response",
        deferredUntil:due,
        confirmed:true,
        expectedVersion:inspection.version,
        tasks:inspection.tasks
          .filter(t=>t.resolvable)
          .map(t=>({
            id:t.id,
            expectedVersion:t.version
          })),
        ...overrides
      },{actor,now}
    );
  }

  return {
    crm,lead,task,resolve,
    engagement:()=>crm.store.get(
      "engagements",lead.engagementId
    ),
    taskRow:()=>crm.store.get("tasks",task.id)
  };
}

test("inspection exposes eligible task and version",async()=>{
  const f=await fixture();

  const result=await inspectContactResolution(
    f.crm,f.lead.engagementId,{actor}
  );

  expect(result.tasks).toContainEqual(
    expect.objectContaining({
      id:f.task.id,
      resolvable:true,
      status:"pending-approval",
      version:expect.any(String)
    })
  );
});

test("completes contact task and defers atomically",async()=>{
  const f=await fixture();

  await f.resolve();

  const e=(await f.engagement()).value;
  const t=(await f.taskRow()).value;

  expect(e.stage).toBe("CONTACT_CAPTURED");
  expect(e.deferredUntil).toBe(due);
  expect(e.archivedAt).toBeFalsy();
  expect(t.status).toBe("completed");
  expect(t.resolutionReason)
    .toBe("Called prospect; no response");

  expect(await f.crm.store.list("audits",100))
    .toContainEqual(expect.objectContaining({
      type:"contact-work-resolved"
    }));
});

test.each(["complete","cancel"])(
  "%s and archive preserves original lifecycle",
  async action=>{
    const f=await fixture();

    const before=(await f.engagement()).value;

    const inspection=await inspectContactResolution(
      f.crm,f.lead.engagementId,{actor}
    );

    await resolveContactWork(
      f.crm,f.lead.engagementId,{
        action,
        disposition:"archive",
        reason:"Contact work no longer needed",
        confirmed:true,
        expectedVersion:inspection.version,
        tasks:inspection.tasks.map(t=>({
          id:t.id,expectedVersion:t.version
        }))
      },{actor,now}
    );

    const e=(await f.engagement()).value;
    const t=(await f.taskRow()).value;

    expect(e.stage).toBe("CONTACT_CAPTURED");
    expect(e.archivedAt).toBe(now.toISOString());
    expect(e.deferredUntil).toBeNull();
    expect(e.sessionEpoch).not.toBe(before.sessionEpoch);
    expect(t.status).toBe(
      action==="complete"?"completed":"cancelled"
    );

    expect((await inspectArchive(
      f.crm,f.lead.engagementId,{actor}
    )).canRestore).toBe(true);
  }
);

test("supports contact review without a generated task",async()=>{
  const f=await fixture();

  const row=await f.taskRow();

  await f.crm.store.replace(
    "tasks",f.task.id,{
      ...row.value,status:"completed"
    },row.version
  );

  await f.resolve();

  expect((await f.engagement()).value.deferredUntil)
    .toBe(due);
});

test.each(["reserved","uncertain","processing","unknown"])(
  "preserves protected delivery: %s",
  async status=>{
    const f=await fixture();
    const row=await f.taskRow();

    await f.crm.store.replace(
      "tasks",f.task.id,{
        ...row.value,delivery:{status}
      },row.version
    );

    await expect(f.resolve())
      .rejects.toHaveProperty("status",409);

    expect((await f.taskRow()).value.delivery.status)
      .toBe(status);

    expect((await f.engagement()).value.deferredUntil)
      .toBeFalsy();
  }
);

test("cannot resolve an unrelated task",async()=>{
  const f=await fixture();

  await expect(f.resolve({
    tasks:[{
      id:"unrelated-task-001",
      expectedVersion:"1"
    }]
  })).rejects.toHaveProperty("status",409);
});

test("stale task versions prevent entire operation",async()=>{
  const f=await fixture();

  await expect(f.resolve({
    tasks:[{
      id:f.task.id,
      expectedVersion:"stale"
    }]
  })).rejects.toHaveProperty("status",409);

  expect((await f.taskRow()).value.status)
    .toBe("pending-approval");

  expect((await f.engagement()).value.deferredUntil)
    .toBeFalsy();
});

test("stale engagement version prevents operation",async()=>{
  const f=await fixture();

  await expect(f.resolve({
    expectedVersion:"stale"
  })).rejects.toHaveProperty("status",409);
});

test("atomic conflict leaves all records unchanged",async()=>{
  const f=await fixture();

  f.crm.store.commit=async()=>{
    throw new StoreConflict();
  };

  await expect(f.resolve())
    .rejects.toHaveProperty("status",409);

  expect((await f.taskRow()).value.status)
    .toBe("pending-approval");

  expect((await f.engagement()).value.deferredUntil)
    .toBeFalsy();
});

test("unresolved booking prevents contact disposition",async()=>{
  const f=await fixture();

  await f.crm.store.create(
    "bookings","fictional-booking-001",{
      id:"fictional-booking-001",
      engagementId:f.lead.engagementId,
      status:"scheduled"
    }
  );

  await expect(f.resolve())
    .rejects.toHaveProperty("status",409);
});

test("application work cannot be silently resolved",async()=>{
  const f=await fixture();

  await f.crm.store.create(
    "tasks","fictional-application-001",{
      id:"fictional-application-001",
      engagementId:f.lead.engagementId,
      status:"pending-approval",
      messagePurpose:"application-delivery"
    }
  );

  await expect(f.resolve())
    .rejects.toHaveProperty("status",409);
});

test("protected lease records prevent disposition",async()=>{
  const f=await fixture();

  await f.crm.store.create(
    "lease-owner-drafts","fictional-lease-001",{
      engagementId:f.lead.engagementId
    }
  );

  await expect(f.resolve())
    .rejects.toHaveProperty("status",409);
});

test("requires verified staff identity",async()=>{
  const f=await fixture();

  await expect(inspectContactResolution(
    f.crm,f.lead.engagementId,{actor:"staff"}
  )).rejects.toHaveProperty("status",403);
});
