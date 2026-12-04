"use strict";

const {CRM}=require("./workflows");

const {
  MemoryStore,
  StoreConflict
}=require("./storage");

const {
  createManualProspect
}=require("./manualProspects");

const {
  changeArchiveState
}=require("./prospectArchive");

const {
  inspectDeletion
}=require("./prospectDeletion");

const {
  executeTestDeletion
}=require("./prospectDeletionExecution");

const actor=
  "staff:accounts.google.com:123456789";

async function fixture(){
  const crm=new CRM(
    new MemoryStore(),"rental-staging"
  );

  const lead=await createManualProspect(crm,{
    name:"Fictional Execution Test",
    email:"deletion-execution@example.test",
    phone:"",
    source:"Facebook Marketplace",
    externalReference:"deletion-execution-001",
    targetId:"virginia",
    interest:"Tour inquiry",
    notes:"Controlled deletion acceptance",
    recordingConfirmed:true
  },{actor});

  const row=await crm.store.get(
    "engagements",lead.engagementId
  );

  await changeArchiveState(
    crm,lead.engagementId,{
      action:"archive",
      confirmed:true,
      expectedVersion:row.version,
      reason:"Controlled deletion acceptance"
    },{actor}
  );

  const preview=await inspectDeletion(
    crm,lead.engagementId,{actor}
  );

  const input={
    confirmed:true,
    confirmationText:"DELETE TEST PROSPECT",
    fingerprint:preview.fingerprint,
    reason:"Completed fictional acceptance"
  };

  async function execute(
    overrides={},options={actor}
  ){
    return executeTestDeletion(
      crm,lead.engagementId,
      {...input,...overrides},options
    );
  }

  return {
    crm,lead,preview,input,execute
  };
}

test("deletes exact inspected records atomically",async()=>{
  const f=await fixture();

  const result=await f.execute();

  expect(result.deleted).toBe(true);

  expect(result.documentCount)
    .toBe(f.preview.documentCount);

  for(const document of f.preview.documents){
    expect(await f.crm.store.get(
      document.collection,document.id
    )).toBeNull();
  }
});

test("retains previous audit history and deletion audit",async()=>{
  const f=await fixture();

  const before=await f.crm.store.list(
    "audits",100
  );

  const result=await f.execute();

  const after=await f.crm.store.list(
    "audits",100
  );

  expect(after).toHaveLength(before.length+1);

  for(const audit of before){
    expect(after).toContainEqual(audit);
  }

  const deletion=await f.crm.store.get(
    "audits",result.auditId
  );

  expect(deletion.value).toMatchObject({
    type:"test-prospect-deleted",
    actor,
    entityId:f.lead.engagementId
  });

  expect(JSON.stringify(deletion.value))
    .not.toContain(
      "deletion-execution@example.test"
    );
});

test("does not delete unrelated prospect records",async()=>{
  const f=await fixture();

  const other=await createManualProspect(
    f.crm,{
      name:"Fictional Unrelated Prospect",
      email:"unrelated@example.test",
      phone:"",
      source:"Other",
      targetId:"ziegler",
      interest:"Tour inquiry",
      recordingConfirmed:true
    },{actor}
  );

  await f.execute();

  expect(await f.crm.store.get(
    "contacts",other.contactId
  )).not.toBeNull();

  expect(await f.crm.store.get(
    "engagements",other.engagementId
  )).not.toBeNull();
});

test.each([
  {confirmed:false},
  {confirmationText:"DELETE"},
  {reason:""},
  {fingerprint:"invalid"},
  {unexpected:true}
])("rejects invalid confirmation: %j",
  async overrides=>{
    const f=await fixture();

    await expect(f.execute(overrides))
      .rejects.toHaveProperty("status",400);

    expect(await f.crm.store.get(
      "engagements",f.lead.engagementId
    )).not.toBeNull();
  }
);

test("rejects changed contact version",async()=>{
  const f=await fixture();

  const row=await f.crm.store.get(
    "contacts",f.lead.contactId
  );

  await f.crm.store.replace(
    "contacts",f.lead.contactId,{
      ...row.value,
      name:"Fictional Updated Execution Test"
    },row.version
  );

  await expect(f.execute())
    .rejects.toHaveProperty("status",409);
});

test("rejects newly discovered task dependencies",async()=>{
  const f=await fixture();

  await f.crm.store.create(
    "tasks","fictional-execution-task",{
      id:"fictional-execution-task",
      engagementId:f.lead.engagementId,
      status:"pending-approval"
    }
  );

  await expect(f.execute())
    .rejects.toHaveProperty("status",409);
});

test("atomic conflict preserves inspected records",async()=>{
  const f=await fixture();

  f.crm.store.commit=async()=>{
    throw new StoreConflict();
  };

  await expect(f.execute())
    .rejects.toHaveProperty("status",409);

  for(const document of f.preview.documents){
    expect(await f.crm.store.get(
      document.collection,document.id
    )).not.toBeNull();
  }
});

test("production execution remains disabled",async()=>{
  const f=await fixture();

  f.crm.scope="rental-live";

  await expect(f.execute())
    .rejects.toHaveProperty("status",403);
});

test("persistent store execution remains disabled",async()=>{
  const f=await fixture();

  f.crm.store={...f.crm.store};

  await expect(f.execute())
    .rejects.toHaveProperty("status",403);
});

test("unverified actor cannot delete records",async()=>{
  const f=await fixture();

  await expect(f.execute({},{
    actor:"staff"
  })).rejects.toHaveProperty("status",403);
});

test("repeated execution cannot delete unrelated records",async()=>{
  const f=await fixture();

  await f.execute();

  await expect(f.execute())
    .rejects.toHaveProperty("status",404);
});
