"use strict";

const {CRM}=require("./workflows");
const {MemoryStore}=require("./storage");

const {
  inspectEngagement,
  editEngagement
}=require("./engagementEditing");

const {summarizeDashboard}=require("./staff");

const actor="staff:accounts.google.com:123456789";

async function fixture(){
  const crm=new CRM(new MemoryStore(),"rental-live");

  const input={
    name:"Fictional Property Correction",
    email:"property-correction@example.test",
    phone:"",
    preferredChannel:"email",
    domain:"rental",
    targetId:"ziegler",
    source:"website",
    interest:"General property question",
    consent:{
      recording:true,
      email:true,
      sms:false
    }
  };

  await crm.intake(input);

  const [e]=await crm.listEngagements();

  async function edit(patch={}){
    const row=await crm.store.get(
      "engagements",e.id
    );

    return editEngagement(crm,e.id,{
      targetId:"virginia",
      expectedVersion:row.version,
      confirmed:true,
      ...patch
    },{actor});
  }

  return {crm,input,e,edit};
}

test("corrects property without changing contact or consent",async()=>{
  const f=await fixture();

  const before=await f.crm.store.get(
    "contacts",f.e.contactId
  );

  const result=await f.edit();

  const next=await f.crm.history(
    result.engagementId
  );

  expect(next).toMatchObject({
    contactId:f.e.contactId,
    targetId:"virginia",
    stage:"CONTACT_CAPTURED",
    correctedFrom:f.e.id
  });

  const old=await f.crm.history(f.e.id);

  expect(old.stage).toBe("WITHDRAWN");
  expect(old.archivedAt).toBeTruthy();

  const after=await f.crm.store.get(
    "contacts",f.e.contactId
  );

  expect(after.value).toEqual(before.value);

  const dashboard=summarizeDashboard(
    await f.crm.listContacts(),
    await f.crm.listEngagements(),
    []
  );

  expect(dashboard.pipeline).toHaveLength(1);

  expect(dashboard.pipeline[0].property)
    .toBe("virginia");
});

test("future intake for corrected property reuses engagement",async()=>{
  const f=await fixture();

  const result=await f.edit();

  await f.crm.intake({
    ...f.input,targetId:"virginia"
  });

  expect(await f.crm.listEngagements())
    .toHaveLength(2);

  expect(await f.crm.history(
    result.engagementId
  )).toMatchObject({
    targetId:"virginia",
    contactId:f.e.contactId
  });
});

test("ordinary edits preserve engagement identity",async()=>{
  const f=await fixture();

  const result=await f.edit({
    targetId:"ziegler",
    interest:"Interested in a room",
    source:"Phone",
    staffNotes:"Corrected by staff"
  });

  expect(result.engagementId).toBe(f.e.id);

  expect(await f.crm.history(f.e.id))
    .toMatchObject({
      interest:"Interested in a room",
      source:"Phone",
      staffNotes:"Corrected by staff"
    });
});

test("existing destination engagement blocks unsafe merge",async()=>{
  const f=await fixture();

  await f.crm.intake({
    ...f.input,targetId:"virginia"
  });

  await expect(f.edit())
    .rejects.toHaveProperty("status",409);
});

test("scheduled workflow blocks property correction",async()=>{
  const f=await fixture();

  await f.crm.transition(
    f.e.id,{stage:"TOUR_OFFERED"}
  );

  await expect(f.edit())
    .rejects.toHaveProperty("status",409);
});

test.each([
  "bookings",
  "tasks",
  "prospectsessions",
  "returnlinks",
  "lease-owner-drafts"
])("dependency blocks property correction: %s",
  async collection=>{
    const f=await fixture();

    await f.crm.store.create(
      collection,"fictional-dependency",{
        id:"fictional-dependency",
        engagementId:f.e.id
      }
    );

    await expect(f.edit())
      .rejects.toHaveProperty("status",409);
  }
);

test("stale version cannot change property",async()=>{
  const f=await fixture();

  await expect(f.edit({
    expectedVersion:"stale"
  })).rejects.toHaveProperty("status",409);
});

test("arbitrary lifecycle edits are rejected",async()=>{
  const f=await fixture();

  await expect(f.edit({
    stage:"APPROVED"
  })).rejects.toHaveProperty("status",400);
});

test("inspection requires verified staff",async()=>{
  const f=await fixture();

  await expect(inspectEngagement(
    f.crm,f.e.id,{actor:"staff"}
  )).rejects.toHaveProperty("status",403);
});
