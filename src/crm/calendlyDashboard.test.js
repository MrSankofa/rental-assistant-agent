"use strict";

const {CRM}=require("./workflows");
const {MemoryStore}=require("./storage");

const {
  processBooking
}=require("./calendlyBookings");

const {
  observeException
}=require("./calendlyExceptions");

const {
  buildCalendlyDashboard
}=require("./calendlyDashboard");

const now=new Date("2026-12-06T18:00:00Z");

async function fixture(){
  const store=new MemoryStore();
  store.databaseId="rental-email-staging";

  const crm=new CRM(store,"rental-staging");

  const env={
    K_SERVICE:"rental-assistant-staff-staging",
    GOOGLE_CLOUD_PROJECT:"altruistic-platform",
    CRM_BACKEND:"firestore",
    CRM_SCOPE:"rental-staging",
    CRM_DATABASE:"rental-email-staging",
    CRM_STAFF_ENABLED:"true",
    CRM_DELIVERY_MODE:"disabled",
    CRM_PRODUCTION_EMAIL_ENABLED:"false",
    PHASE26_ANGULAR_STAFF_ENABLED:"true",
    PHASE27_CALENDLY_DASHBOARD_ENABLED:"true"
  };

  const lead=await crm.intake({
    name:"Fictional Dashboard Appointment",
    email:"dashboard-calendly@example.test",
    preferredChannel:"email",
    domain:"rental",
    targetId:"virginia",
    source:"fictional-test",
    interest:"Tour",
    consent:{
      recording:true,
      email:false,
      sms:false
    }
  },{origin:"staff"});

  await crm.transition(
    lead.engagementId,
    {stage:"TOUR_OFFERED"},"staff"
  );

  const booking=await processBooking(crm,{
    type:"created",
    inviteeId:
      "https://api.calendly.com/scheduled_events/dashboard-event/invitees/dashboard-invitee",
    engagementId:lead.engagementId,
    propertyId:"virginia",
    email:"dashboard-calendly@example.test",
    startsAt:"2026-12-07T18:00:00Z",
    endsAt:"2026-12-07T18:30:00Z"
  });

  async function run(extra={}){
    return buildCalendlyDashboard(
      crm,{env,now,...extra}
    );
  }

  return {crm,store,env,lead,booking,run};
}

test("dashboard feature is disabled by default",async()=>{
  const f=await fixture();

  expect(await f.run({
    env:{
      ...f.env,
      PHASE27_CALENDLY_DASHBOARD_ENABLED:"false"
    }
  })).toBeNull();
});

test("projects upcoming appointment without writes",async()=>{
  const f=await fixture();

  const before=await f.store.get(
    "engagements",f.lead.engagementId
  );

  const result=await f.run();

  expect(result.coverage).toBe("complete");
  expect(result.counts.upcoming).toBe(1);
  expect(result.issues).toEqual([]);
  expect(result.attentionEngagementIds).toEqual([]);

  expect(await f.store.get(
    "engagements",f.lead.engagementId
  )).toEqual(before);
});

test("elapsed appointment enters attention queue",async()=>{
  const f=await fixture();

  const r=await f.run({
    now:new Date("2026-12-08T18:00:00Z")
  });

  expect(r.counts.outcomesRequired).toBe(1);

  expect(r.attentionEngagementIds)
    .toEqual([f.lead.engagementId]);

  expect(r.issues[0].label)
    .toBe("Tour outcome required");

  expect((await f.crm.history(
    f.lead.engagementId
  )).stage).toBe("TOUR_SCHEDULED");
});

test("incomplete inventory is not reported as healthy",async()=>{
  const f=await fixture();

  await f.store.create(
    "bookings","fictional_manual_extra",{
      id:"fictional_manual_extra",
      provider:"manual"
    }
  );

  const r=await f.run({limit:1});

  expect(r.coverage).toBe("unavailable");
  expect(r.counts).toBeNull();
});

test("storage failure degrades gracefully",async()=>{
  const f=await fixture();

  f.store.list=async()=>{
    throw Error("Storage temporarily unavailable");
  };

  expect(await f.run()).toMatchObject({
    coverage:"unavailable",
    counts:null
  });
});

test("retains previously detected unresolved exception",async()=>{
  const f=await fixture();

  await observeException(f.crm,{
    bookingId:f.booking.bookingId,
    engagementId:f.lead.engagementId,
    propertyId:"virginia",
    classification:"provider-unavailable",
    action:"verify-provider-before-recovery"
  },{
    now,
    runId:"fictional_dashboard_run"
  });

  const r=await f.run();

  expect(r.historicalExceptions)
    .toHaveLength(1);

  expect(r.historicalExceptions[0])
    .toMatchObject({
      requiresResolutionReview:true
    });

  expect(r.attentionEngagementIds)
    .toEqual([f.lead.engagementId]);
});

test("rejects public prospect service",async()=>{
  const f=await fixture();

  expect(await f.run({
    env:{
      ...f.env,
      K_SERVICE:"rental-assistant-live-candidate"
    }
  })).toBeNull();
});

test("rejects mismatched database",async()=>{
  const f=await fixture();

  f.store.databaseId="rental-leads-prod";

  expect(await f.run()).toBeNull();
});

test("live dashboard requires separate authorization",async()=>{
  const f=await fixture();

  f.crm.scope="rental-live";
  f.store.databaseId="rental-leads-prod";

  expect(await f.run({
    env:{
      ...f.env,
      K_SERVICE:"rental-assistant-staff-live",
      CRM_SCOPE:"rental-live",
      CRM_DATABASE:"rental-leads-prod",
      CRM_REAL_STAFF_ENABLED:"true"
    }
  })).toBeNull();
});

test("provider verification reason remains visible",async()=>{
  const f=await fixture();

  const id=f.booking.bookingId;

  const row=await f.store.get("bookings",id);

  await f.store.replace("bookings",id,{
    ...row.value,
    crmSyncStatus:"pending"
  },row.version);

  await observeException(f.crm,{
    bookingId:id,
    engagementId:f.lead.engagementId,
    propertyId:"virginia",
    classification:"provider-email-mismatch",
    action:"staff-review"
  },{
    now,
    runId:"fictional_provider_detail_run"
  });

  const report=await f.run();

  expect(report.issues[0].persistedExceptions)
    .toEqual([
      expect.objectContaining({
        classification:"provider-email-mismatch",
        label:"Appointment identity requires review"
      })
    ]);

  expect(report.attentionEngagementIds)
    .toEqual([f.lead.engagementId]);
});
