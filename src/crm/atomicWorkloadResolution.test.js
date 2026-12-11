"use strict";

const {MemoryStore}=require("./storage");

const {
  inspectRoutineResolution,
  prepareRoutineResolution
}=require("./atomicWorkloadResolution");

const now=new Date(
  "2026-12-11T19:00:00Z"
);

const actor=
  "staff:accounts.google.com:123456789";

const engagement={
  id:"e_"+"a".repeat(40),
  domain:"rental",
  stage:"TOUR_OFFERED",
  scope:"rental-staging"
};

function routine(overrides={}){

  return {
    id:"fictional-routine-task",
    engagementId:engagement.id,
    engagementStage:engagement.stage,
    scope:"rental-staging",
    source:"scheduler",
    owner:"staff",
    policyVersion:"rental-followup-v1",
    messagePurpose:"routine-rental-followup",
    status:"pending-approval",
    approved:false,
    summary:"Review fictional inquiry",
    ...overrides
  };
}

async function fixture(records=[routine()]){

  const crm={
    store:new MemoryStore(),
    scope:"rental-staging"
  };

  for(const record of records){

    await crm.store.create(
      "tasks",record.id,record
    );
  }

  const inspect=()=>inspectRoutineResolution(
    crm,engagement
  );

  const prepare=async(overrides={})=>{

    const inspection=await inspect();

    return prepareRoutineResolution(
      crm,engagement,{
        actor,
        reason:"Landlord resolved rental inquiry",
        disposition:"superseded-by-progression",
        now,
        tasks:inspection.resolvableTasks.map(
          task=>({
            id:task.id,
            expectedVersion:task.version
          })
        ),
        ...overrides
      }
    );
  };

  return {crm,inspect,prepare};
}

describe("Atomic routine workload resolution",()=>{

  test("identifies eligible routine work",async()=>{

    const f=await fixture();

    const result=await f.inspect();

    expect(result.resolvableTasks)
      .toHaveLength(1);

    expect(result.protectedTasks)
      .toEqual([]);

    expect(result.resolvableTasks[0])
      .toMatchObject({
        id:"fictional-routine-task",
        status:"pending-approval",
        summary:"Review fictional inquiry"
      });

    expect(result.resolvableTasks[0].version)
      .toBeTruthy();
  });

  test("preparation does not mutate storage",async()=>{

    const f=await fixture();

    const before=await f.crm.store.get(
      "tasks","fictional-routine-task"
    );

    const prepared=await f.prepare();

    expect(prepared.writes)
      .toHaveLength(1);

    expect(await f.crm.store.get(
      "tasks","fictional-routine-task"
    )).toEqual(before);
  });

  test("prepares exact versioned task replacement",async()=>{

    const f=await fixture();

    const before=await f.crm.store.get(
      "tasks","fictional-routine-task"
    );

    const result=await f.prepare();

    expect(result.writes[0]).toMatchObject({
      operation:"replace",
      collection:"tasks",
      id:before.value.id,
      expectedVersion:before.version,
      value:{
        ...before.value,
        status:"cancelled",
        resolvedAt:now.toISOString(),
        resolvedBy:actor,
        resolutionDisposition:
          "superseded-by-progression",
        resolutionReason:
          "Landlord resolved rental inquiry"
      }
    });
  });

  test("archive preparation records the correct disposition",async()=>{

    const f=await fixture();

    const result=await f.prepare({
      disposition:"superseded-by-archive"
    });

    expect(result.writes[0]
      .value.resolutionDisposition)
      .toBe("superseded-by-archive");
  });

  test.each([
    {source:"manual"},
    {owner:"system"},
    {approved:true},
    {status:"approved"},
    {engagementStage:"CONTACT_CAPTURED"},
    {messagePurpose:"application-invitation"},
    {delivery:{status:"reserved"}},
    {delivery:{status:"uncertain"}},
    {delivery:{status:"accepted"}},
    {deliveryStatus:"reserved"},
    {deliveryStatus:"uncertain"},
    {deliveryStatus:"sending"},
    {scope:"rental-live"}
  ])("protects unsafe task %j",async patch=>{

    const f=await fixture([
      routine(patch)
    ]);

    const inspection=await f.inspect();

    expect(inspection.resolvableTasks)
      .toEqual([]);

    expect(inspection.protectedTasks)
      .toHaveLength(1);

    await expect(f.prepare())
      .rejects.toHaveProperty("status",409);
  });

  test("completed task with uncertain delivery remains protected",
  async()=>{

    const f=await fixture([
      routine({
        status:"completed",
        delivery:{status:"uncertain"}
      })
    ]);

    expect(
      (await f.inspect()).protectedTasks
    ).toHaveLength(1);

    await expect(f.prepare())
      .rejects.toHaveProperty("status",409);
  });

  test("completed task with top-level uncertain delivery remains protected",
  async()=>{

    const f=await fixture([
      routine({
        status:"completed",
        deliveryStatus:"uncertain"
      })
    ]);

    expect(
      (await f.inspect()).protectedTasks
    ).toHaveLength(1);

    await expect(f.prepare())
      .rejects.toHaveProperty("status",409);
  });

  test("completed accepted delivery evidence remains unchanged",
  async()=>{

    const f=await fixture([
      routine({
        status:"completed",
        delivery:{status:"accepted"}
      })
    ]);

    expect(
      (await f.inspect()).resolvableTasks
    ).toEqual([]);

    expect(
      (await f.prepare()).writes
    ).toEqual([]);
  });

  test("another prospect's task is excluded",async()=>{

    const f=await fixture([
      routine({
        engagementId:"e_"+"b".repeat(40)
      })
    ]);

    expect(
      (await f.inspect()).resolvableTasks
    ).toEqual([]);

    expect(
      (await f.prepare()).writes
    ).toEqual([]);
  });

  test("explicit selection must include every eligible task",
  async()=>{

    const f=await fixture();

    await expect(f.prepare({
      tasks:[]
    })).rejects.toHaveProperty(
      "status",409
    );
  });

  test("stale task version is rejected",async()=>{

    const f=await fixture();

    await expect(f.prepare({
      tasks:[{
        id:"fictional-routine-task",
        expectedVersion:"stale"
      }]
    })).rejects.toHaveProperty(
      "status",409
    );
  });

  test("duplicate task selection is rejected",async()=>{

    const f=await fixture();

    const task=(await f.inspect())
      .resolvableTasks[0];

    const selected={
      id:task.id,
      expectedVersion:task.version
    };

    await expect(f.prepare({
      tasks:[selected,selected]
    })).rejects.toHaveProperty(
      "status",400
    );
  });

  test("unknown task selection is rejected",async()=>{

    const f=await fixture();

    await expect(f.prepare({
      tasks:[{
        id:"fictional-other-task",
        expectedVersion:"version"
      }]
    })).rejects.toHaveProperty(
      "status",409
    );
  });

  test("unverified actor is rejected",async()=>{

    const f=await fixture();

    await expect(f.prepare({
      actor:"staff"
    })).rejects.toHaveProperty(
      "status",403
    );
  });

  test("invalid reason is rejected",async()=>{

    const f=await fixture();

    await expect(f.prepare({
      reason:""
    })).rejects.toHaveProperty(
      "status",400
    );
  });

  test("invalid clock is rejected",async()=>{

    const f=await fixture();

    await expect(f.prepare({
      now:new Date("invalid")
    })).rejects.toHaveProperty(
      "status",400
    );
  });

  test("unsupported resolution disposition is rejected",
  async()=>{

    const f=await fixture();

    await expect(f.prepare({
      disposition:"completed"
    })).rejects.toHaveProperty(
      "status",400
    );
  });

  test("unexpected task fields are rejected",async()=>{

    const f=await fixture();

    const task=(await f.inspect())
      .resolvableTasks[0];

    await expect(f.prepare({
      tasks:[{
        id:task.id,
        expectedVersion:task.version,
        status:"completed"
      }]
    })).rejects.toHaveProperty(
      "status",400
    );
  });

  test("task changes between inspection and preparation are rejected",
  async()=>{

    const f=await fixture();

    const inspection=await f.inspect();

    const task=inspection.resolvableTasks[0];

    const row=await f.crm.store.get(
      "tasks",task.id
    );

    await f.crm.store.replace(
      "tasks",task.id,{
        ...row.value,
        approved:true,
        status:"approved"
      },row.version
    );

    await expect(f.prepare({
      tasks:[{
        id:task.id,
        expectedVersion:task.version
      }]
    })).rejects.toHaveProperty(
      "status",409
    );
  });

  test("inventory limits fail closed",async()=>{

    const f=await fixture([]);

    f.crm.store.list=async()=>(
      Array.from(
        {length:1001},
        (_,i)=>routine({
          id:"fictional-task-"+i
        })
      )
    );

    await expect(f.inspect())
      .rejects.toHaveProperty(
        "status",409
      );
  });

  test("more than 90 eligible tasks cannot form one operation",
  async()=>{

    const f=await fixture(
      Array.from(
        {length:91},
        (_,i)=>routine({
          id:"fictional-task-"+i
        })
      )
    );

    await expect(f.prepare())
      .rejects.toHaveProperty(
        "status",400
      );
  });

  test("missing inventory record fails closed",async()=>{

    const f=await fixture();

    f.crm.store.get=async()=>null;

    await expect(f.inspect())
      .rejects.toHaveProperty(
        "status",409
      );
  });

  test("prepared task cancellation preserves unrelated records",
  async()=>{

    const f=await fixture([
      routine(),
      routine({
        id:"fictional-unrelated-task",
        engagementId:"e_"+"b".repeat(40)
      })
    ]);

    const before=await f.crm.store.get(
      "tasks","fictional-unrelated-task"
    );

    const prepared=await f.prepare();

    await f.crm.store.commit(
      prepared.writes
    );

    expect(await f.crm.store.get(
      "tasks","fictional-unrelated-task"
    )).toEqual(before);

    expect(
      (await f.crm.store.get(
        "tasks","fictional-routine-task"
      )).value.status
    ).toBe("cancelled");
  });

});
