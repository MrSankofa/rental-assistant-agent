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
  previewPersistentDeletion,
  deletePersistentTestProspect
}=require("./persistentTestDeletion");

const actor="staff:accounts.google.com:123456789";

async function fixture(){
  const crm=new CRM(
    new MemoryStore(),"rental-live"
  );

  const input={
    name:"Phase26 Manual Test",
    email:"reusable-test@example.test",
    phone:"",
    source:"Facebook Marketplace",
    externalReference:"reusable-test-001",
    targetId:"virginia",
    interest:"Test inquiry",
    recordingConfirmed:true
  };

  const lead=await createManualProspect(
    crm,input,{actor}
  );

  const row=await crm.store.get(
    "engagements",lead.engagementId
  );

  await changeArchiveState(
    crm,lead.engagementId,{
      action:"archive",
      confirmed:true,
      reason:"Test cleanup",
      expectedVersion:row.version
    },{actor}
  );

  const preview=async()=>
    previewPersistentDeletion(
      crm,lead.engagementId,{actor}
    );

  const remove=async(p,patch={})=>
    deletePersistentTestProspect(
      crm,lead.engagementId,{
        confirmed:true,
        testRecordConfirmed:true,
        confirmationText:"DELETE TEST PROSPECT",
        email:input.email,
        fingerprint:p.fingerprint,
        ...patch
      },{actor}
    );

  return {crm,input,lead,preview,remove};
}

test("deleted test identity can be reused",async()=>{
  const f=await fixture();

  const p=await f.preview();

  expect(p.executionEnabled).toBe(true);

  expect((await f.remove(p)).deleted).toBe(true);

  expect(await f.crm.store.get(
    "contacts",f.lead.contactId
  )).toBeNull();

  for(const doc of p.documents){
    expect(await f.crm.store.get(
      doc.collection,doc.id
    )).toBeNull();
  }

  const next=await createManualProspect(
    f.crm,f.input,{actor}
  );

  expect(next.contactCreated).toBe(true);
  expect(next.engagementCreated).toBe(true);
});

test("incorrect email blocks deletion",async()=>{
  const f=await fixture();

  await expect(f.remove(
    await f.preview(),{
      email:"incorrect@example.test"
    }
  )).rejects.toHaveProperty("status",409);
});

test("explicit test attestation is required",async()=>{
  const f=await fixture();

  await expect(f.remove(
    await f.preview(),{
      testRecordConfirmed:false
    }
  )).rejects.toHaveProperty("status",400);
});

test("communication-consented contacts are protected",async()=>{
  const f=await fixture();

  const row=await f.crm.store.get(
    "contacts",f.lead.contactId
  );

  await f.crm.store.replace(
    "contacts",f.lead.contactId,{
      ...row.value,
      consent:{
        recording:true,
        email:true,
        sms:false
      }
    },row.version
  );

  expect((await f.preview()).executionEnabled)
    .toBe(false);
});

test("automation task dependencies block deletion",async()=>{
  const f=await fixture();

  await f.crm.store.create(
    "tasks","fictional-task-001",{
      id:"fictional-task-001",
      engagementId:f.lead.engagementId,
      status:"cancelled"
    }
  );

  expect((await f.preview()).executionEnabled)
    .toBe(false);
});

test("a non-test contact cannot be deleted",async()=>{
  const f=await fixture();

  const row=await f.crm.store.get(
    "contacts",f.lead.contactId
  );

  await f.crm.store.replace(
    "contacts",f.lead.contactId,{
      ...row.value,
      name:"Ordinary Rental Inquiry"
    },row.version
  );

  expect((await f.preview()).executionEnabled)
    .toBe(false);
});
