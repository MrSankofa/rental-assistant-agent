"use strict";

const {MemoryStore}=require("./storage");
const {CRM}=require("./workflows");

const {
  inspectProgress,
  updateProgress
}=require("./ownerProspectProgress");

const actor="staff:accounts.google.com:123456789";

async function fixture(){
  const crm=new CRM(
    new MemoryStore(),"rental-staging"
  );

  const lead=await crm.intake({
    name:"Fictional Flexible Progress",
    email:"flexible-progress@example.test",
    preferredChannel:"email",
    domain:"rental",
    targetId:"virginia",
    source:"fictional-test",
    interest:"Rental inquiry",
    consent:{
      recording:true,
      email:false,
      sms:false
    }
  },{origin:"staff"});

  const id=lead.engagementId;

  async function run(action,extra={}){
    const row=await crm.store.get(
      "engagements",id
    );

    return updateProgress(
      crm,id,{
        action,
        expectedVersion:row.version,
        confirmed:true,
        reason:"Verified fictional staff operation",
        ...extra
      },{actor}
    );
  }

  return {crm,id,run};
}

const invitation={
  applicationUrl:"https://example.test/application",
  externalDeliveryConfirmed:true
};

test("records direct application invitation without a tour",async()=>{
  const f=await fixture();

  const result=await f.run(
    "application-invited",invitation
  );

  expect(result.stage).toBe("APPLICATION_INVITED");
  expect(result.deliveryEnabled).toBe(false);

  const e=await f.crm.history(f.id);

  expect(e.application).toMatchObject({
    status:"invited",
    deliveryMethod:"external-manual"
  });

  expect(await f.crm.store.list("bookings"))
    .toEqual([]);

  expect(await f.crm.store.list("tasks"))
    .toEqual([]);
});

test("records invitation, receipt and landlord review in sequence",
  async()=>{

  const f=await fixture();

  await f.run("application-invited",invitation);

  await f.run("application-received",{
    submissionReference:"FICTIONAL-APPLICATION-001"
  });

  await f.run("application-review");

  const e=await f.crm.history(f.id);

  expect(e.stage).toBe("UNDER_LANDLORD_REVIEW");

  expect(e.application.status).toBe("under-review");

  expect(e.application.submissionReference)
    .toBe("FICTIONAL-APPLICATION-001");
});

test("requires actual invitation delivery confirmation",async()=>{
  const f=await fixture();

  await expect(
    f.run("application-invited",{
      ...invitation,
      externalDeliveryConfirmed:false
    })
  ).rejects.toHaveProperty("status",403);
});

test("rejects application receipt without an invitation",async()=>{
  const f=await fixture();

  await expect(
    f.run("application-received",{
      submissionReference:"FICTIONAL-APPLICATION-001"
    })
  ).rejects.toHaveProperty("status",409);
});

test("rejects arbitrary approval",async()=>{
  const f=await fixture();

  await expect(
    f.run("APPROVED")
  ).rejects.toHaveProperty("status",409);
});

test("rejects stale engagement versions",async()=>{
  const f=await fixture();

  await expect(
    f.run("application-invited",{
      ...invitation,
      expectedVersion:"stale"
    })
  ).rejects.toHaveProperty("status",409);
});

test("requires verified staff identity",async()=>{
  const f=await fixture();

  await expect(
    inspectProgress(
      f.crm,f.id,{actor:"anonymous"}
    )
  ).rejects.toHaveProperty("status",403);
});

test("records withdrawal and rotates session epoch",async()=>{
  const f=await fixture();

  const before=await f.crm.history(f.id);

  await f.run("withdraw",{
    reason:"Fictional prospect withdrew"
  });

  const after=await f.crm.history(f.id);

  expect(after.stage).toBe("WITHDRAWN");

  expect(after.sessionEpoch)
    .not.toBe(before.sessionEpoch);

  expect(after.withdrawalReason)
    .toBe("Fictional prospect withdrew");
});

test("preserves original history during early correction",async()=>{
  const f=await fixture();

  await f.crm.transition(f.id,{
    stage:"TOUR_OFFERED"
  },"staff");

  await f.run("correct-contact-captured");

  const e=await f.crm.history(f.id);

  expect(e.stage).toBe("CONTACT_CAPTURED");

  expect(e.history.some(
    h=>h.stage==="TOUR_OFFERED"
  )).toBe(true);

  expect(e.history.at(-1)).toMatchObject({
    from:"TOUR_OFFERED",
    stage:"CONTACT_CAPTURED",
    operation:"correct-contact-captured"
  });
});

test("blocks progression while an appointment is active",async()=>{
  const f=await fixture();

  await f.crm.store.create("bookings","booking-fixture",{
    id:"booking-fixture",
    engagementId:f.id,
    provider:"calendly",
    status:"scheduled"
  });

  const record=await inspectProgress(
    f.crm,f.id,{actor}
  );

  expect(record.actions)
    .not.toContain("application-invited");

  expect(record.actions)
    .not.toContain("withdraw");

  await expect(
    f.run("application-invited",invitation)
  ).rejects.toHaveProperty("status",409);
});

test("blocks withdrawal with outstanding tasks",async()=>{
  const f=await fixture();

  await f.crm.store.create("tasks","task-fixture",{
    id:"task-fixture",
    engagementId:f.id,
    status:"pending-approval"
  });

  await expect(
    f.run("withdraw")
  ).rejects.toHaveProperty("status",409);
});

test("rejects correction after application history exists",async()=>{
  const f=await fixture();

  await f.run("application-invited",invitation);

  await expect(
    f.run("correct-contact-captured")
  ).rejects.toHaveProperty("status",409);
});

describe("Structured flexible progression restrictions",()=>{

  const {
    CRM:ProgressCRM
  }=require("./workflows");

  const {
    MemoryStore:ProgressMemoryStore
  }=require("./storage");

  const {
    inspectProgress:inspectFlexibleProgress,
    updateProgress:updateFlexibleProgress
  }=require("./ownerProspectProgress");

  const verifiedActor=
    "staff:accounts.google.com:123456789";

  async function progressFixture(){

    const crm=new ProgressCRM(
      new ProgressMemoryStore(),
      "rental-staging"
    );

    const lead=await crm.intake({
      name:"Fictional Flexible Progress",
      email:"flexible-progress@example.test",
      preferredChannel:"email",
      domain:"rental",
      targetId:"virginia",
      source:"fictional-test",
      interest:"Rental inquiry",
      consent:{
        recording:true,
        email:false,
        sms:false
      }
    },{origin:"staff"});

    return {crm,lead};
  }

  test("completed task with uncertain delivery blocks withdrawal",async()=>{

    const {crm,lead}=await progressFixture();

    await crm.store.create(
      "tasks","fictional-progress-task",{
        id:"fictional-progress-task",
        engagementId:lead.engagementId,
        status:"completed",
        delivery:{
          status:"uncertain"
        }
      }
    );

    const result=await inspectFlexibleProgress(
      crm,lead.engagementId,{
        actor:verifiedActor
      }
    );

    expect(result.actions)
      .not.toContain("withdraw");

    expect(result.restrictions)
      .toEqual(expect.arrayContaining([
        expect.objectContaining({
          code:"OUTSTANDING_WORK",
          resolutionAction:
            "review-outstanding-work"
        })
      ]));

    await expect(updateFlexibleProgress(
      crm,lead.engagementId,{
        action:"withdraw",
        expectedVersion:result.version,
        confirmed:true,
        reason:"Fictional withdrawal"
      },{
        actor:verifiedActor
      }
    )).rejects.toHaveProperty(
      "status",409
    );

    expect(
      (await crm.history(
        lead.engagementId
      )).stage
    ).toBe("CONTACT_CAPTURED");
  });

  test("completed task with accepted delivery permits ordinary withdrawal",async()=>{

    const {crm,lead}=await progressFixture();

    await crm.store.create(
      "tasks","fictional-progress-task",{
        id:"fictional-progress-task",
        engagementId:lead.engagementId,
        status:"completed",
        delivery:{
          status:"accepted"
        }
      }
    );

    const result=await inspectFlexibleProgress(
      crm,lead.engagementId,{
        actor:verifiedActor
      }
    );

    expect(result.actions)
      .toContain("withdraw");

    expect(result.restrictions)
      .toEqual([]);
  });

  test("structured restrictions preserve legacy blocker messages",async()=>{

    const {crm,lead}=await progressFixture();

    await crm.store.create(
      "tasks","fictional-progress-task",{
        id:"fictional-progress-task",
        engagementId:lead.engagementId,
        status:"approved"
      }
    );

    const result=await inspectFlexibleProgress(
      crm,lead.engagementId,{
        actor:verifiedActor
      }
    );

    expect(result.blockers)
      .toEqual(result.restrictions.map(
        restriction=>restriction.message
      ));
  });

});
