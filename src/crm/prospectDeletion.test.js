"use strict";

const {CRM}=require("./workflows");
const {MemoryStore}=require("./storage");

const {
  createManualProspect
}=require("./manualProspects");

const {
  changeArchiveState
}=require("./prospectArchive");

const {
  inspectDeletion
}=require("./prospectDeletion");

const actor=
  "staff:accounts.google.com:123456789";

async function fixture(
  scope="rental-staging",
  overrides={}
){
  const crm=new CRM(
    new MemoryStore(),scope
  );

  const input={
    name:"Fictional Deletion Test",
    email:"deletion-test@example.test",
    phone:"",
    source:"Facebook Marketplace",
    externalReference:"fictional-deletion-001",
    targetId:"virginia",
    interest:"Tour inquiry",
    notes:"Controlled deletion acceptance",
    recordingConfirmed:true,
    ...overrides
  };

  const lead=await createManualProspect(
    crm,input,{actor}
  );

  async function archive(){
    const row=await crm.store.get(
      "engagements",lead.engagementId
    );

    return changeArchiveState(
      crm,lead.engagementId,{
        action:"archive",
        confirmed:true,
        reason:"Controlled deletion test",
        expectedVersion:row.version
      },{actor}
    );
  }

  async function inspect(options={actor}){
    return inspectDeletion(
      crm,lead.engagementId,options
    );
  }

  async function patch(collection,id,changes){
    const row=await crm.store.get(
      collection,id
    );

    await crm.store.replace(
      collection,id,{
        ...row.value,...changes
      },row.version
    );
  }

  return {
    crm,lead,input,archive,inspect,patch
  };
}

test("archived fictional prospect has eligible preview",async()=>{
  const f=await fixture();

  await f.archive();

  const result=await f.inspect();

  expect(result).toMatchObject({
    verifiedTest:true,
    previewEligible:true,
    executionEnabled:false,
    blockers:[]
  });

  expect(result.counts.contacts).toBe(1);

  expect(result.counts.engagements).toBe(1);

  expect(result.counts.contactidentities)
    .toBeGreaterThan(0);
});

test("active prospect cannot be deleted",async()=>{
  const f=await fixture();

  const result=await f.inspect();

  expect(result.previewEligible).toBe(false);

  expect(result.blockers).toContain(
    "Archive the prospect before deletion"
  );
});

test("production test-like name is not sufficient",async()=>{
  const f=await fixture("rental-live");

  await f.archive();

  const result=await f.inspect();

  expect(result.verifiedTest).toBe(false);

  expect(result.previewEligible).toBe(false);
});

test("genuine-looking staging email is rejected",async()=>{
  const f=await fixture(
    "rental-staging",{
      email:"ordinary@example.com"
    }
  );

  await f.archive();

  expect((await f.inspect()).verifiedTest)
    .toBe(false);
});

test("test-like name without staff attestation is rejected",async()=>{
  const f=await fixture();

  await f.archive();

  await f.patch(
    "contacts",f.lead.contactId,{
      staffRecording:null
    }
  );

  expect((await f.inspect()).verifiedTest)
    .toBe(false);
});

test("contact with communication consent is rejected",async()=>{
  const f=await fixture();

  await f.archive();

  await f.patch(
    "contacts",f.lead.contactId,{
      consent:{
        recording:true,
        email:true,
        sms:false
      }
    }
  );

  expect((await f.inspect()).verifiedTest)
    .toBe(false);
});

test("shared contact prevents deletion",async()=>{
  const f=await fixture();

  await createManualProspect(
    f.crm,{
      ...f.input,
      targetId:"ziegler"
    },{actor}
  );

  await f.archive();

  const result=await f.inspect();

  expect(result.blockers).toContain(
    "Contact is shared by another engagement"
  );
});

test("cancelled manual booking appears in inventory",async()=>{
  const f=await fixture();

  await f.crm.store.create(
    "bookings","fictional-booking-001",{
      id:"fictional-booking-001",
      engagementId:f.lead.engagementId,
      provider:"manual",
      status:"cancelled"
    }
  );

  await f.archive();

  const result=await f.inspect();

  expect(result.counts.bookings).toBe(1);

  expect(result.previewEligible).toBe(true);
});

test("external booking history blocks deletion",async()=>{
  const f=await fixture();

  await f.crm.store.create(
    "bookings","fictional-booking-002",{
      id:"fictional-booking-002",
      engagementId:f.lead.engagementId,
      provider:"calendly",
      status:"cancelled"
    }
  );

  await f.archive();

  expect((await f.inspect()).blockers)
    .toContain(
      "External provider booking history requires review"
    );
});

test("new unresolved booking invalidates preview",async()=>{
  const f=await fixture();

  await f.archive();

  await f.crm.store.create(
    "bookings","fictional-booking-003",{
      id:"fictional-booking-003",
      engagementId:f.lead.engagementId,
      provider:"manual",
      status:"scheduled"
    }
  );

  expect((await f.inspect()).blockers)
    .toContain("Unresolved appointment exists");
});

test("new unresolved task invalidates preview",async()=>{
  const f=await fixture();

  await f.archive();

  await f.crm.store.create(
    "tasks","fictional-task-001",{
      id:"fictional-task-001",
      engagementId:f.lead.engagementId,
      status:"pending-approval"
    }
  );

  expect((await f.inspect()).blockers)
    .toContain("Unresolved task exists");
});

test("closed task with delivery history is blocked",async()=>{
  const f=await fixture();

  await f.archive();

  await f.crm.store.create(
    "tasks","fictional-task-002",{
      id:"fictional-task-002",
      engagementId:f.lead.engagementId,
      status:"completed",
      delivery:{status:"sent"}
    }
  );

  expect((await f.inspect()).blockers)
    .toContain("Delivery history requires review");
});

test.each([
  "returnlinks",
  "prospectsessions",
  "prospectconversations"
])("persistent identity blocks deletion: %s",
  async collection=>{
    const f=await fixture();

    await f.archive();

    await f.crm.store.create(
      collection,"fictional-record-001",{
        id:"fictional-record-001",
        engagementId:f.lead.engagementId
      }
    );

    expect((await f.inspect()).previewEligible)
      .toBe(false);
  }
);

test("audit history is excluded from deletion inventory",async()=>{
  const f=await fixture();

  await f.archive();

  const result=await f.inspect();

  expect(result.counts.audits)
    .toBeUndefined();

  expect(await f.crm.store.list("audits"))
    .not.toHaveLength(0);
});

test("preview changes when a document version changes",async()=>{
  const f=await fixture();

  await f.archive();

  const before=await f.inspect();

  await f.patch(
    "contacts",f.lead.contactId,{
      name:"Fictional Updated Test"
    }
  );

  const after=await f.inspect();

  expect(after.fingerprint)
    .not.toBe(before.fingerprint);
});

test("unchanged preview produces stable fingerprint",async()=>{
  const f=await fixture();

  await f.archive();

  expect((await f.inspect()).fingerprint)
    .toBe((await f.inspect()).fingerprint);
});

test("preview requires verified staff identity",async()=>{
  const f=await fixture();

  await expect(f.inspect({
    actor:"staff"
  })).rejects.toHaveProperty("status",403);
});

test("inspection never writes or deletes records",async()=>{
  const f=await fixture();

  await f.archive();

  const before=JSON.stringify(
    [...f.crm.store.rows.entries()]
  );

  await f.inspect();

  expect(JSON.stringify(
    [...f.crm.store.rows.entries()]
  )).toBe(before);
});
