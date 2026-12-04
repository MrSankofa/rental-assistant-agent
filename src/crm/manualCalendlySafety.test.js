"use strict";

const {CRM}=require("./workflows");
const {MemoryStore}=require("./storage");

const {
  manageManualTour
}=require("./manualTours");

const {
  processBooking,
  bookingId
}=require("./calendlyBookings");

const {
  planTourReminders
}=require("./tourReminderPlanner");

const actor="staff:accounts.google.com:123456789";

const now=new Date("2026-12-04T12:00:00Z");

async function fixture(propertyId="virginia"){
  const crm=new CRM(
    new MemoryStore(),"rental-staging"
  );

  const lead=await crm.intake({
    name:"Fictional Cross Provider",
    email:"cross-provider@example.test",
    domain:"rental",
    targetId:propertyId,
    preferredChannel:"email",
    source:"fictional",
    consent:{
      recording:true,
      email:false,
      sms:false
    }
  },{origin:"staff"});

  const engagementId=lead.engagementId;

  await crm.transition(
    engagementId,
    {stage:"TOUR_OFFERED"}
  );

  const inviteeId=
    "https://api.calendly.com/scheduled_events/"+
    "cross-test/invitees/cross-invitee";

  const created={
    type:"created",
    inviteeId,
    engagementId,
    propertyId,
    email:"cross-provider@example.test",
    startsAt:"2026-12-10T23:00:00Z",
    endsAt:"2026-12-10T23:30:00Z"
  };

  const canceled={
    type:"canceled",
    inviteeId
  };

  async function manual(action="schedule",fields={}){
    const row=await crm.store.get(
      "engagements",engagementId
    );

    return manageManualTour(
      crm,engagementId,{
        action,
        confirmed:true,
        expectedVersion:row.version,
        requestId:require("crypto").randomUUID(),
        ...(action==="schedule"
          ?{
            startsAt:"2026-12-11T23:00:00Z",
            endsAt:"2026-12-11T23:30:00Z",
            source:"phone"
          }:{}),
        ...fields
      },{actor,now}
    );
  }

  return {
    crm,
    engagementId,
    created,
    canceled,
    manual
  };
}

describe.each(["virginia","ziegler"])(
  "Cross-provider safety: %s",propertyId=>{

    test("Calendly booking claims appointment ownership",async()=>{
      const f=await fixture(propertyId);

      await processBooking(f.crm,f.created);

      const e=await f.crm.history(f.engagementId);

      expect(e.stage).toBe("TOUR_SCHEDULED");

      expect(e.activeTourBookingId)
        .toBe(bookingId(f.created.inviteeId));
    });

    test("Calendly cancellation releases ownership",async()=>{
      const f=await fixture(propertyId);

      await processBooking(f.crm,f.created);
      await processBooking(f.crm,f.canceled);

      const e=await f.crm.history(f.engagementId);

      expect(e.stage).toBe("TOUR_CANCELLED");
      expect(e.activeTourBookingId).toBeNull();
    });

    test("old cancellation cannot cancel a replacement manual tour",async()=>{
      const f=await fixture(propertyId);

      await processBooking(f.crm,f.created);
      await processBooking(f.crm,f.canceled);

      const manual=await f.manual();

      await processBooking(f.crm,f.canceled);

      const e=await f.crm.history(f.engagementId);

      expect(e.stage).toBe("TOUR_SCHEDULED");

      expect(e.activeTourBookingId)
        .toBe(manual.bookingId);
    });

    test("pending cancellation cannot rewind a newer manual booking",async()=>{
      const f=await fixture(propertyId);

      await processBooking(f.crm,f.created);
      await processBooking(f.crm,f.canceled);

      const manual=await f.manual();

      const id=bookingId(f.created.inviteeId);

      const row=await f.crm.store.get(
        "bookings",id
      );

      await f.crm.store.replace(
        "bookings",id,{
          ...row.value,
          crmSyncStatus:"pending"
        },row.version
      );

      await processBooking(f.crm,f.canceled);

      const e=await f.crm.history(f.engagementId);

      expect(e.stage).toBe("TOUR_SCHEDULED");

      expect(e.activeTourBookingId)
        .toBe(manual.bookingId);
    });

    test("manual scheduling rejects active Calendly tour",async()=>{
      const f=await fixture(propertyId);

      await processBooking(f.crm,f.created);

      await expect(f.manual())
        .rejects.toHaveProperty("status",409);
    });

    test("manual cancellation releases ownership",async()=>{
      const f=await fixture(propertyId);
      const manual=await f.manual();

      await f.manual("cancel",{
        bookingId:manual.bookingId
      });

      const e=await f.crm.history(f.engagementId);

      expect(e.activeTourBookingId).toBeNull();
      expect(e.stage).toBe("TOUR_CANCELLED");
    });

    test("manual appointment does not activate Calendly reminders",async()=>{
      const f=await fixture(propertyId);

      await f.manual();

      const e=await f.crm.history(f.engagementId);

      const bookings=await f.crm.store.list(
        "bookings",100
      );

      expect(planTourReminders(
        [e],bookings,{
          now:new Date("2026-12-10T12:00:00Z")
        }
      )).toEqual([]);
    });

    test("calendar workflow cannot take over manual ownership",async()=>{
      const f=await fixture(propertyId);
      const manual=await f.manual();

      await expect(f.crm.transition(
        f.engagementId,
        {
          stage:"TOUR_CANCELLED",
          bookingId:bookingId(f.created.inviteeId)
        },
        "calendar-verified"
      )).rejects.toHaveProperty("status",409);

      const e=await f.crm.history(f.engagementId);

      expect(e.activeTourBookingId)
        .toBe(manual.bookingId);
    });
  }
);

test("manual reschedule preserves booking ownership",async()=>{
  const f=await fixture();

  const initial=await f.manual();

  await f.manual("reschedule",{
    bookingId:initial.bookingId,
    startsAt:"2026-12-12T23:00:00Z",
    endsAt:"2026-12-12T23:30:00Z"
  });

  const e=await f.crm.history(f.engagementId);

  expect(e.activeTourBookingId)
    .toBe(initial.bookingId);

  expect(e.stage).toBe("TOUR_SCHEDULED");
});

test("manual audits retain standard audit metadata",async()=>{
  const f=await fixture();
  await f.manual();

  const audits=await f.crm.store.list(
    "audits",100
  );

  const audit=audits.find(
    a=>a.type==="manual-tour-schedule"
  );

  expect(audit).toMatchObject({
    entityId:f.engagementId,
    scope:"rental-staging",
    actor,
    details:{
      nextStage:"TOUR_SCHEDULED"
    }
  });

  expect(audit.at).toBe(now.toISOString());
});

function deferred(){
  let resolve;

  const promise=new Promise(r=>{
    resolve=r;
  });

  return {promise,resolve};
}

describe.each(["virginia","ziegler"])(
  "Concurrent appointment creation: %s",
  propertyId=>{

    test("manual commit wins before Calendly persists its booking",async()=>{
      const f=await fixture(propertyId);

      const paused=deferred();
      const resume=deferred();

      const originalCommit=
        f.crm.store.commit.bind(f.crm.store);

      let intercepted=false;

      f.crm.store.commit=async writes=>{
        if(!intercepted && writes.some(
          w=>w.operation==="create" &&
             w.collection==="bookings" &&
             w.value?.provider==="calendly"
        )){
          intercepted=true;
          paused.resolve();
          await resume.promise;
        }

        return originalCommit(writes);
      };

      const calendar=processBooking(
        f.crm,f.created
      ).then(
        value=>({value}),
        error=>({error})
      );

      await paused.promise;

      let manual;

      try{
        manual=await f.manual();
      }finally{
        resume.resolve();
      }

      const outcome=await calendar;

      expect(outcome.error).toBeUndefined();

      expect(outcome.value.status)
        .toBe("pending-review");

      const e=await f.crm.history(f.engagementId);

      expect(e.stage).toBe("TOUR_SCHEDULED");

      expect(e.activeTourBookingId)
        .toBe(manual.bookingId);

      const records=await f.crm.store.list(
        "bookings",100
      );

      expect(records.filter(
        b=>b.status==="scheduled"
      )).toHaveLength(1);

      const competing=records.find(
        b=>b.provider==="calendly"
      );

      expect(competing).toMatchObject({
        status:"pending-review",
        crmSyncStatus:"requires-review",
        reviewReason:"prospect-changed-during-booking",
        engagementId:null
      });
    });

    test("Calendly wins before manual atomic commit",async()=>{
      const f=await fixture(propertyId);

      const paused=deferred();
      const resume=deferred();

      const originalCommit=
        f.crm.store.commit.bind(f.crm.store);

      let intercepted=false;

      f.crm.store.commit=async writes=>{
        if(!intercepted && writes.some(
          w=>w.collection==="bookings" &&
             w.value.provider==="manual"
        )){
          intercepted=true;
          paused.resolve();
          await resume.promise;
        }

        return originalCommit(writes);
      };

      const manual=f.manual().then(
        value=>({value}),
        error=>({error})
      );

      await paused.promise;

      try{
        const result=await processBooking(
          f.crm,f.created
        );

        expect(result.status).toBe("scheduled");
      }finally{
        resume.resolve();
      }

      const outcome=await manual;

      expect(outcome.error?.status).toBe(409);

      const e=await f.crm.history(
        f.engagementId
      );

      expect(e.stage).toBe("TOUR_SCHEDULED");

      expect(e.activeTourBookingId)
        .toBe(bookingId(f.created.inviteeId));

      const records=await f.crm.store.list(
        "bookings",100
      );

      expect(records).toHaveLength(1);
      expect(records[0].provider).toBe("calendly");

      expect(await f.crm.store.list(
        "manualtouroperations",100
      )).toHaveLength(0);
    });

    test("persisted Calendly booking blocks manual creation",async()=>{
      const f=await fixture(propertyId);

      const paused=deferred();
      const resume=deferred();

      const originalTransition=
        f.crm.transition.bind(f.crm);

      f.crm.transition=async(...args)=>{
        if(args[1]?.stage==="TOUR_SCHEDULED"){
          paused.resolve();
          await resume.promise;
        }

        return originalTransition(...args);
      };

      const calendar=processBooking(
        f.crm,f.created
      ).then(
        value=>({value}),
        error=>({error})
      );

      await paused.promise;

      try{
        await expect(f.manual())
          .rejects.toHaveProperty("status",409);
      }finally{
        resume.resolve();
      }

      const result=await calendar;

      expect(result.error).toBeUndefined();

      expect(result.value.status)
        .toBe("scheduled");

      expect(await f.crm.store.list(
        "bookings",100
      )).toHaveLength(1);
    });
  }
);

describe.each(["virginia","ziegler"])(
  "Competing appointment cancellation: %s",
  propertyId=>{

    test("cancellation does not cancel the active manual appointment",async()=>{
      const f=await fixture(propertyId);

      const manual=await f.manual();

      const id=bookingId(f.created.inviteeId);

      await f.crm.store.create(
        "bookings",id,{
          id,
          provider:"calendly",
          providerInviteeId:f.created.inviteeId,
          engagementId:f.engagementId,
          propertyId,
          startsAt:f.created.startsAt,
          endsAt:f.created.endsAt,
          status:"pending-review",
          crmSyncStatus:"requires-review",
          reviewReason:"competing-tour-ownership",
          createdAt:now.toISOString(),
          updatedAt:now.toISOString()
        }
      );

      await processBooking(f.crm,f.canceled);

      const booking=await f.crm.store.get(
        "bookings",id
      );

      expect(booking.value).toMatchObject({
        status:"cancelled",
        crmSyncStatus:"requires-review"
      });

      const e=await f.crm.history(
        f.engagementId
      );

      expect(e.stage).toBe("TOUR_SCHEDULED");

      expect(e.activeTourBookingId)
        .toBe(manual.bookingId);

      await processBooking(f.crm,f.canceled);

      const afterRetry=await f.crm.history(
        f.engagementId
      );

      expect(afterRetry.activeTourBookingId)
        .toBe(manual.bookingId);

      expect(afterRetry.stage)
        .toBe("TOUR_SCHEDULED");
    });
  }
);
