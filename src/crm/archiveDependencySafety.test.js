"use strict";

const {CRM}=require("./workflows");
const {MemoryStore}=require("./storage");

const {
  issueReturnLink,
  exchangeReturnLink,
  getProspectContext
}=require("./prospectIdentity");

const {
  changeArchiveState,
  inspectArchive
}=require("./prospectArchive");

const {
  inspectDeletion
}=require("./prospectDeletion");

const {
  createManualProspect
}=require("./manualProspects");

const {
  generateFollowupTasks
}=require("./followups");

const actor=
  "staff:accounts.google.com:123456789";

async function fixture(){
  const crm=new CRM(
    new MemoryStore(),"rental-staging"
  );

  const lead=await createManualProspect(crm,{
    name:"Fictional Archive Dependency",
    email:"archive-dependency@example.test",
    phone:"",
    source:"Facebook Marketplace",
    externalReference:"archive-dependency-001",
    targetId:"virginia",
    interest:"Tour inquiry",
    notes:"Controlled archive dependency test",
    recordingConfirmed:true
  },{actor});

  async function archive(){
    const row=await crm.store.get(
      "engagements",lead.engagementId
    );

    return changeArchiveState(
      crm,lead.engagementId,{
        action:"archive",
        confirmed:true,
        expectedVersion:row.version,
        reason:"Controlled archive acceptance"
      },{actor}
    );
  }

  async function issue(){
    return issueReturnLink(crm.store,{
      contactId:lead.contactId,
      engagementId:lead.engagementId,
      email:"archive-dependency@example.test"
    });
  }

  return {crm,lead,archive,issue};
}

test("archived engagement cannot receive new return links",async()=>{
  const f=await fixture();

  await f.archive();

  await expect(f.issue())
    .rejects.toHaveProperty("status",404);
});

test("existing return link cannot be exchanged after archival",async()=>{
  const f=await fixture();

  const link=await f.issue();

  await f.archive();

  await expect(exchangeReturnLink(
    f.crm.store,link.token
  )).rejects.toHaveProperty("status",401);
});

test("existing session cannot access archived engagement",async()=>{
  const f=await fixture();

  const link=await f.issue();

  const session=await exchangeReturnLink(
    f.crm.store,link.token
  );

  await f.archive();

  await expect(getProspectContext(
    f.crm.store,session.sessionToken
  )).rejects.toHaveProperty("status",403);
});

test.each([
  "lease-owner-drafts",
  "lease-owner-draft-approvals"
])("lease dependency blocks archival: %s",
  async collection=>{
    const f=await fixture();

    await f.crm.store.create(
      collection,"fictional-lease-001",{
        engagementId:f.lead.engagementId
      }
    );

    const result=await inspectArchive(
      f.crm,f.lead.engagementId,{actor}
    );

    expect(result.canArchive).toBe(false);

    await expect(f.archive())
      .rejects.toHaveProperty("status",409);
  }
);

test.each([
  "lease-owner-drafts",
  "lease-owner-draft-approvals"
])("lease dependency blocks deletion: %s",
  async collection=>{
    const f=await fixture();

    await f.archive();

    await f.crm.store.create(
      collection,"fictional-lease-002",{
        engagementId:f.lead.engagementId
      }
    );

    const result=await inspectDeletion(
      f.crm,f.lead.engagementId,{actor}
    );

    expect(result.previewEligible).toBe(false);

    expect(result.blockers).toContain(
      "Protected prospect dependency requires review: "+
      collection
    );
  }
);

test.each([
  "reserved",
  "uncertain",
  "processing",
  "unknown"
])("unresolved delivery blocks archival: %s",
  async status=>{
    const f=await fixture();

    await f.crm.store.create(
      "tasks","fictional-task-001",{
        id:"fictional-task-001",
        engagementId:f.lead.engagementId,
        status:"cancelled",
        delivery:{status}
      }
    );

    await expect(f.archive())
      .rejects.toHaveProperty("status",409);
  }
);

test("stale followup snapshot cannot create tasks after archival",async()=>{
  const crm=new CRM(
    new MemoryStore(),"rental-staging"
  );

  const lead=await crm.intake({
    name:"Fictional Consented Archive",
    email:"archive-stale@example.test",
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

  let row=await crm.store.get(
    "engagements",lead.engagementId
  );

  await crm.store.replace(
    "engagements",lead.engagementId,{
      ...row.value,
      updatedAt:"2026-11-01T12:00:00Z"
    },row.version
  );

  const snapshot=await crm.listEngagements();

  row=await crm.store.get(
    "engagements",lead.engagementId
  );

  await crm.store.replace(
    "engagements",lead.engagementId,{
      ...row.value,
      archivedAt:"2026-12-04T12:00:00Z"
    },row.version
  );

  crm.listEngagements=async()=>snapshot;

  const result=await generateFollowupTasks(
    crm,{
      now:new Date("2026-12-04T12:00:00Z")
    }
  );

  expect(result.created).toBe(0);
  expect(result.skipped).toBe(1);

  expect(await crm.store.list("tasks"))
    .toHaveLength(0);
});
