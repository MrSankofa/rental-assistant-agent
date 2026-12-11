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
  inspectProgress,
  updateProgress
}=require("./ownerProspectProgress");

const {
  inspectArchive,
  changeArchiveState
}=require("./prospectArchive");

const actor=
  "staff:accounts.google.com:123456789";

const now=new Date(
  "2026-12-11T19:00:00Z"
);

const taskId="fictional-routine-task";

const invitation={
  applicationUrl:
    "https://example.test/application",
  externalDeliveryConfirmed:true
};

async function fixture({
  stage="TOUR_OFFERED",
  coordination=false,
  scope="rental-staging"
}={}){

  const crm=new CRM(
    new MemoryStore({
      dependencyCoordination:coordination
    }),
    scope
  );

  const lead=await createManualProspect(
    crm,{
      name:"Fictional Atomic Lifecycle",
      email:"atomic-lifecycle@example.test",
      phone:"",
      source:"Zillow",
      externalReference:"fictional-lifecycle",
      targetId:"virginia",
      interest:"Rental inquiry",
      notes:"Fictional test",
      recordingConfirmed:true
    },{actor}
  );

  const id=lead.engagementId;

  const engagement=()=>crm.store.get(
    "engagements",id
  );

  const initial=await engagement();

  await crm.store.replace(
    "engagements",id,{
      ...initial.value,
      stage
    },initial.version
  );

  async function addTask(overrides={}){

    const task={
      id:taskId,
      engagementId:id,
      engagementStage:stage,
      scope,
      owner:"staff",
      source:"scheduler",
      policyVersion:"rental-followup-v1",
      messagePurpose:"routine-rental-followup",
      status:"pending-approval",
      approved:false,
      summary:"Review fictional inquiry",
      ...overrides
    };

    await crm.store.create(
      "tasks",task.id,task
    );

    return task;
  }

  const task=()=>crm.store.get(
    "tasks",taskId
  );

  const progress=()=>inspectProgress(
    crm,id,{actor}
  );

  const archive=()=>inspectArchive(
    crm,id,{actor}
  );

  async function selection(){

    const row=await task();

    return row?[{
      id:row.value.id,
      expectedVersion:row.version
    }]:[];
  }

  async function advance(
    action,extra={},resolve=true
  ){

    const row=await engagement();

    return updateProgress(
      crm,id,{
        action,
        expectedVersion:row.version,
        confirmed:true,
        reason:"Verified landlord decision",
        ...(resolve
          ?{resolveTasks:await selection()}
          :{}),
        ...extra
      },{actor,now}
    );
  }

  async function changeArchive(
    action="archive",
    extra={},
    resolve=true
  ){

    const row=await engagement();

    return changeArchiveState(
      crm,id,{
        action,
        expectedVersion:row.version,
        confirmed:true,
        reason:"Verified archive decision",
        ...(resolve && action==="archive"
          ?{resolveTasks:await selection()}
          :{}),
        ...extra
      },{actor,now}
    );
  }

  return {
    crm,id,lead,
    engagement,task,addTask,
    progress,archive,selection,
    advance,changeArchive
  };
}

describe("Atomic lifecycle task resolution",()=>{

  test("inspection exposes withdrawal after routine task resolution",
  async()=>{

    const f=await fixture();

    await f.addTask();

    const record=await f.progress();

    expect(record.actions)
      .not.toContain("withdraw");

    expect(record.actionsWithResolution)
      .toContain("withdraw");

    expect(record.resolvableTasks)
      .toHaveLength(1);

    expect(record.protectedTasks)
      .toEqual([]);
  });

  test("inspection exposes correction after routine task resolution",
  async()=>{

    const f=await fixture();

    await f.addTask();

    expect(
      (await f.progress())
        .actionsWithResolution
    ).toContain("correct-contact-captured");
  });

  test("withdrawal cancels selected routine work atomically",
  async()=>{

    const f=await fixture();

    await f.addTask();

    const before=(await f.engagement()).value;

    const result=await f.advance("withdraw");

    expect(result).toMatchObject({
      stage:"WITHDRAWN",
      resolvedTasks:1,
      deliveryEnabled:false
    });

    const after=(await f.engagement()).value;

    expect(after.sessionEpoch)
      .not.toBe(before.sessionEpoch);

    expect((await f.task()).value)
      .toMatchObject({
        status:"cancelled",
        resolvedBy:actor,
        resolutionDisposition:
          "superseded-by-progression"
      });

    expect(await f.crm.store.list(
      "audits",100
    )).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type:"stage-transition",
        entityId:f.id,
        details:expect.objectContaining({
          resolvedTaskIds:[taskId]
        })
      })
    ]));
  });

  test("correction preserves history while cancelling obsolete work",
  async()=>{

    const f=await fixture();

    await f.addTask();

    const before=(await f.engagement()).value;

    await f.advance("correct-contact-captured");

    const after=(await f.engagement()).value;

    expect(after.stage)
      .toBe("CONTACT_CAPTURED");

    expect(after.history.slice(0,-1))
      .toEqual(before.history);

    expect(after.history.at(-1))
      .toMatchObject({
        from:"TOUR_OFFERED",
        stage:"CONTACT_CAPTURED"
      });

    expect((await f.task()).value.status)
      .toBe("cancelled");
  });

  test("application invitation resolves selected routine work",
  async()=>{

    const f=await fixture();

    await f.addTask();

    const result=await f.advance(
      "application-invited",invitation
    );

    expect(result.stage)
      .toBe("APPLICATION_INVITED");

    expect((await f.task()).value.status)
      .toBe("cancelled");

    expect((await f.engagement()).value.application)
      .toMatchObject({
        status:"invited",
        deliveryMethod:"external-manual"
      });
  });

  test("invitation still requires actual external delivery evidence",
  async()=>{

    const f=await fixture();

    await f.addTask();

    const before=await f.task();

    await expect(f.advance(
      "application-invited",{
        ...invitation,
        externalDeliveryConfirmed:false
      }
    )).rejects.toHaveProperty("status",403);

    expect(await f.task())
      .toEqual(before);
  });

  test("legacy withdrawal does not silently cancel routine work",
  async()=>{

    const f=await fixture();

    await f.addTask();

    await expect(f.advance(
      "withdraw",{},false
    )).rejects.toHaveProperty("status",409);

    expect((await f.task()).value.status)
      .toBe("pending-approval");
  });

  test("legacy invitation retains existing task behavior",
  async()=>{

    const f=await fixture();

    await f.addTask();

    await f.advance(
      "application-invited",invitation,false
    );

    expect((await f.task()).value.status)
      .toBe("pending-approval");
  });

  test("archive inspection exposes eligibility after routine resolution",
  async()=>{

    const f=await fixture();

    await f.addTask();

    const record=await f.archive();

    expect(record.canArchive)
      .toBe(false);

    expect(record.canArchiveWithResolution)
      .toBe(true);

    expect(record.resolvableTasks)
      .toHaveLength(1);
  });

  test("archive cancels selected work without changing rental stage",
  async()=>{

    const f=await fixture();

    await f.addTask();

    const before=(await f.engagement()).value;

    const result=await f.changeArchive();

    expect(result).toMatchObject({
      archived:true,
      stage:"TOUR_OFFERED",
      resolvedTasks:1,
      deliveryEnabled:false
    });

    const after=(await f.engagement()).value;

    expect(after.stage).toBe(before.stage);

    expect(after.history).toEqual(before.history);

    expect(after.sessionEpoch)
      .not.toBe(before.sessionEpoch);

    expect((await f.task()).value)
      .toMatchObject({
        status:"cancelled",
        resolutionDisposition:
          "superseded-by-archive"
      });
  });

  test("archive audit includes resolved task references",
  async()=>{

    const f=await fixture();

    await f.addTask();

    await f.changeArchive();

    expect(await f.crm.store.list(
      "audits",100
    )).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type:"prospect-archived",
        entityId:f.id,
        details:expect.objectContaining({
          resolvedTaskIds:[taskId]
        })
      })
    ]));
  });

  test("restore does not reopen cancelled work",
  async()=>{

    const f=await fixture();

    await f.addTask();

    await f.changeArchive();

    const cancelled=await f.task();

    await f.changeArchive("restore");

    expect(await f.task())
      .toEqual(cancelled);

    expect((await f.engagement()).value.archivedAt)
      .toBeNull();
  });

  test("restore rejects task cancellation selection",
  async()=>{

    const f=await fixture();

    await f.addTask();

    await f.changeArchive();

    await expect(f.changeArchive(
      "restore",{resolveTasks:[]}
    )).rejects.toHaveProperty("status",400);
  });

  test("legacy archive does not silently cancel tasks",
  async()=>{

    const f=await fixture();

    await f.addTask();

    await expect(f.changeArchive(
      "archive",{},false
    )).rejects.toHaveProperty("status",409);

    expect((await f.task()).value.status)
      .toBe("pending-approval");
  });

  test.each([
    {approved:true},
    {status:"approved"},
    {source:"manual"},
    {delivery:{status:"reserved"}},
    {delivery:{status:"uncertain"}},
    {deliveryStatus:"uncertain"},
    {status:"completed",deliveryStatus:"reserved"}
  ])("protected task blocks atomic archive and withdrawal %j",
  async patch=>{

    const f=await fixture();

    await f.addTask(patch);

    const before=await f.task();

    const progress=await f.progress();

    expect(progress.actionsWithResolution)
      .not.toContain("withdraw");

    expect((await f.archive()).canArchiveWithResolution)
      .toBe(false);

    await expect(f.advance("withdraw"))
      .rejects.toHaveProperty("status",409);

    await expect(f.changeArchive())
      .rejects.toHaveProperty("status",409);

    expect(await f.task()).toEqual(before);

    expect((await f.engagement()).value.archivedAt)
      .toBeFalsy();
  });

  test("active appointment cannot be bypassed by task resolution",
  async()=>{

    const f=await fixture();

    await f.addTask();

    await f.crm.store.create(
      "bookings","fictional-booking",{
        id:"fictional-booking",
        engagementId:f.id,
        status:"scheduled"
      }
    );

    expect((await f.archive()).canArchiveWithResolution)
      .toBe(false);

    await expect(f.changeArchive())
      .rejects.toHaveProperty("status",409);

    await expect(f.advance("withdraw"))
      .rejects.toHaveProperty("status",409);

    expect((await f.task()).value.status)
      .toBe("pending-approval");
  });

  test("lease dependencies remain protected",
  async()=>{

    const f=await fixture();

    await f.addTask();

    await f.crm.store.create(
      "lease-owner-drafts","fictional-draft",{
        engagementId:f.id
      }
    );

    await expect(f.changeArchive())
      .rejects.toHaveProperty("status",409);

    await expect(f.advance("withdraw"))
      .rejects.toHaveProperty("status",409);

    expect((await f.task()).value.status)
      .toBe("pending-approval");
  });

  test("archive release gate cannot be bypassed",
  async()=>{

    const f=await fixture({
      scope:"rental-live"
    });

    const previous=
      process.env.PHASE26_COORDINATED_CLEANUP_ENABLED;

    process.env.PHASE26_COORDINATED_CLEANUP_ENABLED=
      "false";

    try{

      await f.addTask();

      expect((await f.archive()).canArchiveWithResolution)
        .toBe(false);

      await expect(f.changeArchive())
        .rejects.toHaveProperty("status",409);

    }finally{

      if(previous===undefined){
        delete process.env
          .PHASE26_COORDINATED_CLEANUP_ENABLED;
      }else{
        process.env
          .PHASE26_COORDINATED_CLEANUP_ENABLED=
          previous;
      }
    }
  });

  test.each(["archive","withdraw"])(
    "stale task version rejects %s",
    async operation=>{

      const f=await fixture();

      await f.addTask();

      const extra={
        resolveTasks:[{
          id:taskId,
          expectedVersion:"stale"
        }]
      };

      await expect(
        operation==="archive"
          ?f.changeArchive("archive",extra)
          :f.advance("withdraw",extra)
      ).rejects.toHaveProperty("status",409);

      expect((await f.task()).value.status)
        .toBe("pending-approval");
    }
  );

  test.each(["archive","withdraw"])(
    "atomic conflict preserves task and prospect during %s",
    async operation=>{

      const f=await fixture();

      await f.addTask();

      const beforeTask=await f.task();

      const beforeProspect=
        await f.engagement();

      f.crm.store.commit=async()=>{

        throw new StoreConflict();
      };

      await expect(
        operation==="archive"
          ?f.changeArchive()
          :f.advance("withdraw")
      ).rejects.toHaveProperty("status",409);

      expect(await f.task())
        .toEqual(beforeTask);

      expect(await f.engagement())
        .toEqual(beforeProspect);
    }
  );

  test.each(["archive","withdraw"])(
    "coordinated new booking blocks %s atomically",
    async operation=>{

      const f=await fixture({
        coordination:true
      });

      await f.addTask();

      const original=f.crm.store.commit.bind(
        f.crm.store
      );

      let injected=false;

      f.crm.store.commit=async(
        writes,options
      )=>{

        if(!injected &&
           writes.some(write=>
             write.collection==="tasks" &&
             write.value?.status==="cancelled"
           )){

          injected=true;

          await original([{
            operation:"create",
            collection:"bookings",
            id:"fictional-concurrent-booking",
            value:{
              id:"fictional-concurrent-booking",
              engagementId:f.id,
              status:"scheduled"
            }
          }]);
        }

        return original(writes,options);
      };

      await expect(
        operation==="archive"
          ?f.changeArchive()
          :f.advance("withdraw")
      ).rejects.toHaveProperty("status",409);

      expect(injected).toBe(true);

      expect((await f.task()).value.status)
        .toBe("pending-approval");

      expect((await f.engagement()).value.stage)
        .toBe("TOUR_OFFERED");

      expect((await f.engagement()).value.archivedAt)
        .toBeFalsy();
    }
  );

  test("successful progression clears obsolete deferral",
  async()=>{

    const f=await fixture();

    const row=await f.engagement();

    await f.crm.store.replace(
      "engagements",f.id,{
        ...row.value,
        deferredUntil:
          "2026-12-20T14:00:00.000Z"
      },row.version
    );

    await f.advance("withdraw");

    expect((await f.engagement()).value.deferredUntil)
      .toBeNull();
  });

  test("completed tour can be archived without falsifying an application",
  async()=>{

    const f=await fixture({
      stage:"TOUR_COMPLETED"
    });

    await f.addTask();

    await f.changeArchive();

    expect((await f.engagement()).value)
      .toMatchObject({
        stage:"TOUR_COMPLETED"
      });

    expect((await f.engagement()).value.application)
      .toBeFalsy();
  });

});
