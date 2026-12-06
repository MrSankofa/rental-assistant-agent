"use strict";

const {CRM}=require("./workflows");
const {MemoryStore}=require("./storage");

const {
  processBooking,bookingId
}=require("./calendlyBookings");

const {
  getPropertyEvent
}=require("./calendlyEventRegistry");

const {
  runCalendlyReconciliation
}=require("./calendlyReconciliationRunner");

const now=new Date("2026-12-06T18:00:00Z");

async function fixture(propertyId="virginia"){
  const store=new MemoryStore();
  store.databaseId="rental-email-staging";

  const crm=new CRM(store,"rental-staging");

  const env={
    CRM_SCOPE:"rental-staging",
    CRM_DATABASE:"rental-email-staging",
    CRM_BACKEND:"firestore",
    GOOGLE_CLOUD_PROJECT:"altruistic-platform",
    CRM_DELIVERY_MODE:"disabled",
    CRM_PRODUCTION_EMAIL_ENABLED:"false",
    PHASE27_CALENDLY_RECONCILIATION_ENABLED:"true",
    PHASE27_CALENDLY_EXCEPTIONS_ENABLED:"true",
    PHASE27_CALENDLY_RECOVERY_ENABLED:"true"
  };

  const email="runner-"+propertyId+"@example.test";

  const lead=await crm.intake({
    name:"Fictional Reconciliation Runner",
    email,
    preferredChannel:"email",
    domain:"rental",
    targetId:propertyId,
    source:"fictional-test",
    interest:"Rental inquiry",
    consent:{
      recording:true,
      email:false,
      sms:false
    }
  },{origin:"staff"});

  await crm.transition(
    lead.engagementId,
    {stage:"TOUR_OFFERED"},
    "staff"
  );

  const uri=
    "https://api.calendly.com/scheduled_events/runner-test";

  const invitee=uri+"/invitees/runner-invitee";

  await processBooking(crm,{
    type:"created",
    inviteeId:invitee,
    engagementId:lead.engagementId,
    propertyId,
    email,
    startsAt:"2026-12-07T18:00:00Z",
    endsAt:"2026-12-07T18:30:00Z"
  });

  const id=bookingId(invitee);

  const row=await store.get("bookings",id);

  await store.replace("bookings",id,{
    ...row.value,
    crmSyncStatus:"pending"
  },row.version);

  const approved=getPropertyEvent(propertyId);

  const provider={
    scheduledEvent:{
      uri,
      event_type:approved.eventTypeUri,
      event_memberships:[{user:approved.hostUri}],
      status:"active",
      start_time:row.value.startsAt,
      end_time:row.value.endsAt
    },
    invitee:{
      uri:invitee,
      event:uri,
      email,
      status:"active",
      questions_and_answers:[{
        question:"Appointment purpose",
        answer:"Property tour"
      }]
    }
  };

  const fetchProviderResources=
    jest.fn(async()=>provider);

  async function run(extra={}){
    return runCalendlyReconciliation(crm,{
      env,
      now,
      runId:"fictional_runner_001",
      fetchProviderResources,
      ...extra
    });
  }

  async function snapshot(){
    const collections=[
      "bookings","engagements","contacts",
      "audits","tasks","calendly-exceptions",
      "calendly-observations"
    ];

    return Promise.all(
      collections.map(c=>store.list(c,1000))
    );
  }

  return {
    crm,store,env,id,run,provider,
    snapshot,fetchProviderResources
  };
}

describe.each(["virginia","ziegler"])(
  "Reconciliation runner: %s",propertyId=>{

    test("dry run performs no writes or provider calls",async()=>{
      const f=await fixture(propertyId);
      const before=await f.snapshot();

      const r=await f.run();

      expect(r.recoveryCandidates).toBe(1);
      expect(r.recovered).toBe(0);
      expect(r.exceptionsObserved).toBe(0);

      expect(f.fetchProviderResources)
        .not.toHaveBeenCalled();

      expect(await f.snapshot()).toEqual(before);
    });

    test("successful recovery creates no new exception",async()=>{
      const f=await fixture(propertyId);

      const r=await f.run({
        applyRecovery:true,
        persistExceptions:true
      });

      expect(r.recovered).toBe(1);
      expect(r.exceptionsCreated).toBe(0);
      expect(r.deliveryEnabled).toBe(false);

      expect(await f.store.list(
        "calendly-exceptions"
      )).toEqual([]);
    });

    test("provider mismatch produces one actionable exception",async()=>{
      const f=await fixture(propertyId);

      f.provider.invitee.email="wrong@example.test";

      const r=await f.run({
        applyRecovery:true,
        persistExceptions:true
      });

      expect(r.recoveryNeedsReview).toBe(1);
      expect(r.exceptionsCreated).toBe(1);

      const issues=await f.store.list(
        "calendly-exceptions"
      );

      expect(issues[0]).toMatchObject({
        classification:"provider-email-mismatch",
        status:"open",
        action:"staff-review"
      });

      expect((await f.store.get(
        "bookings",f.id
      )).value.crmSyncStatus).toBe("pending");
    });

    test("provider outage creates retryable exception",async()=>{
      const f=await fixture(propertyId);

      const r=await f.run({
        applyRecovery:true,
        persistExceptions:true,
        fetchProviderResources:async()=>{
          throw Error("Provider unavailable");
        }
      });

      expect(r.retryRequired).toBe(1);

      const issues=await f.store.list(
        "calendly-exceptions"
      );

      expect(issues[0].classification)
        .toBe("provider-unavailable");

      expect(issues[0].action)
        .toBe("verify-provider-before-recovery");
    });

    test("elapsed appointment requires a human outcome",async()=>{
      const f=await fixture(propertyId);

      const row=await f.store.get(
        "bookings",f.id
      );

      await f.store.replace("bookings",f.id,{
        ...row.value,
        crmSyncStatus:"completed"
      },row.version);

      const r=await f.run({
        now:new Date("2026-12-08T18:00:00Z"),
        persistExceptions:true
      });

      expect(r.issues[0].classification)
        .toBe("elapsed-awaiting-outcome");

      expect(r.recovered).toBe(0);

      expect(f.fetchProviderResources)
        .not.toHaveBeenCalled();
    });

  }
);

test("recovery flag must be explicitly enabled",async()=>{
  const f=await fixture();

  await expect(f.run({
    applyRecovery:true,
    env:{
      ...f.env,
      PHASE27_CALENDLY_RECOVERY_ENABLED:"false"
    }
  })).rejects.toHaveProperty("status",403);
});

test("exception writes require their own feature flag",async()=>{
  const f=await fixture();

  await expect(f.run({
    persistExceptions:true,
    env:{
      ...f.env,
      PHASE27_CALENDLY_EXCEPTIONS_ENABLED:"false"
    }
  })).rejects.toHaveProperty("status",403);
});

test("production runner requires explicit live gate",async()=>{
  const f=await fixture();

  f.crm.scope="rental-live";
  f.store.databaseId="rental-leads-prod";

  await expect(f.run({
    env:{
      ...f.env,
      CRM_SCOPE:"rental-live",
      CRM_DATABASE:"rental-leads-prod"
    }
  })).rejects.toHaveProperty("status",403);
});

test("incomplete inventory prevents reconciliation",async()=>{
  const f=await fixture();

  await f.store.create(
    "bookings","fictional_extra_booking",{
      id:"fictional_extra_booking",
      provider:"manual"
    }
  );

  const before=await f.snapshot();

  await expect(f.run({
    limit:1,
    persistExceptions:true,
    applyRecovery:true
  })).rejects.toThrow(
    "Incomplete reconciliation inventory"
  );

  expect(await f.snapshot()).toEqual(before);

  expect(f.fetchProviderResources)
    .not.toHaveBeenCalled();
});
