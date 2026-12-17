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
  inspectArchive,
  listArchivedProspects,
  changeArchiveState
}=require("./prospectArchive");

const {
  summarizeDashboard
}=require("./staff");

const {
  generateFollowupTasks
}=require("./followups");

const actor="staff:accounts.google.com:123456789";

const now=new Date("2026-12-04T12:00:00Z");

async function fixture(scope="rental-staging"){
  const crm=new CRM(new MemoryStore(),scope);

  async function prospect(targetId="virginia"){
    return createManualProspect(crm,{
      name:"Fictional Archive Prospect",
      email:"archive-test@example.test",
      phone:"",
      source:"Facebook Marketplace",
      externalReference:"fictional-archive-001",
      targetId,
      interest:"Tour inquiry",
      notes:"Fictional archive test",
      recordingConfirmed:true
    },{actor});
  }

  const lead=await prospect();

  async function change(action="archive",overrides={}){
    const row=await crm.store.get(
      "engagements",lead.engagementId
    );

    return changeArchiveState(
      crm,lead.engagementId,{
        action,
        confirmed:true,
        reason:"Fictional archive acceptance",
        expectedVersion:row.version,
        ...overrides
      },{actor,now}
    );
  }

  return {crm,lead,prospect,change};
}

describe.each(["rental-staging","rental-live"])(
  "Archive lifecycle: %s",scope=>{

    test("archives without deleting or changing lifecycle stage",async()=>{
      const f=await fixture(scope);

      const result=await f.change();

      expect(result).toMatchObject({
        archived:true,
        stage:"CONTACT_CAPTURED",
        deliveryEnabled:false
      });

      const e=await f.crm.history(
        f.lead.engagementId
      );

      expect(e.archivedAt).toBe(now.toISOString());

      expect(e.stage).toBe("CONTACT_CAPTURED");

      expect(await f.crm.store.get(
        "contacts",f.lead.contactId
      )).not.toBeNull();
    });

    test("restores the original lifecycle",async()=>{
      const f=await fixture(scope);

      await f.change();

      const result=await f.change("restore");

      expect(result.archived).toBe(false);

      const e=await f.crm.history(
        f.lead.engagementId
      );

      expect(e.archivedAt).toBeNull();
      expect(e.stage).toBe("CONTACT_CAPTURED");

      expect(e.archiveHistory.map(
        item=>item.action
      )).toEqual(["archive","restore"]);
    });

    test("does not archive another property engagement",async()=>{
      const f=await fixture(scope);

      const second=await f.prospect("ziegler");

      expect(second.contactId)
        .toBe(f.lead.contactId);

      await f.change();

      const other=await f.crm.history(
        second.engagementId
      );

      expect(other.archivedAt).toBeFalsy();

      expect(other.stage)
        .toBe("CONTACT_CAPTURED");
    });

    test("lists archived prospects separately",async()=>{
      const f=await fixture(scope);

      await f.change();

      const archived=await listArchivedProspects(
        f.crm,{actor}
      );

      expect(archived).toHaveLength(1);

      expect(archived[0]).toMatchObject({
        engagementId:f.lead.engagementId,
        name:"Fictional Archive Prospect",
        propertyId:"virginia"
      });
    });
  }
);

test("archive and audit are committed together",async()=>{
  const f=await fixture();

  await f.change();

  const audits=await f.crm.store.list(
    "audits",100
  );

  expect(audits).toContainEqual(
    expect.objectContaining({
      type:"prospect-archived",
      actor,
      entityId:f.lead.engagementId
    })
  );
});

test("atomic conflict leaves archive state unchanged",async()=>{
  const f=await fixture();

  f.crm.store.commit=async()=>{
    throw new StoreConflict();
  };

  await expect(f.change())
    .rejects.toHaveProperty("status",409);

  const e=await f.crm.history(
    f.lead.engagementId
  );

  expect(e.archivedAt).toBeFalsy();
});

test("stale versions are rejected",async()=>{
  const f=await fixture();

  await expect(f.change("archive",{
    expectedVersion:"stale-version"
  })).rejects.toHaveProperty("status",409);
});

test("confirmation is required",async()=>{
  const f=await fixture();

  await expect(f.change("archive",{
    confirmed:false
  })).rejects.toHaveProperty("status",400);
});

test("archive requires a verified staff actor",async()=>{
  const f=await fixture();

  await expect(inspectArchive(
    f.crm,f.lead.engagementId,
    {actor:"staff"}
  )).rejects.toHaveProperty("status",403);
});

test("active tours block archival",async()=>{
  const f=await fixture();

  await f.crm.transition(
    f.lead.engagementId,
    {stage:"TOUR_OFFERED"}
  );

  await f.crm.transition(
    f.lead.engagementId,
    {stage:"TOUR_SCHEDULED"}
  );

  await expect(f.change())
    .rejects.toHaveProperty("status",409);
});

test("open booking dependencies block archival",async()=>{
  const f=await fixture();

  await f.crm.store.create(
    "bookings","fictional-booking-001",{
      id:"fictional-booking-001",
      engagementId:f.lead.engagementId,
      status:"pending-review"
    }
  );

  const inspection=await inspectArchive(
    f.crm,f.lead.engagementId,{actor}
  );

  expect(inspection.canArchive).toBe(false);

  await expect(f.change())
    .rejects.toHaveProperty("status",409);
});

test("open tasks block archival",async()=>{
  const f=await fixture();

  await f.crm.createTask({
    engagementId:f.lead.engagementId,
    summary:"Fictional follow-up",
    owner:"staff",
    dueAt:"2026-12-10T18:00:00Z"
  });

  await expect(f.change())
    .rejects.toHaveProperty("status",409);
});

test("closed tasks do not block archival",async()=>{
  const f=await fixture();

  const task=await f.crm.createTask({
    engagementId:f.lead.engagementId,
    summary:"Fictional closed task",
    owner:"staff",
    dueAt:"2026-12-10T18:00:00Z"
  });

  await f.crm.actTask(task.id,"cancel");

  expect((await f.change()).archived)
    .toBe(true);
});

test("archived prospects cannot change workflow stage",async()=>{
  const f=await fixture();

  await f.change();

  await expect(f.crm.transition(
    f.lead.engagementId,
    {stage:"TOUR_OFFERED"}
  )).rejects.toHaveProperty("status",409);
});

test("archived prospects cannot receive new CRM tasks",async()=>{
  const f=await fixture();

  await f.change();

  await expect(f.crm.createTask({
    engagementId:f.lead.engagementId,
    summary:"Should not be created",
    owner:"staff",
    dueAt:"2026-12-10T18:00:00Z"
  })).rejects.toHaveProperty("status",409);
});

test("archived engagements are excluded from active pipeline",async()=>{
  const f=await fixture();

  const second=await f.prospect("ziegler");

  await f.change();

  const dashboard=summarizeDashboard(
    await f.crm.listContacts(),
    await f.crm.listEngagements(),
    [{
      id:"archived-task-001",
      engagementId:f.lead.engagementId,
      status:"cancelled"
    }]
  );

  expect(dashboard.pipeline.map(e=>e.id))
    .toEqual([second.engagementId]);

  expect(dashboard.tasks).toEqual([]);
});

test("restored engagements reappear in pipeline",async()=>{
  const f=await fixture();

  await f.change();
  await f.change("restore");

  const dashboard=summarizeDashboard(
    await f.crm.listContacts(),
    await f.crm.listEngagements(),
    []
  );

  expect(dashboard.pipeline).toHaveLength(1);
});

test("archived inquiries are excluded from followup generation",async()=>{
  const crm=new CRM(
    new MemoryStore(),"rental-staging"
  );

  const lead=await crm.intake({
    name:"Fictional Consented Archive",
    email:"consented-archive@example.test",
    domain:"rental",
    targetId:"virginia",
    preferredChannel:"email",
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
      archivedAt:now.toISOString(),
      updatedAt:"2026-11-01T12:00:00Z"
    },row.version
  );

  const result=await generateFollowupTasks(
    crm,{now}
  );

  expect(result.created).toBe(0);

  expect(await crm.store.list("tasks"))
    .toHaveLength(0);
});

test("application history blocks initial archive operation",async()=>{
  const f=await fixture();

  const row=await f.crm.store.get(
    "engagements",f.lead.engagementId
  );

  await f.crm.store.replace(
    "engagements",f.lead.engagementId,{
      ...row.value,
      application:{status:"received"}
    },row.version
  );

  await expect(f.change())
    .rejects.toHaveProperty("status",409);
});

test("archive does not change contact consent",async()=>{
  const f=await fixture();

  const before=await f.crm.store.get(
    "contacts",f.lead.contactId
  );

  await f.change();
  await f.change("restore");

  const after=await f.crm.store.get(
    "contacts",f.lead.contactId
  );

  expect(after).toEqual(before);
});


describe("Phase 29 withdrawn application archival",()=>{

  async function withdrawnFixture(
    applicationStatus="received",
    scope="rental-staging"
  ){

    const f=await fixture(scope);

    const {
      updateProgress
    }=require("./ownerProspectProgress");

    async function progress(action,details={}){

      const row=await f.crm.store.get(
        "engagements",f.lead.engagementId
      );

      return updateProgress(
        f.crm,f.lead.engagementId,{
          action,
          expectedVersion:row.version,
          confirmed:true,
          reason:"Fictional archive regression",
          ...details
        },{actor,now}
      );
    }

    await progress("application-invited",{
      applicationUrl:"https://example.test/apply",
      externalDeliveryConfirmed:true
    });

    if(applicationStatus!=="invited"){

      await progress("application-received",{
        submissionReference:"FICTIONAL-P29-001"
      });
    }

    if(applicationStatus==="under-review"){

      await progress("application-review");
    }

    await progress("withdraw");

    return f;
  }

  test.each([
    ["rental-staging","invited"],
    ["rental-staging","received"],
    ["rental-staging","under-review"],
    ["rental-live","invited"],
    ["rental-live","received"],
    ["rental-live","under-review"]
  ])(
    "archives withdrawn %s application %s while preserving history",
    async(scope,status)=>{

      const f=await withdrawnFixture(status,scope);

      const original=await f.crm.history(
        f.lead.engagementId
      );

      expect(original.stage).toBe("WITHDRAWN");
      expect(original.application.status).toBe(status);

      const inspection=await inspectArchive(
        f.crm,f.lead.engagementId,{actor}
      );

      expect(inspection.canArchive).toBe(true);

      const archived=await f.change();

      expect(archived.archived).toBe(true);

      const archivedRecord=await f.crm.history(
        f.lead.engagementId
      );

      expect(archivedRecord.stage).toBe("WITHDRAWN");

      expect(archivedRecord.application)
        .toEqual(original.application);

      expect(archivedRecord.history)
        .toEqual(original.history);

      expect(archivedRecord.withdrawnAt)
        .toBe(original.withdrawnAt);

      expect(archivedRecord.withdrawalReason)
        .toBe(original.withdrawalReason);

      const restored=await f.change("restore");

      expect(restored.archived).toBe(false);

      const restoredRecord=await f.crm.history(
        f.lead.engagementId
      );

      expect(restoredRecord.stage).toBe("WITHDRAWN");

      expect(restoredRecord.application)
        .toEqual(original.application);

      expect(restoredRecord.history)
        .toEqual(original.history);
    }
  );

  test.each(["handoff","parallelMoveIn"])(
    "withdrawal does not bypass protected %s",
    async(field)=>{

      const f=await withdrawnFixture();

      const row=await f.crm.store.get(
        "engagements",f.lead.engagementId
      );

      await f.crm.store.replace(
        "engagements",f.lead.engagementId,{
          ...row.value,
          [field]:{status:"active"}
        },row.version
      );

      expect((await inspectArchive(
        f.crm,f.lead.engagementId,{actor}
      )).canArchive).toBe(false);

      await expect(f.change())
        .rejects.toHaveProperty("status",409);
    }
  );

  test.each([
    "lease-owner-drafts",
    "lease-owner-draft-approvals"
  ])(
    "withdrawn application retains protection for %s",
    async(collection)=>{

      const f=await withdrawnFixture();

      await f.crm.store.create(
        collection,"fictional-withdrawn-lease",{
          engagementId:f.lead.engagementId
        }
      );

      await expect(f.change())
        .rejects.toHaveProperty("status",409);
    }
  );

  test(
    "withdrawn application with active booking remains protected",
    async()=>{

      const f=await withdrawnFixture();

      await f.crm.store.create(
        "bookings","fictional-withdrawn-booking",{
          id:"fictional-withdrawn-booking",
          engagementId:f.lead.engagementId,
          status:"pending-review"
        }
      );

      await expect(f.change())
        .rejects.toHaveProperty("status",409);
    }
  );

  test.each(["reserved","uncertain","unknown"])(
    "withdrawn application retains delivery protection: %s",
    async(status)=>{

      const f=await withdrawnFixture();

      await f.crm.store.create(
        "tasks","fictional-withdrawn-task",{
          id:"fictional-withdrawn-task",
          engagementId:f.lead.engagementId,
          status:"cancelled",
          delivery:{status}
        }
      );

      await expect(f.change())
        .rejects.toHaveProperty("status",409);
    }
  );

  test(
    "unavailable lease inventory prevents archival",
    async()=>{

      const f=await withdrawnFixture();

      const list=f.crm.store.list.bind(f.crm.store);

      f.crm.store.list=async(collection,...args)=>{

        if(collection==="lease-owner-drafts"){

          throw new Error("Inventory unavailable");
        }

        return list(collection,...args);
      };

      await expect(f.change()).rejects.toThrow();

      const record=await f.crm.store.get(
        "engagements",f.lead.engagementId
      );

      expect(record.value.archivedAt).toBeFalsy();
    }
  );

  test.each(["approved","unknown",null])(
    "unrecognized or protected application status remains blocked: %s",
    async(status)=>{

      const f=await withdrawnFixture();

      const row=await f.crm.store.get(
        "engagements",f.lead.engagementId
      );

      await f.crm.store.replace(
        "engagements",f.lead.engagementId,{
          ...row.value,
          application:{
            ...row.value.application,
            status
          }
        },row.version
      );

      await expect(f.change())
        .rejects.toHaveProperty("status",409);
    }
  );

  test(
    "withdrawn stage without withdrawal evidence remains blocked",
    async()=>{

      const f=await withdrawnFixture();

      const row=await f.crm.store.get(
        "engagements",f.lead.engagementId
      );

      const updated={...row.value};

      delete updated.withdrawnAt;
      delete updated.withdrawalReason;

      await f.crm.store.replace(
        "engagements",f.lead.engagementId,
        updated,row.version
      );

      await expect(f.change())
        .rejects.toHaveProperty("status",409);
    }
  );

});
