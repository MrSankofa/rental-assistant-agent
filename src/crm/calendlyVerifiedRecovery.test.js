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
  recoverVerifiedBooking
}=require("./calendlyVerifiedRecovery");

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
    PHASE27_CALENDLY_RECOVERY_ENABLED:"true"
  };

  const lead=await crm.intake({
    name:"Fictional Recovery Acceptance",
    email:"recovery-"+propertyId+"@example.test",
    preferredChannel:"email",
    domain:"rental",
    targetId:propertyId,
    source:"fictional-test",
    interest:"Property tour",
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

  const eventUri=
    "https://api.calendly.com/scheduled_events/fictional-event";

  const inviteeUri=eventUri+"/invitees/fictional-invitee";

  const event={
    type:"created",
    inviteeId:inviteeUri,
    engagementId:lead.engagementId,
    propertyId,
    email:"recovery-"+propertyId+"@example.test",
    startsAt:"2026-12-07T18:00:00Z",
    endsAt:"2026-12-07T18:30:00Z"
  };

  await processBooking(crm,event);

  const id=bookingId(inviteeUri);

  async function change(collection,id,patch){
    const row=await store.get(collection,id);

    await store.replace(
      collection,id,
      {...row.value,...patch},
      row.version
    );
  }

  await change("bookings",id,{
    crmSyncStatus:"pending"
  });

  const approved=getPropertyEvent(propertyId);

  const provider={
    scheduledEvent:{
      uri:eventUri,
      event_type:approved.eventTypeUri,
      event_memberships:[
        {user:approved.hostUri}
      ],
      status:"active",
      start_time:event.startsAt,
      end_time:event.endsAt
    },
    invitee:{
      uri:inviteeUri,
      event:eventUri,
      email:event.email,
      status:"active",
      questions_and_answers:[
        {
          question:"Appointment purpose",
          answer:"Property tour"
        }
      ]
    }
  };

  const fetchProviderResources=
    jest.fn(async()=>provider);

  async function run(extra={}){
    return recoverVerifiedBooking(crm,id,{
      env,now,fetchProviderResources,...extra
    });
  }

  async function snapshot(){
    return {
      bookings:await store.list("bookings"),
      engagements:await store.list("engagements"),
      contacts:await store.list("contacts"),
      audits:await store.list("audits"),
      tasks:await store.list("tasks")
    };
  }

  return {
    crm,store,env,lead,id,provider,
    change,run,snapshot,fetchProviderResources
  };
}

describe.each(["virginia","ziegler"])(
  "Verified recovery: %s",propertyId=>{

    test("recovers incomplete sync exactly once",async()=>{
      const f=await fixture(propertyId);

      expect(await f.run()).toMatchObject({
        status:"recovered",
        stage:"TOUR_SCHEDULED",
        deliveryEnabled:false
      });

      const before=await f.snapshot();

      expect(await f.run()).toMatchObject({
        status:"unchanged",
        changed:false
      });

      expect(await f.snapshot()).toEqual(before);

      expect(before.bookings[0].crmSyncStatus)
        .toBe("completed");

      expect(before.audits.filter(
        a=>a.type==="provider-verified-booking-recovery"
      )).toHaveLength(1);

      expect(before.tasks).toEqual([]);
    });

    test("recovers interrupted booking stage",async()=>{
      const f=await fixture(propertyId);

      await f.change(
        "engagements",f.lead.engagementId,{
          stage:"TOUR_OFFERED",
          activeTourBookingId:null
        }
      );

      expect(await f.run()).toMatchObject({
        status:"recovered",
        stage:"TOUR_SCHEDULED"
      });

      const e=await f.crm.history(
        f.lead.engagementId
      );

      expect(e.activeTourBookingId).toBe(f.id);

      expect(e.history.at(-1)).toMatchObject({
        actor:"system:calendly-reconciliation",
        stage:"TOUR_SCHEDULED"
      });
    });

    test("recovers provider-confirmed cancellation",async()=>{
      const f=await fixture(propertyId);

      await f.change("bookings",f.id,{
        status:"cancelled"
      });

      f.provider.invitee.status="canceled";

      expect(await f.run()).toMatchObject({
        status:"recovered",
        stage:"TOUR_CANCELLED"
      });

      expect((await f.crm.history(
        f.lead.engagementId
      )).activeTourBookingId).toBeNull();
    });

    test("rejects changed provider email",async()=>{
      const f=await fixture(propertyId);

      f.provider.invitee.email=
        "different@example.test";

      const before=await f.snapshot();

      expect(await f.run()).toMatchObject({
        status:"requires-review",
        reason:"provider-email-mismatch"
      });

      expect(await f.snapshot()).toEqual(before);
    });

    test("rejects wrong event ownership",async()=>{
      const f=await fixture(propertyId);

      f.provider.scheduledEvent.event_type=
        getPropertyEvent(
          propertyId==="virginia"
            ?"ziegler":"virginia"
        ).eventTypeUri;

      const before=await f.snapshot();

      expect(await f.run()).toMatchObject({
        reason:"provider-property-ownership-mismatch"
      });

      expect(await f.snapshot()).toEqual(before);
    });

    test("rejects changed appointment time",async()=>{
      const f=await fixture(propertyId);

      f.provider.scheduledEvent.start_time=
        "2026-12-07T17:00:00Z";

      const before=await f.snapshot();

      expect(await f.run()).toMatchObject({
        reason:"provider-appointment-time-mismatch"
      });

      expect(await f.snapshot()).toEqual(before);
    });

    test("rejects unverified tour purpose",async()=>{
      const f=await fixture(propertyId);

      f.provider.invitee.questions_and_answers=[];

      const before=await f.snapshot();

      expect(await f.run()).toMatchObject({
        reason:"provider-purpose-unverified"
      });

      expect(await f.snapshot()).toEqual(before);
    });

    test("rejects unconfirmed cancellation",async()=>{
      const f=await fixture(propertyId);

      await f.change("bookings",f.id,{
        status:"cancelled"
      });

      const before=await f.snapshot();

      expect(await f.run()).toMatchObject({
        reason:"provider-cancellation-unconfirmed"
      });

      expect(await f.snapshot()).toEqual(before);
    });

    test("provider failure leaves records unchanged",async()=>{
      const f=await fixture(propertyId);

      const before=await f.snapshot();

      expect(await f.run({
        fetchProviderResources:async()=>{
          throw Error("Unavailable");
        }
      })).toMatchObject({
        status:"retry-required",
        changed:false
      });

      expect(await f.snapshot()).toEqual(before);
    });

    test("refuses contact changes during provider lookup",async()=>{
      const f=await fixture(propertyId);

      const result=await f.run({
        fetchProviderResources:async()=>{
          await f.change(
            "contacts",f.lead.contactId,{
              email:"changed@example.test"
            }
          );

          return f.provider;
        }
      });

      expect(result).toMatchObject({
        reason:"crm-changed-during-verification",
        changed:false
      });

      expect((await f.store.get(
        "bookings",f.id
      )).value.crmSyncStatus).toBe("pending");
    });

    test("refuses concurrent withdrawal",async()=>{
      const f=await fixture(propertyId);

      const result=await f.run({
        fetchProviderResources:async()=>{
          await f.change(
            "engagements",f.lead.engagementId,{
              stage:"WITHDRAWN",
              activeTourBookingId:null
            }
          );

          return f.provider;
        }
      });

      expect(result.changed).toBe(false);

      expect((await f.crm.history(
        f.lead.engagementId
      )).stage).toBe("WITHDRAWN");
    });

    test("never assumes attendance after elapsed appointment",async()=>{
      const f=await fixture(propertyId);

      const result=await f.run({
        now:new Date("2026-12-08T18:00:00Z")
      });

      expect(result.status).toBe("recovered");

      expect((await f.crm.history(
        f.lead.engagementId
      )).stage).toBe("TOUR_SCHEDULED");
    });

    test("simultaneous recovery creates one audit",async()=>{
      const f=await fixture(propertyId);

      const results=await Promise.all([
        f.run(),f.run()
      ]);

      expect(results.filter(r=>r.changed))
        .toHaveLength(1);

      expect((await f.store.list("audits")).filter(
        a=>a.type==="provider-verified-booking-recovery"
      )).toHaveLength(1);
    });

  }
);

test("requires explicit recovery feature gate",async()=>{
  const f=await fixture();

  await expect(f.run({
    env:{
      ...f.env,
      PHASE27_CALENDLY_RECOVERY_ENABLED:"false"
    }
  })).rejects.toHaveProperty("status",403);

  expect(f.fetchProviderResources)
    .not.toHaveBeenCalled();
});

test("rejects mismatched database",async()=>{
  const f=await fixture();

  f.store.databaseId="rental-leads-prod";

  await expect(f.run())
    .rejects.toHaveProperty("status",403);
});

test("production requires separate authorization",async()=>{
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

test("rejects enabled outbound delivery",async()=>{
  const f=await fixture();

  await expect(f.run({
    env:{
      ...f.env,
      CRM_DELIVERY_MODE:"live"
    }
  })).rejects.toHaveProperty("status",403);
});
