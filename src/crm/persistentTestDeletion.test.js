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
        permanentDeletionConfirmed:true,
        confirmationText:"DELETE PROSPECT",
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
  )).rejects.toMatchObject({
    status:400,
    message:
      "The confirmation email does not match the selected prospect"
  });

  expect(await f.crm.store.get(
    "contacts",f.lead.contactId
  )).not.toBeNull();

  expect(await f.crm.store.get(
    "engagements",f.lead.engagementId
  )).not.toBeNull();
});

test("explicit permanent deletion attestation is required",async()=>{
  const f=await fixture();

  await expect(f.remove(
    await f.preview(),{
      permanentDeletionConfirmed:false
    }
  )).rejects.toHaveProperty("status",400);
});

test("communication consent alone does not block deletion",async()=>{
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
    .toBe(true);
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

test("ordinary prospect names are eligible for deletion",async()=>{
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
    .toBe(true);
});

test("ordinary public inquiry can be deleted and recreated",async()=>{
  const {
    persistAtomicPublicInquiry
  }=require("./atomicPublicIntake");

  const crm=new CRM(
    new MemoryStore(),"rental-live"
  );

  const input={
    contact:{
      name:"Example Rental Prospect",
      email:"public-reuse@example.test",
      phone:"",
      preferredChannel:"email"
    },
    targetId:"virginia",
    source:"website",
    interest:"General property question",
    consent:{
      recording:true,
      email:true,
      sms:false
    }
  };

  await persistAtomicPublicInquiry(crm,input);

  const [engagement]=await crm.listEngagements();

  const row=await crm.store.get(
    "engagements",engagement.id
  );

  await changeArchiveState(
    crm,engagement.id,{
      action:"archive",
      confirmed:true,
      reason:"Owner requested removal",
      expectedVersion:row.version
    },{actor}
  );

  const preview=await previewPersistentDeletion(
    crm,engagement.id,{actor}
  );

  expect(preview.executionEnabled).toBe(true);

  await deletePersistentTestProspect(
    crm,engagement.id,{
      confirmed:true,
      permanentDeletionConfirmed:true,
      confirmationText:"DELETE PROSPECT",
      email:input.contact.email,
      fingerprint:preview.fingerprint
    },{actor}
  );

  expect(await crm.store.get(
    "contacts",engagement.contactId
  )).toBeNull();

  expect(await crm.store.get(
    "engagements",engagement.id
  )).toBeNull();

  expect(await crm.store.list(
    "contactidentities"
  )).toHaveLength(0);

  await persistAtomicPublicInquiry(crm,input);

  const recreated=await crm.store.get(
    "engagements",engagement.id
  );

  expect(recreated.value.stage)
    .toBe("CONTACT_CAPTURED");

  expect(recreated.value.archivedAt)
    .toBeFalsy();
});

test("shared contact blocks destructive deletion",async()=>{
  const f=await fixture();

  await createManualProspect(
    f.crm,{
      ...f.input,
      targetId:"ziegler"
    },{actor}
  );

  const preview=await f.preview();

  expect(preview.executionEnabled).toBe(false);

  expect(preview.blockers).toContain(
    "Contact is shared by another engagement"
  );

  await expect(f.remove(preview))
    .rejects.toHaveProperty("status",409);
});
