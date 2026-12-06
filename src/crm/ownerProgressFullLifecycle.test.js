"use strict";

const {CRM}=require("./workflows");

const {
  MemoryStore
}=require("./storage");

const {
  inspectProgress,
  updateProgress
}=require("./ownerProspectProgress");

const {
  validateMilestone
}=require("./liveStaffActions");

const {
  recordParallelMilestone
}=require("./parallelMilestones");

const {
  evaluatePossessionReadiness
}=require("./possessionReadiness");

const {
  createGuardedTask
}=require("./guardedTaskCreation");

const actor="staff:accounts.google.com:123456789";

async function fixture(targetId="virginia"){
  // Production business rules, isolated memory storage.
  // No Firestore, provider credentials or external delivery.
  const store=new MemoryStore();
  const crm=new CRM(store,"rental-live");

  const lead=await crm.intake({
    name:"Fictional Complete Lifecycle",
    email:"full-lifecycle-"+targetId+"@example.test",
    preferredChannel:"email",
    domain:"rental",
    targetId,
    source:"fictional-test",
    interest:"Fictional lifecycle acceptance",
    consent:{
      recording:true,
      email:false,
      sms:false
    }
  },{origin:"staff",actor});

  const id=lead.engagementId;

  async function progress(action,extra={}){
    const current=await inspectProgress(
      crm,id,{actor}
    );

    return updateProgress(crm,id,{
      action,
      expectedVersion:current.version,
      confirmed:true,
      reason:"Fictional isolated lifecycle test",
      ...extra
    },{actor});
  }

  async function decision(stage,extra={}){
    const current=await crm.history(id);

    const input=validateMilestone(current,{
      stage,
      confirmed:true,
      evidence:"Fictional independently verified decision",
      externalReference:"FICTIONAL-DECISION-001",
      humanDecisionConfirmed:true,
      ...extra
    });

    return crm.transition(id,input,actor);
  }

  let counter=0;

  async function milestone(track,status,extra={}){
    return recordParallelMilestone(crm,id,{
      track,
      status,
      confirmed:true,
      evidence:"Fictional isolated milestone evidence",
      eventId:"fictional_lifecycle_"+(++counter),
      ...extra
    },actor);
  }

  async function review(){
    await progress("application-invited",{
      applicationUrl:"https://example.test/application",
      externalDeliveryConfirmed:true
    });

    await progress("application-received",{
      submissionReference:"FICTIONAL-APPLICATION-001"
    });

    await progress("application-review");
  }

  async function approve(){
    await review();
    await decision("APPROVED");
  }

  return {
    crm,store,id,progress,decision,
    milestone,review,approve
  };
}

const requirements=[
  ["lease","prepared"],
  ["lease","sent"],
  ["lease","signed"],
  ["rentredi","invited"],
  ["rent","due"],
  ["rent","received"],
  ["rent","verified"],
  ["deposit","due"],
  ["deposit","received"],
  ["deposit","verified"],
  ["disclosures","delivered"],
  ["possession","lawful-ready"]
];

describe.each(["virginia","ziegler"])(
  "Phase26.5 fictional lifecycle: %s",
  targetId=>{

    test("direct application through physical possession",async()=>{
      const f=await fixture(targetId);

      await f.review();

      let e=await f.crm.history(f.id);

      expect(e.stage).toBe("UNDER_LANDLORD_REVIEW");
      expect(e.application.status).toBe("under-review");
      expect(e.handoff).toBeUndefined();

      await expect(
        f.milestone("lease","prepared")
      ).rejects.toHaveProperty("status",409);

      await f.decision("APPROVED");

      e=await f.crm.history(f.id);

      expect(e.stage).toBe("APPROVED");
      expect(e.handoff.decision.status).toBe("approved");

      await expect(
        f.milestone("keys","released")
      ).rejects.toHaveProperty("status",409);

      for(const [track,status] of requirements){
        await f.milestone(track,status);
      }

      const ready=evaluatePossessionReadiness(
        await f.crm.history(f.id)
      );

      expect(ready.eligibleForOwnerReview).toBe(true);
      expect(ready.keysReleased).toBe(false);
      expect(ready.keysAuthorized).toBe(false);

      await f.milestone("keys","released");

      await expect(
        f.milestone("checklist","copy-delivered")
      ).rejects.toHaveProperty("status",409);

      await f.milestone("checklist","signed-recorded");
      await f.milestone("checklist","copy-delivered");

      e=await f.crm.history(f.id);

      const final=evaluatePossessionReadiness(e);

      expect(final.keysReleased).toBe(true);
      expect(final.checklistStatus).toBe("copy-delivered");
      expect(e.parallelMoveIn.events).toHaveLength(15);

      expect(e.stage).toBe("APPROVED");

      expect(e.history.map(h=>h.stage)).toEqual([
        "CONTACT_CAPTURED",
        "APPLICATION_INVITED",
        "APPLICATION_RECEIVED",
        "UNDER_LANDLORD_REVIEW",
        "APPROVED"
      ]);

      expect(await f.store.list("bookings")).toEqual([]);
      expect(await f.store.list("tasks")).toEqual([]);

      const audits=await f.store.list("audits",100);

      expect(audits.filter(
        a=>a.entityId===f.id &&
           a.type==="parallel-move-in-milestone"
      )).toHaveLength(15);
    });

    test("cannot approve without independent confirmation",async()=>{
      const f=await fixture(targetId);
      await f.review();

      await expect(
        f.decision("APPROVED",{
          humanDecisionConfirmed:false
        })
      ).rejects.toHaveProperty("status",403);

      expect((await f.crm.history(f.id)).stage)
        .toBe("UNDER_LANDLORD_REVIEW");
    });

    test("denied application cannot enter leasing",async()=>{
      const f=await fixture(targetId);
      await f.review();
      await f.decision("DENIED");

      await expect(
        f.milestone("lease","prepared")
      ).rejects.toHaveProperty("status",409);

      expect((await f.crm.history(f.id)).stage)
        .toBe("DENIED");
    });

    test("additional information can return to review",async()=>{
      const f=await fixture(targetId);
      await f.review();

      await f.decision("MORE_INFO_REQUESTED");

      await f.decision("UNDER_LANDLORD_REVIEW",{
        externalReference:"FICTIONAL-RESPONSE-001"
      });

      await f.decision("APPROVED",{
        externalReference:"FICTIONAL-FINAL-DECISION"
      });

      const e=await f.crm.history(f.id);

      expect(e.stage).toBe("APPROVED");
      expect(e.handoff.decision.status)
        .toBe("approved");
    });

    test("withdrawal preserves submitted application",async()=>{
      const f=await fixture(targetId);
      await f.review();

      const before=await f.crm.history(f.id);

      await f.progress("withdraw");

      const after=await f.crm.history(f.id);

      expect(after.stage).toBe("WITHDRAWN");
      expect(after.application).toEqual(before.application);

      expect(after.sessionEpoch)
        .not.toBe(before.sessionEpoch);

      await expect(
        f.milestone("lease","prepared")
      ).rejects.toHaveProperty("status",409);
    });

    test("guarded task creation invalidates stale progression",async()=>{
      const f=await fixture(targetId);

      const before=await f.store.get(
        "engagements",f.id
      );

      const task={
        id:"fictional_guarded_task_001",
        engagementId:f.id,
        status:"pending-approval",
        approved:false
      };

      expect(await createGuardedTask(
        f.store,task,before
      )).toBe(true);

      await expect(
        updateProgress(f.crm,f.id,{
          action:"withdraw",
          expectedVersion:before.version,
          confirmed:true,
          reason:"Fictional stale withdrawal"
        },{actor})
      ).rejects.toHaveProperty("status",409);

      const current=await inspectProgress(
        f.crm,f.id,{actor}
      );

      expect(current.version)
        .not.toBe(before.version);

      expect(current.actions)
        .not.toContain("withdraw");
    });

    test("lease signature alone cannot release keys",async()=>{
      const f=await fixture(targetId);
      await f.approve();

      await f.milestone("lease","prepared");
      await f.milestone("lease","sent");
      await f.milestone("lease","signed");

      await expect(
        f.milestone("keys","released")
      ).rejects.toHaveProperty("status",409);

      expect(
        evaluatePossessionReadiness(
          await f.crm.history(f.id)
        ).keysReleased
      ).toBe(false);
    });

  }
);
