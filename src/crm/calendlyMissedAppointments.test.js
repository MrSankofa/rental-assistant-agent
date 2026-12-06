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
