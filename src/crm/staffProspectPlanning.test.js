"use strict";

const {MemoryStore}=require("./storage");

const {
  inspectPlanning,
  savePlanning,
  validateDate,
  validateDeadline
}=require("./staffProspectPlanning");

describe("Staff prospect planning",()=>{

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
      targetId:"virginia",
      stage:"APPLICATION_INVITED",
      nextAction:"Review actual application",
      requestedOfferingId:"virginia-2a",
      application:{status:"invited"},
      createdAt:"2026-12-01T12:00:00.000Z"
    });
  });

  function request(overrides={}){
    return {
      preferredMoveInDate:"2027-01-15",
      staffMilestoneDueAt:"2027-01-01T19:00:00.000Z",
      expectedVersion:"1",
      confirmed:true,
      ...overrides
    };
  }

  test("persists planning without changing rental lifecycle",
    async()=>{

    await savePlanning(crm,id,request(),{actor});

    const row=await crm.store.get("engagements",id);

    expect(row.value).toMatchObject({
      stage:"APPLICATION_INVITED",
      targetId:"virginia",
      nextAction:"Review actual application",
      requestedOfferingId:"virginia-2a",
      application:{status:"invited"},
      preferredMoveInDate:"2027-01-15",
      staffMilestoneDueAt:"2027-01-01T19:00:00.000Z",
      staffPlanningUpdatedBy:actor
    });

    expect(await crm.store.list("tasks")).toEqual([]);
    expect(await crm.store.list("bookings")).toEqual([]);
  });

  test("allows optional fields to be cleared",async()=>{
    const result=await savePlanning(
      crm,id,request({
        preferredMoveInDate:null,
        staffMilestoneDueAt:null
      }),{actor}
    );

    expect(result.preferredMoveInDate).toBeNull();
    expect(result.staffMilestoneDueAt).toBeNull();
  });

  test("rejects stale versions",async()=>{
    await savePlanning(crm,id,request(),{actor});

    await expect(
      savePlanning(crm,id,request(),{actor})
    ).rejects.toMatchObject({status:409});
  });

  test("rejects arbitrary engagement fields",async()=>{
    await expect(
      savePlanning(
        crm,id,request({stage:"APPROVED"}),{actor}
      )
    ).rejects.toMatchObject({status:400});
  });

  test("requires explicit confirmation",async()=>{
    await expect(
      savePlanning(
        crm,id,request({confirmed:false}),{actor}
      )
    ).rejects.toMatchObject({status:400});
  });

  test("rejects unverified staff",async()=>{
    await expect(
      inspectPlanning(crm,id,{actor:"anonymous"})
    ).rejects.toMatchObject({status:403});
  });

  test("rejects archived engagements",async()=>{
    const row=await crm.store.get("engagements",id);

    await crm.store.replace(
      "engagements",id,
      {...row.value,archivedAt:"2026-12-02"},
      row.version
    );

    await expect(
      inspectPlanning(crm,id,{actor})
    ).rejects.toMatchObject({status:404});
  });

  test("rejects scope mismatch",async()=>{
    await expect(
      inspectPlanning(
        {...crm,scope:"rental-live"},id,{actor}
      )
    ).rejects.toMatchObject({status:404});
  });

  test.each([
    "2027-02-30",
    "2027-13-01",
    "",
    "tomorrow",
    42
  ])("rejects invalid calendar date %s",value=>{
    expect(()=>validateDate(value)).toThrow();
  });

  test.each([
    "",
    "2027-01-01",
    "2027-01-01T14:00",
    "2027-02-30T14:00:00.000Z"
  ])("rejects invalid deadline %s",value=>{
    expect(()=>validateDeadline(value)).toThrow();
  });

  test("updates private staff notes without changing lifecycle",
    async()=>{

    await savePlanning(
      crm,id,request({
        staffNotes:"Fictional staff notes updated."
      }),{actor}
    );

    const row=await crm.store.get("engagements",id);

    expect(row.value.staffNotes)
      .toBe("Fictional staff notes updated.");

    expect(row.value.stage)
      .toBe("APPLICATION_INVITED");

    expect(await crm.store.list("tasks"))
      .toEqual([]);
  });

  test("rejects oversized private notes",async()=>{
    await expect(
      savePlanning(
        crm,id,request({
          staffNotes:"a".repeat(2001)
        }),{actor}
      )
    ).rejects.toMatchObject({status:400});
  });

  test("rejects non-string notes",async()=>{
    await expect(
      savePlanning(
        crm,id,request({
          staffNotes:{unexpected:"value"}
        }),{actor}
      )
    ).rejects.toMatchObject({status:400});
  });

});
