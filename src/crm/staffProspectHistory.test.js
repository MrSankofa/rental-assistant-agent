"use strict";

const {MemoryStore}=require("./storage");

const {
  inspectProspectHistory
}=require("./staffProspectHistory");

describe("Scoped staff prospect history",()=>{

  const id="e_"+"1".repeat(40);
  const actor="staff:accounts.google.com:123456789";

  let crm;

  beforeEach(async()=>{
    crm={
      scope:"rental-staging",
      store:new MemoryStore()
    };

    await crm.store.create("engagements",id,{
      id,
      domain:"rental",
      scope:"rental-staging",
      stage:"APPLICATION_INVITED",
      createdAt:"2026-12-01T10:00:00.000Z",
      application:{
        invitedAt:"2026-12-05T10:00:00.000Z"
      }
    });
  });

  test("returns only the selected engagement's communication tasks",
    async()=>{

    await crm.store.create("tasks","task_0001",{
      id:"task_0001",
      engagementId:id,
      summary:"Application reminder",
      status:"pending-approval",
      draft:"Private draft not included",
      delivery:{status:"not-sent"}
    });

    await crm.store.create("tasks","task_0002",{
      id:"task_0002",
      engagementId:"e_"+"2".repeat(40),
      summary:"Unrelated task"
    });

    const result=await inspectProspectHistory(
      crm,id,{actor}
    );

    expect(result.communications).toHaveLength(1);
    expect(result.communications[0].id).toBe("task_0001");
    expect(result.communications[0]).not.toHaveProperty("draft");
    expect(result.communications[0].deliveryStatus)
      .toBe("not-sent");
  });

  test("does not fabricate events for scheduled appointment times",
    async()=>{

    await crm.store.create("bookings","booking_01",{
      id:"booking_01",
      engagementId:id,
      startsAt:"2027-01-01T19:00:00.000Z",
      status:"scheduled"
    });

    const result=await inspectProspectHistory(
      crm,id,{actor}
    );

    expect(result.appointments).toHaveLength(1);

    expect(result.activity.map(event=>event.type))
      .toEqual(["application","inquiry"]);
  });

  test("does not expose cross-scope task records",async()=>{
    await crm.store.create("tasks","task_0001",{
      id:"task_0001",
      engagementId:id,
      scope:"rental-live",
      summary:"Unrelated scope"
    });

    const result=await inspectProspectHistory(
      crm,id,{actor}
    );

    expect(result.communications).toEqual([]);
  });

  test("reports partial coverage at the scan limit",
    async()=>{

    for(let i=0;i<200;i++){
      const taskId="task_"+String(i).padStart(5,"0");

      await crm.store.create("tasks",taskId,{
        id:taskId,
        engagementId:id
      });
    }

    const result=await inspectProspectHistory(
      crm,id,{actor}
    );

    expect(result.coverage).toBe("partial");
  });

  test("projects approved audit events without exposing internal details",
    async()=>{

    await crm.store.create("audits","audit_0001",{
      id:"audit_0001",
      entityId:id,
      scope:"rental-staging",
      type:"stage-transition",
      actor,
      at:"2026-12-06T10:00:00.000Z",
      details:{
        internalReference:"PRIVATE-FIXTURE"
      }
    });

    const result=await inspectProspectHistory(
      crm,id,{actor}
    );

    expect(result.activity).toContainEqual({
      type:"audit",
      label:"Rental stage changed",
      at:"2026-12-06T10:00:00.000Z"
    });

    expect(JSON.stringify(result))
      .not.toContain("PRIVATE-FIXTURE");

    expect(JSON.stringify(result))
      .not.toContain(actor);
  });

  test("excludes unrelated and unsupported audit events",
    async()=>{

    await crm.store.create("audits","audit_0001",{
      id:"audit_0001",
      entityId:"e_"+"2".repeat(40),
      type:"stage-transition",
      at:"2026-12-06T10:00:00.000Z"
    });

    await crm.store.create("audits","audit_0002",{
      id:"audit_0002",
      entityId:id,
      type:"internal-secret-operation",
      at:"2026-12-06T10:00:00.000Z"
    });

    const result=await inspectProspectHistory(
      crm,id,{actor}
    );

    expect(
      result.activity.filter(row=>row.type==="audit")
    ).toEqual([]);
  });

  test("projects interaction timestamps but not private bodies",
    async()=>{

    await crm.store.create(
      "interactions","interaction_0001",{
        id:"interaction_0001",
        engagementId:id,
        scope:"rental-staging",
        at:"2026-12-06T11:00:00.000Z",
        message:"PRIVATE-INTERACTION-FIXTURE"
      }
    );

    const result=await inspectProspectHistory(
      crm,id,{actor}
    );

    expect(result.activity).toContainEqual({
      type:"interaction",
      label:"Prospect interaction recorded",
      at:"2026-12-06T11:00:00.000Z"
    });

    expect(JSON.stringify(result))
      .not.toContain("PRIVATE-INTERACTION-FIXTURE");
  });

});
