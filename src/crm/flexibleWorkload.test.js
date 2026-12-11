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
  inspectFlexibleDisposition,
  deferProspect,
  returnFlexibleProspect
}=require("./flexibleWorkload");

const {
  generateFollowupTasks
}=require("./followups");

const actor=
  "staff:accounts.google.com:123456789";

const now=new Date(
  "2026-12-11T18:00:00Z"
);

const due=
  "2026-12-16T14:00:00.000Z";

async function fixture(
  stage="CONTACT_CAPTURED",
  {coordination=false}={}
){

  const crm=new CRM(
    new MemoryStore({
      dependencyCoordination:coordination
    }),
    "rental-staging"
  );

  const lead=await createManualProspect(
    crm,{
      name:"Fictional Deferred Prospect",
      email:"flexible-workload@example.test",
      phone:"",
      source:"Zillow",
      externalReference:"fictional-workload",
      targetId:"virginia",
      interest:"Rental inquiry",
      notes:"Fictional workload fixture",
      recordingConfirmed:true
    },{actor}
  );

  const engagement=()=>crm.store.get(
    "engagements",lead.engagementId
  );

  const initial=await engagement();

  await crm.store.replace(
    "engagements",lead.engagementId,{
      ...initial.value,
      stage,
      updatedAt:"2026-12-07T18:00:00Z"
    },initial.version
  );

  async function addTask(overrides={}){

    const task={
      id:"fictional-workload-task",
      engagementId:lead.engagementId,
      engagementStage:stage,
      source:"scheduler",
      owner:"staff",
      policyVersion:"rental-followup-v1",
      messagePurpose:"routine-rental-followup",
      status:"pending-approval",
      approved:false,
      summary:"Review fictional rental inquiry",
      ...overrides
    };

    await crm.store.create(
      "tasks",task.id,task
    );

    return task;
  }

  const inspect=()=>inspectFlexibleDisposition(
    crm,lead.engagementId,{actor,now}
  );

  async function defer(overrides={}){

    const inspection=await inspect();

    return deferProspect(
      crm,lead.engagementId,{
        expectedVersion:inspection.version,
        reason:"Prospect requested more time",
        confirmed:true,
        deferredUntil:due,
        tasks:inspection.tasks
          .filter(task=>task.resolvable)
          .map(task=>({
            id:task.id,
            expectedVersion:task.version
          })),
        ...overrides
      },{actor,now}
    );
  }

  async function returnNow(overrides={}){

    const row=await engagement();

    return returnFlexibleProspect(
      crm,lead.engagementId,{
        expectedVersion:row.version,
        reason:"Prospect contacted landlord",
        confirmed:true,
        ...overrides
      },{actor,now}
    );
  }

  return {
    crm,lead,
    engagement,
    addTask,
    inspect,
    defer,
    returnNow
  };
}

describe("Persistent flexible workload",()=>{

  test.each([
    "CONTACT_CAPTURED",
    "TOUR_OFFERED",
    "TOUR_CANCELLED",
    "NO_SHOW",
    "TOUR_COMPLETED"
  ])("defers %s without inventing a lifecycle event",
  async stage=>{

    const f=await fixture(stage);

    const before=(await f.engagement()).value;

    const result=await f.defer();

    expect(result).toMatchObject({
      stage,
      disposition:"deferred",
      deferredUntil:due,
      deliveryEnabled:false
    });

    const after=(await f.engagement()).value;

    expect(after.stage).toBe(stage);

    expect(after.history)
      .toEqual(before.history);

    expect(after.sessionEpoch)
      .toBe(before.sessionEpoch);

    expect(after.deferredUntil)
      .toBe(due);

    expect(after.nextActionAt)
      .toBe(due);

    expect(after.archivedAt)
      .toBeFalsy();
  });

  test("standalone deferral cancels unsent routine work without claiming completion",
  async()=>{

    const f=await fixture("TOUR_OFFERED");

    const task=await f.addTask();

    const result=await f.defer();

    expect(result.resolvedTasks).toBe(1);

    const row=await f.crm.store.get(
      "tasks",task.id
    );

    expect(row.value).toMatchObject({
      status:"cancelled",
      resolutionReason:
        "Prospect requested more time",
      resolutionDisposition:
        "superseded-by-deferral",
      resolvedBy:actor
    });

    expect(row.value.approved)
      .toBe(false);
  });

  test("early return preserves completed-tour milestone",
  async()=>{

    const f=await fixture("TOUR_COMPLETED");

    await f.defer();

    const result=await f.returnNow();

    expect(result).toMatchObject({
      stage:"TOUR_COMPLETED",
      disposition:"active",
      deferredUntil:null
    });

    expect(
      (await f.engagement()).value.deferredUntil
    ).toBeNull();
  });

  test("early return remains available when new protected work appears",
  async()=>{

    const f=await fixture("TOUR_OFFERED");

    await f.defer();

    await f.addTask({
      source:"manual",
      status:"approved"
    });

    expect((await f.returnNow()).disposition)
      .toBe("active");
  });

  test("rescheduling a deferral does not change the business milestone",
  async()=>{

    const f=await fixture("NO_SHOW");

    await f.defer();

    const later=
      "2026-12-19T14:00:00.000Z";

    await f.defer({
      deferredUntil:later
    });

    const row=await f.engagement();

    expect(row.value.stage)
      .toBe("NO_SHOW");

    expect(row.value.deferredUntil)
      .toBe(later);

    expect(row.value.workloadHistory)
      .toHaveLength(2);
  });

  test("preserves historical completed appointments",
  async()=>{

    const f=await fixture("TOUR_COMPLETED");

    await f.crm.store.create(
      "bookings","fictional-booking",{
        id:"fictional-booking",
        engagementId:f.lead.engagementId,
        status:"completed"
      }
    );

    const before=await f.crm.store.get(
      "bookings","fictional-booking"
    );

    await f.defer();

    expect(await f.crm.store.get(
      "bookings","fictional-booking"
    )).toEqual(before);
  });

  test("active appointment prevents standalone deferral",
  async()=>{

    const f=await fixture("TOUR_OFFERED");

    await f.crm.store.create(
      "bookings","fictional-booking",{
        id:"fictional-booking",
        engagementId:f.lead.engagementId,
        status:"scheduled"
      }
    );

    await expect(f.defer())
      .rejects.toHaveProperty("status",409);
  });

  test("application dependency prevents deferral",
  async()=>{

    const f=await fixture("TOUR_COMPLETED");

    const row=await f.engagement();

    await f.crm.store.replace(
      "engagements",f.lead.engagementId,{
        ...row.value,
        application:{status:"invited"}
      },row.version
    );

    await expect(f.defer())
      .rejects.toHaveProperty("status",409);
  });

  test("lease document dependency prevents deferral",
  async()=>{

    const f=await fixture("TOUR_COMPLETED");

    await f.crm.store.create(
      "lease-owner-drafts",
      "fictional-draft",{
        engagementId:f.lead.engagementId
      }
    );

    await expect(f.defer())
      .rejects.toHaveProperty("status",409);
  });

  test.each([
    {
      status:"approved"
    },
    {
      source:"manual"
    },
    {
      status:"completed",
      delivery:{status:"uncertain"}
    },
    {
      status:"pending-approval",
      delivery:{status:"reserved"}
    },
    {
      approved:true
    }
  ])("preserves protected outstanding task %j",
  async patch=>{

    const f=await fixture();

    const task=await f.addTask(patch);

    const before=await f.crm.store.get(
      "tasks",task.id
    );

    await expect(f.defer())
      .rejects.toHaveProperty("status",409);

    expect(await f.crm.store.get(
      "tasks",task.id
    )).toEqual(before);

    expect(
      (await f.engagement()).value.deferredUntil
    ).toBeFalsy();
  });

  test("explicit task versions are required",
  async()=>{

    const f=await fixture();

    await f.addTask();

    await expect(f.defer({
      tasks:[]
    })).rejects.toHaveProperty(
      "status",409
    );
  });

  test("stale task version prevents atomic deferral",
  async()=>{

    const f=await fixture();

    const task=await f.addTask();

    await expect(f.defer({
      tasks:[{
        id:task.id,
        expectedVersion:"stale"
      }]
    })).rejects.toHaveProperty(
      "status",409
    );

    expect(
      (await f.engagement()).value.deferredUntil
    ).toBeFalsy();
  });

  test("stale engagement version prevents deferral",
  async()=>{

    const f=await fixture();

    await expect(f.defer({
      expectedVersion:"stale"
    })).rejects.toHaveProperty(
      "status",409
    );
  });

  test("missing confirmation prevents deferral",
  async()=>{

    const f=await fixture();

    await expect(f.defer({
      confirmed:false
    })).rejects.toHaveProperty(
      "status",400
    );
  });

  test("past restoration time prevents deferral",
  async()=>{

    const f=await fixture();

    await expect(f.defer({
      deferredUntil:
        "2026-12-10T14:00:00.000Z"
    })).rejects.toHaveProperty(
      "status",400
    );
  });

  test("unverified actor cannot inspect disposition",
  async()=>{

    const f=await fixture();

    await expect(
      inspectFlexibleDisposition(
        f.crm,f.lead.engagementId,{
          actor:"staff",now
        }
      )
    ).rejects.toHaveProperty(
      "status",403
    );
  });

  test("atomic conflict preserves workload and task state",
  async()=>{

    const f=await fixture();

    const task=await f.addTask();

    const before=await f.engagement();

    f.crm.store.commit=async()=>{

      throw new StoreConflict();
    };

    await expect(f.defer())
      .rejects.toHaveProperty("status",409);

    expect(await f.engagement())
      .toEqual(before);

    expect(
      (await f.crm.store.get(
        "tasks",task.id
      )).value.status
    ).toBe("pending-approval");
  });

  test("scheduler suppresses deferred tour-offered follow-ups",
  async()=>{

    const f=await fixture("TOUR_OFFERED");

    await f.defer();

    const result=await generateFollowupTasks(
      f.crm,{
        now:new Date(
          "2026-12-15T14:00:00Z"
        )
      }
    );

    expect(result.created).toBe(0);

    expect(await f.crm.store.list("tasks"))
      .toHaveLength(0);
  });

  test("scheduler resumes eligible follow-up after deferral expires",
  async()=>{

    const f=await fixture("TOUR_OFFERED");

    // Manual prospect creation intentionally does not
    // manufacture prospect recording consent.
    const contact=await f.crm.store.get(
      "contacts",f.lead.contactId
    );

    expect(contact.value.consent.recording)
      .toBe(false);

    // Establish explicit fictional consent evidence
    // for this positive scheduler acceptance scenario.
    await f.crm.store.replace(
      "contacts",f.lead.contactId,{
        ...contact.value,
        consent:{
          ...contact.value.consent,
          recording:true,
          email:false,
          sms:false
        }
      },contact.version
    );

    await f.defer();

    const result=await generateFollowupTasks(
      f.crm,{
        now:new Date(due)
      }
    );

    expect(result.created).toBe(1);

    const tasks=await f.crm.store.list(
      "tasks"
    );

    expect(tasks[0].dueAt)
      .toBe(due);

    expect(tasks[0].engagementStage)
      .toBe("TOUR_OFFERED");
  });

  test("deferral and return append independent audit records",
  async()=>{

    const f=await fixture();

    await f.defer();

    await f.returnNow();

    const audits=await f.crm.store.list(
      "audits",100
    );

    expect(audits).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type:"prospect-deferred"
        }),
        expect.objectContaining({
          type:"deferred-prospect-returned"
        })
      ])
    );
  });

  test("expired deferral cannot be returned twice",
  async()=>{

    const f=await fixture();

    await f.defer();

    const row=await f.engagement();

    await expect(returnFlexibleProspect(
      f.crm,f.lead.engagementId,{
        expectedVersion:row.version,
        reason:"Fictional early return",
        confirmed:true
      },{
        actor,
        now:new Date(
          "2026-12-17T14:00:00Z"
        )
      }
    )).rejects.toHaveProperty(
      "status",409
    );
  });

  test("new dependency during coordinated inspection prevents deferral",
  async()=>{

    const f=await fixture(
      "TOUR_OFFERED",
      {coordination:true}
    );

    expect(
      f.crm.store.dependencyCoordination
    ).toBe(true);

    const commit=f.crm.store.commit.bind(
      f.crm.store
    );

    let injected=false;

    f.crm.store.commit=async(
      writes,options
    )=>{

      if(!injected &&
         writes.some(write=>
           write.collection==="engagements" &&
           write.value?.deferredUntil===due
         )){

        injected=true;

        await commit([{
          operation:"create",
          collection:"bookings",
          id:"fictional-concurrent-booking",
          value:{
            id:"fictional-concurrent-booking",
            engagementId:f.lead.engagementId,
            status:"scheduled"
          }
        }]);
      }

      return commit(writes,options);
    };

    await expect(f.defer())
      .rejects.toHaveProperty("status",409);

    expect(injected).toBe(true);

    expect(
      (await f.engagement()).value.deferredUntil
    ).toBeFalsy();
  });

});

describe("Generalized workload scheduler safeguards",()=>{

  async function consentedFixture(
    stage="TOUR_OFFERED"
  ){

    const f=await fixture(stage);

    const contact=await f.crm.store.get(
      "contacts",f.lead.contactId
    );

    await f.crm.store.replace(
      "contacts",f.lead.contactId,{
        ...contact.value,
        consent:{
          ...contact.value.consent,
          recording:true,
          email:false,
          sms:false
        }
      },contact.version
    );

    return f;
  }

  test("expired deferral does not bypass recording consent",
  async()=>{

    const f=await fixture("TOUR_OFFERED");

    await f.defer();

    const result=await generateFollowupTasks(
      f.crm,{
        now:new Date(due)
      }
    );

    expect(result.created).toBe(0);

    expect(await f.crm.store.list("tasks"))
      .toHaveLength(0);

    const contact=await f.crm.store.get(
      "contacts",f.lead.contactId
    );

    expect(contact.value.consent.recording)
      .toBe(false);
  });

  test("consented tour-offered prospect remains suppressed before restoration",
  async()=>{

    const f=await consentedFixture();

    await f.defer();

    const beforeDue=new Date(
      Date.parse(due)-1000
    );

    const result=await generateFollowupTasks(
      f.crm,{
        now:beforeDue
      }
    );

    expect(result.created).toBe(0);

    expect(await f.crm.store.list("tasks"))
      .toHaveLength(0);
  });

  test("restoration creates one review task without authorizing delivery",
  async()=>{

    const f=await consentedFixture();

    await f.defer();

    const first=await generateFollowupTasks(
      f.crm,{
        now:new Date(due)
      }
    );

    expect(first.created).toBe(1);

    const second=await generateFollowupTasks(
      f.crm,{
        now:new Date(
          Date.parse(due)+3600000
        )
      }
    );

    expect(second.created).toBe(0);

    const tasks=await f.crm.store.list(
      "tasks"
    );

    expect(tasks).toHaveLength(1);

    expect(tasks[0]).toMatchObject({
      engagementStage:"TOUR_OFFERED",
      status:"pending-approval",
      approved:false,
      automatedDelivery:false
    });

    const contact=await f.crm.store.get(
      "contacts",f.lead.contactId
    );

    expect(contact.value.consent.email)
      .toBe(false);

    expect(contact.value.consent.sms)
      .toBe(false);
  });

  test("restoration creates a new review task instead of reopening cancelled work",
  async()=>{

    const f=await consentedFixture();

    const oldTask=await f.addTask();

    await f.defer();

    const cancelled=await f.crm.store.get(
      "tasks",oldTask.id
    );

    expect(cancelled.value.status)
      .toBe("cancelled");

    const result=await generateFollowupTasks(
      f.crm,{
        now:new Date(due)
      }
    );

    expect(result.created).toBe(1);

    expect(await f.crm.store.list("tasks"))
      .toHaveLength(2);

    expect(await f.crm.store.get(
      "tasks",oldTask.id
    )).toEqual(cancelled);
  });

  test("secondary task guard suppresses deferred tour-offered work",
  async()=>{

    const f=await consentedFixture();

    await f.defer();

    const {
      createGuardedTask
    }=require("./guardedTaskCreation");

    const row=await f.engagement();

    const inserted=await createGuardedTask(
      f.crm.store,{
        id:"fictional-secondary-guard-task",
        engagementId:f.lead.engagementId,
        engagementStage:"TOUR_OFFERED",
        owner:"staff",
        source:"scheduler",
        policyVersion:"rental-followup-v1",
        messagePurpose:"routine-rental-followup",
        status:"pending-approval"
      },
      row,
      {now}
    );

    expect(inserted).toBe(false);

    expect(await f.crm.store.list("tasks"))
      .toHaveLength(0);

    expect(await f.engagement())
      .toEqual(row);
  });

  test("stale scheduler snapshot cannot create work after deferral",
  async()=>{

    const f=await consentedFixture();

    const before=await f.engagement();

    await f.defer();

    const {
      createGuardedTask
    }=require("./guardedTaskCreation");

    const inserted=await createGuardedTask(
      f.crm.store,{
        id:"fictional-stale-scheduler-task",
        engagementId:f.lead.engagementId,
        engagementStage:"TOUR_OFFERED",
        owner:"staff",
        source:"scheduler",
        policyVersion:"rental-followup-v1",
        messagePurpose:"routine-rental-followup",
        status:"pending-approval"
      },
      before,
      {now}
    );

    expect(inserted).toBe(false);

    expect(await f.crm.store.list("tasks"))
      .toHaveLength(0);
  });

});
