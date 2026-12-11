"use strict";

const {CRM}=require("./workflows");
const {MemoryStore,StoreConflict}=require("./storage");
const {summarizeDashboard}=require("./staff");
const {generateFollowupTasks}=require("./followups");
const {createGuardedTask}=require("./guardedTaskCreation");

const {
  createManualProspect
}=require("./manualProspects");

const {
  inspectContactResolution,
  resolveContactWork,
  returnDeferredProspect
}=require("./contactResolution");

const {
  inspectArchive,
  changeArchiveState
}=require("./prospectArchive");

const {
  authorizeProductionEmail,
  RELEASE
}=require("./productionDeliveryGate");

const actor="staff:accounts.google.com:123456789";

const now=new Date("2026-12-09T15:00:00Z");
const due=new Date("2026-12-14T14:00:00Z");
const later=new Date("2026-12-14T15:00:00Z");

const prospect={
  id:"fictional-engagement-001",
  domain:"rental",
  targetId:"virginia",
  contactId:"fictional-contact-001",
  stage:"CONTACT_CAPTURED",
  updatedAt:now.toISOString(),
  deferredUntil:due.toISOString()
};

const contact={
  id:prospect.contactId,
  name:"Fictional Deferred Prospect"
};

const task={
  id:"fictional-task-001",
  engagementId:prospect.id,
  status:"pending-approval",
  source:"scheduler",
  policyVersion:"rental-followup-v1",
  messagePurpose:"routine-rental-followup"
};

test("dashboard separates deferred inquiries from active workload",()=>{
  const dashboard=summarizeDashboard(
    [contact],[prospect],[task],{now}
  );

  expect(dashboard.pipeline).toHaveLength(0);
  expect(dashboard.deferredProspects).toHaveLength(1);
  expect(dashboard.deferredProspects[0])
    .toMatchObject({
      id:prospect.id,
      stage:"CONTACT_CAPTURED",
      deferredUntil:due.toISOString()
    });

  expect(dashboard.attention.newInquiryCount).toBe(0);
  expect(dashboard.tasks).toHaveLength(0);
});

test("deferred inquiry automatically returns when due",()=>{
  const dashboard=summarizeDashboard(
    [contact],[prospect],[task],{now:due}
  );

  expect(dashboard.pipeline).toHaveLength(1);
  expect(dashboard.deferredProspects).toHaveLength(0);
  expect(dashboard.attention.newInquiryCount).toBe(1);
});

test("tour progression takes priority over an old deferral",()=>{
  const dashboard=summarizeDashboard(
    [contact],
    [{...prospect,stage:"TOUR_SCHEDULED"}],
    [],
    {now}
  );

  expect(dashboard.pipeline).toHaveLength(1);
  expect(dashboard.deferredProspects).toHaveLength(0);
});

test("protected tasks remain visible during deferral",()=>{
  const dashboard=summarizeDashboard(
    [contact],[prospect],
    [{
      ...task,
      status:"delivery-reserved",
      delivery:{status:"reserved"}
    }],
    {now}
  );

  expect(dashboard.pipeline).toHaveLength(1);
  expect(dashboard.tasks).toHaveLength(1);
  expect(dashboard.deferredProspects).toHaveLength(0);
});

test("archived inquiry is not listed as deferred",()=>{
  const dashboard=summarizeDashboard(
    [contact],
    [{
      ...prospect,
      archivedAt:now.toISOString()
    }],
    [task],
    {now}
  );

  expect(dashboard.pipeline).toHaveLength(0);
  expect(dashboard.deferredProspects).toHaveLength(0);
});

test("unrelated operational work remains visible",()=>{
  const dashboard=summarizeDashboard(
    [contact],[prospect],
    [{
      ...task,
      messagePurpose:"application-delivery"
    }],
    {now}
  );

  expect(dashboard.pipeline).toHaveLength(1);
  expect(dashboard.tasks).toHaveLength(1);
});

async function fixture(){
  const crm=new CRM(
    new MemoryStore(),"rental-staging"
  );

  const lead=await crm.intake({
    name:"Fictional Deferred Inquiry",
    email:"deferred@example.test",
    preferredChannel:"email",
    domain:"rental",
    targetId:"virginia",
    source:"fictional",
    consent:{
      recording:true,
      email:true,
      sms:false
    }
  },{origin:"staff"});

  const row=await crm.store.get(
    "engagements",lead.engagementId
  );

  await crm.store.replace(
    "engagements",lead.engagementId,{
      ...row.value,
      updatedAt:now.toISOString(),
      deferredUntil:due.toISOString()
    },row.version
  );

  const engagement=()=>crm.store.get(
    "engagements",lead.engagementId
  );

  return {crm,lead,engagement};
}

test("follow-up generator skips future deferral",async()=>{
  const f=await fixture();

  const result=await generateFollowupTasks(
    f.crm,{now:new Date("2026-12-12T15:00:00Z")}
  );

  expect(result.created).toBe(0);
  expect(await f.crm.store.list("tasks"))
    .toHaveLength(0);
});

test("follow-up becomes eligible at selected return time",async()=>{
  const f=await fixture();

  const result=await generateFollowupTasks(
    f.crm,{now:due}
  );

  expect(result.created).toBe(1);

  const tasks=await f.crm.store.list("tasks");

  expect(tasks).toHaveLength(1);
  expect(tasks[0].dueAt).toBe(due.toISOString());

  await generateFollowupTasks(f.crm,{now:later});

  expect(await f.crm.store.list("tasks"))
    .toHaveLength(1);
});

test("guarded creation rejects deferred routine follow-up",async()=>{
  const f=await fixture();

  const row=await f.engagement();

  const created=await createGuardedTask(
    f.crm.store,
    {...task,engagementId:f.lead.engagementId},
    row,
    {now}
  );

  expect(created).toBe(false);
});

test("production delivery authorization rejects deferred inquiry",()=>{
  expect(authorizeProductionEmail({
    env:RELEASE,
    task:{},
    engagement:prospect,
    contact,
    now
  })).toEqual({
    allowed:false,
    reason:"deferred-prospect"
  });
});

test("manual return preserves stage and clears deferral",async()=>{
  const f=await fixture();
  const row=await f.engagement();

  await returnDeferredProspect(
    f.crm,f.lead.engagementId,{
      expectedVersion:row.version,
      reason:"Prospect responded to my call",
      confirmed:true
    },{actor,now}
  );

  const updated=(await f.engagement()).value;

  expect(updated.stage).toBe("CONTACT_CAPTURED");
  expect(updated.deferredUntil).toBeNull();
  expect(updated.archivedAt).toBeFalsy();
  expect(updated.nextActionAt).toBe(now.toISOString());
});

test("manual return rejects stale version",async()=>{
  const f=await fixture();

  await expect(returnDeferredProspect(
    f.crm,f.lead.engagementId,{
      expectedVersion:"stale",
      reason:"Return inquiry",
      confirmed:true
    },{actor,now}
  )).rejects.toHaveProperty("status",409);
});

test("manual return is atomic on conflict",async()=>{
  const f=await fixture();
  const row=await f.engagement();

  f.crm.store.commit=async()=>{
    throw new StoreConflict();
  };

  await expect(returnDeferredProspect(
    f.crm,f.lead.engagementId,{
      expectedVersion:row.version,
      reason:"Return inquiry",
      confirmed:true
    },{actor,now}
  )).rejects.toHaveProperty("status",409);

  expect((await f.engagement()).value.deferredUntil)
    .toBe(due.toISOString());
});

test("archive and restore clear the previous deferral",async()=>{
  const f=await fixture();

  for(const action of ["archive","restore"]){
    const row=await f.engagement();

    await changeArchiveState(
      f.crm,f.lead.engagementId,{
        action,
        confirmed:true,
        reason:"Controlled workload disposition",
        expectedVersion:row.version
      },{actor,now}
    );

    expect((await f.engagement()).value.deferredUntil)
      .toBeNull();
  }
});

describe("Generalized deferred workload presentation",()=>{

  test.each([
    "CONTACT_CAPTURED",
    "TOUR_OFFERED",
    "TOUR_COMPLETED",
    "TOUR_CANCELLED",
    "NO_SHOW"
  ])("separates deferred %s inquiry from active pipeline",stage=>{

    const dashboard=summarizeDashboard(
      [contact],
      [{...prospect,stage}],
      [],
      {now}
    );

    expect(dashboard.pipeline)
      .toHaveLength(0);

    expect(dashboard.deferredProspects)
      .toHaveLength(1);

    expect(dashboard.deferredProspects[0])
      .toMatchObject({
        id:prospect.id,
        stage,
        deferredUntil:due.toISOString()
      });
  });

  test.each([
    "TOUR_OFFERED",
    "TOUR_COMPLETED",
    "TOUR_CANCELLED",
    "NO_SHOW"
  ])("returns %s inquiry automatically when due",stage=>{

    const dashboard=summarizeDashboard(
      [contact],
      [{...prospect,stage}],
      [],
      {now:due}
    );

    expect(dashboard.pipeline)
      .toHaveLength(1);

    expect(dashboard.deferredProspects)
      .toHaveLength(0);
  });

  test("active appointment takes precedence over deferral",()=>{

    const dashboard=summarizeDashboard(
      [contact],
      [{
        ...prospect,
        stage:"TOUR_OFFERED",
        activeTourBookingId:
          "b_"+"a".repeat(40)
      }],
      [],
      {now}
    );

    expect(dashboard.pipeline)
      .toHaveLength(1);

    expect(dashboard.deferredProspects)
      .toHaveLength(0);
  });

  test("approved work remains visible despite deferral",()=>{

    const dashboard=summarizeDashboard(
      [contact],
      [{
        ...prospect,
        stage:"TOUR_OFFERED"
      }],
      [{
        ...task,
        approved:true
      }],
      {now}
    );

    expect(dashboard.pipeline)
      .toHaveLength(1);

    expect(dashboard.tasks)
      .toHaveLength(1);
  });

  test("uncertain delivery remains visible for a deferred completed tour",()=>{

    const dashboard=summarizeDashboard(
      [contact],
      [{
        ...prospect,
        stage:"TOUR_COMPLETED"
      }],
      [{
        ...task,
        status:"completed",
        delivery:{status:"uncertain"}
      }],
      {now}
    );

    expect(dashboard.pipeline)
      .toHaveLength(1);

    expect(dashboard.tasks)
      .toHaveLength(1);
  });

  test("application progression takes precedence over stale deferral",()=>{

    const dashboard=summarizeDashboard(
      [contact],
      [{
        ...prospect,
        stage:"APPLICATION_INVITED"
      }],
      [],
      {now}
    );

    expect(dashboard.pipeline)
      .toHaveLength(1);

    expect(dashboard.deferredProspects)
      .toHaveLength(0);
  });

  test.each([
    "TOUR_OFFERED",
    "TOUR_COMPLETED",
    "TOUR_CANCELLED",
    "NO_SHOW"
  ])("production delivery refuses deferred %s inquiry",stage=>{

    expect(authorizeProductionEmail({
      env:RELEASE,
      task:{},
      engagement:{
        ...prospect,
        stage
      },
      contact,
      now
    })).toEqual({
      allowed:false,
      reason:"deferred-prospect"
    });
  });

});

describe("Generalized workload delivery clock safety",()=>{

  test.each([
    "CONTACT_CAPTURED",
    "TOUR_OFFERED",
    "TOUR_COMPLETED",
    "TOUR_CANCELLED",
    "NO_SHOW"
  ])(
    "invalid clock fails closed for %s without throwing",
    stage=>{

      expect(authorizeProductionEmail({
        env:RELEASE,
        task:{},
        engagement:{
          ...prospect,
          stage
        },
        contact,
        now:new Date("invalid-clock")
      })).toEqual({
        allowed:false,
        reason:"due-time-invalid"
      });
    }
  );

});
