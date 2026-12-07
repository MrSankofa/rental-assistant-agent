"use strict";

const {CRM}=require("./workflows");
const {MemoryStore}=require("./storage");

const {
  getPropertyEvent
}=require("./calendlyEventRegistry");

const {
  bookingId
}=require("./calendlyBookings");

const {
  assessMissedAppointments
}=require("./calendlyMissedAppointments");

async function fixture(propertyId="virginia"){
  const store=new MemoryStore();
  const crm=new CRM(store,"rental-staging");

  const approved=getPropertyEvent(propertyId);

  const email="missing-"+propertyId+"@example.test";

  const lead=await crm.intake({
    name:"Fictional Missed Appointment",
    email,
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
    {stage:"TOUR_OFFERED"},
    "staff"
  );

  const uri=
    "https://api.calendly.com/scheduled_events/missed-"+propertyId;

  const entry={
    propertyId,
    scheduledEvent:{
      uri,
      event_type:approved.eventTypeUri,
      event_memberships:[
        {user:approved.hostUri}
      ],
      status:"active",
      start_time:"2026-12-07T18:00:00Z",
      end_time:"2026-12-07T18:30:00Z"
    },
    invitee:{
      uri:uri+"/invitees/fictional-invitee",
      event:uri,
      status:"active",
      email,
      questions_and_answers:[{
        question:"Appointment purpose",
        answer:"Property tour"
      }]
    }
  };

  const id=bookingId(entry.invitee.uri);

  const contact=(
    await store.get("contacts",lead.contactId)
  ).value;

  const engagement=(
    await store.get(
      "engagements",lead.engagementId
    )
  ).value;

  const loadCandidates=jest.fn(async()=>({
    complete:true,
    contacts:[contact],
    engagements:[engagement]
  }));

  async function run(extra={}){
    return assessMissedAppointments(
      crm,{
        complete:true,
        appointments:[entry]
      },{
        loadCandidates,
        ...extra
      }
    );
  }

  return {
    crm,store,lead,entry,id,
    contact,engagement,run,loadCandidates
  };
}

describe.each(["virginia","ziegler"])(
  "Missed appointments: %s",
  propertyId=>{

    test("detects missing matched appointment without writing",async()=>{
      const f=await fixture(propertyId);

      const r=await f.run();

      expect(r.issues[0]).toMatchObject({
        bookingId:f.id,
        engagementId:f.lead.engagementId,
        classification:"missed-matched-appointment"
      });

      expect(await f.store.list("bookings"))
        .toEqual([]);

      expect((await f.crm.history(
        f.lead.engagementId
      )).stage).toBe("TOUR_OFFERED");
    });

    test("preserves unmatched appointment as review issue",async()=>{
      const f=await fixture(propertyId);

      const r=await f.run({
        loadCandidates:async()=>({
          complete:true,
          contacts:[],
          engagements:[]
        })
      });

      expect(r.issues[0]).toMatchObject({
        classification:"missed-unmatched-appointment",
        engagementId:null
      });
    });

    test("does not rewind application progression",async()=>{
      const f=await fixture(propertyId);

      f.engagement.stage="APPLICATION_RECEIVED";

      expect((await f.run()).issues[0])
        .toMatchObject({
          classification:"missed-appointment-stage-conflict"
        });
    });

    test("excludes real contact data from staging",async()=>{
      const f=await fixture(propertyId);

      f.entry.invitee.email="real@example.com";

      const r=await f.run();

      expect(r.excluded).toBe(1);
      expect(r.issues).toEqual([]);

      expect(f.loadCandidates)
        .not.toHaveBeenCalled();
    });

    test("detects missed cancellation",async()=>{
      const f=await fixture(propertyId);

      f.entry.invitee.status="canceled";

      await f.store.create(
        "bookings",f.id,{
          id:f.id,
          provider:"calendly",
          providerInviteeId:f.entry.invitee.uri,
          propertyId,
          engagementId:f.lead.engagementId,
          status:"scheduled"
        }
      );

      expect((await f.run()).issues[0])
        .toMatchObject({
          classification:"missed-provider-cancellation"
        });

      expect((await f.store.get(
        "bookings",f.id
      )).value.status).toBe("scheduled");
    });

  }
);

test.each(["virginia","ziegler"])(
  "uses actual CRM candidate lookup for %s",
  async propertyId=>{
    const f=await fixture(propertyId);

    const r=await assessMissedAppointments(
      f.crm,{
        complete:true,
        appointments:[f.entry]
      }
    );

    expect(r.issues).toEqual([
      expect.objectContaining({
        bookingId:f.id,
        engagementId:f.lead.engagementId,
        propertyId,
        classification:"missed-matched-appointment"
      })
    ]);

    expect(await f.store.list("bookings"))
      .toEqual([]);
  }
);

const {
  publishAppointmentSnapshot
}=require("./calendlyAppointmentSnapshot");

const {
  inspectAppointmentReview,
  confirmAppointmentPurpose
}=require("./appointmentReviews");

async function reviewedFixture(
  purpose="property-tour"
){
  const f=await fixture();

  const now=new Date(
    "2026-12-06T23:00:00Z"
  );

  const runId="fictional-review-aware-run";

  const actor=
    "staff:accounts.google.com:123456789";

  f.entry.invitee.questions_and_answers=[];

  const inventory={
    complete:true,
    from:"2026-11-22T23:00:00Z",
    through:"2027-01-05T23:00:00Z",
    appointments:[f.entry]
  };

  await publishAppointmentSnapshot(
    f.crm,inventory,{now,runId}
  );

  const inspection=await inspectAppointmentReview(
    f.crm,f.id,{actor,now}
  );

  await confirmAppointmentPurpose(
    f.crm,f.id,{
      purpose,
      confirmed:true,
      expectedVersion:inspection.expectedVersion,
      snapshotVersion:inspection.snapshotVersion
    },{actor,now}
  );

  async function assess(overrides={}){
    return assessMissedAppointments(
      f.crm,inventory,{
        now,
        runId,
        useLandlordReviews:true,
        ...overrides
      }
    );
  }

  return {
    ...f,now,inventory,assess
  };
}

test("confirmed rental tour no longer produces undocumented purpose exception",async()=>{
  const f=await reviewedFixture();

  const result=await f.assess();

  expect(result.landlordReviewsApplied)
    .toBe(1);

  expect(result.issues.map(
    i=>i.classification
  )).toEqual([
    "missed-matched-appointment"
  ]);
});

test("confirmed non-tour does not require rental association",async()=>{
  const f=await reviewedFixture(
    "other-appointment"
  );

  const result=await f.assess();

  expect(result.issues).toEqual([]);

  expect(result.landlordReviewsApplied)
    .toBe(1);
});

test("material appointment change invalidates previous purpose review",async()=>{
  const f=await reviewedFixture();

  f.entry.scheduledEvent.start_time=
    "2026-12-07T17:30:00Z";

  const result=await f.assess();

  expect(result.landlordReviewsApplied)
    .toBe(0);

  expect(result.issues[0].classification)
    .toBe("undocumented-appointment-purpose");
});

test("disabled review integration preserves previous behavior",async()=>{
  const f=await reviewedFixture();

  const result=await f.assess({
    useLandlordReviews:false
  });

  expect(result.issues[0].classification)
    .toBe("undocumented-appointment-purpose");
});

test("non-tour decision cannot hide provider cancellation discrepancy",async()=>{
  const f=await reviewedFixture(
    "other-appointment"
  );

  await f.store.create(
    "bookings",f.id,{
      id:f.id,
      provider:"calendly",
      providerInviteeId:f.entry.invitee.uri,
      propertyId:"virginia",
      engagementId:f.lead.engagementId,
      status:"scheduled"
    }
  );

  f.entry.invitee.status="canceled";

  const result=await f.assess();

  expect(result.issues[0].classification)
    .toBe("missed-provider-cancellation");
});

test("review-aware discovery does not import bookings",async()=>{
  const f=await reviewedFixture();

  await f.assess();

  expect(await f.store.list("bookings"))
    .toEqual([]);

  expect((await f.crm.history(
    f.lead.engagementId
  )).stage).toBe("TOUR_OFFERED");
});
