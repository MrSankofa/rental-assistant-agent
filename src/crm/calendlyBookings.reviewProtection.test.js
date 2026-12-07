"use strict";

const {CRM}=require("./workflows");

const {
  MemoryStore
}=require("./storage");

const {
  processBooking,
  bookingId
}=require("./calendlyBookings");

const {
  COLLECTION,
  reviewId
}=require("./appointmentReviews");

async function fixture(scope="rental-staging"){

  const crm=new CRM(
    new MemoryStore(),scope
  );

  const lead=await crm.intake({
    name:"Fictional Review Prospect",
    email:"booking-review@example.test",
    preferredChannel:"none",
    domain:"rental",
    targetId:"ziegler",
    source:"fictional-review-test",
    consent:{
      recording:true,
      email:false,
      sms:false
    }
  },{origin:"staff"});

  await crm.transition(
    lead.engagementId,{
      stage:"TOUR_OFFERED"
    },"staff"
  );

  const event={
    type:"created",
    inviteeId:
      "https://api.calendly.com/scheduled_events/"+
      "review-event/invitees/review-invitee",
    engagementId:lead.engagementId,
    propertyId:"ziegler",
    email:"booking-review@example.test",
    startsAt:"2026-12-10T18:00:00Z",
    endsAt:"2026-12-10T18:30:00Z"
  };

  const id=bookingId(event.inviteeId);

  async function review(
    purpose="other-appointment",
    overrides={}
  ){

    const key=reviewId(scope,id);

    return crm.store.create(
      COLLECTION,key,{
        id:key,
        scope,
        bookingId:id,
        propertyId:"ziegler",
        purpose,
        reviewedAt:
          "2026-12-07T14:00:00.000Z",
        ...overrides
      }
    );

  }

  return {
    crm,lead,event,id,review
  };

}

describe.each([
  "rental-staging",
  "rental-live"
])("Booking review protection: %s",scope=>{

  test("ordinary verified booking remains functional",async()=>{

    const f=await fixture(scope);

    const result=await processBooking(
      f.crm,f.event
    );

    expect(result.status).toBe("scheduled");

    expect((await f.crm.history(
      f.lead.engagementId
    )).stage).toBe("TOUR_SCHEDULED");

  });

  test("landlord non-tour review blocks automatic association",async()=>{

    const f=await fixture(scope);

    await f.review();

    const result=await processBooking(
      f.crm,f.event
    );

    expect(result.status)
      .toBe("pending-review");

    const booking=await f.crm.store.get(
      "bookings",f.id
    );

    expect(booking.value).toMatchObject({
      engagementId:null,
      status:"pending-review",
      crmSyncStatus:"requires-review",
      reviewReason:"landlord-purpose-review"
    });

    expect((await f.crm.history(
      f.lead.engagementId
    )).stage).toBe("TOUR_OFFERED");

  });

  test("concurrent landlord review prevents stale automatic association",async()=>{

    const f=await fixture(scope);

    const commit=f.crm.store.commit.bind(
      f.crm.store
    );

    let injected=false;

    f.crm.store.commit=async writes=>{

      if(!injected &&
         writes.some(write=>
           write.operation==="assertAbsent" &&
           write.collection===COLLECTION)){

        injected=true;

        await f.review(
          "other-appointment"
        );

      }

      return commit(writes);

    };

    const result=await processBooking(
      f.crm,f.event
    );

    expect(injected).toBe(true);

    expect(result.status)
      .toBe("pending-review");

    expect((await f.crm.history(
      f.lead.engagementId
    )).stage).toBe("TOUR_OFFERED");

    const booking=await f.crm.store.get(
      "bookings",f.id
    );

    expect(booking.value).toMatchObject({
      engagementId:null,
      status:"pending-review",
      crmSyncStatus:"requires-review"
    });

  });

  test("malformed review cannot authorize automatic association",async()=>{

    const f=await fixture(scope);

    await f.review(
      "property-tour",{
        scope:"unrelated-scope"
      }
    );

    const result=await processBooking(
      f.crm,f.event
    );

    expect(result.status)
      .toBe("pending-review");

    expect((await f.crm.history(
      f.lead.engagementId
    )).stage).toBe("TOUR_OFFERED");

  });

  test("superseded prospect cannot acquire a new booking",async()=>{

    const f=await fixture(scope);

    const row=await f.crm.store.get(
      "engagements",
      f.lead.engagementId
    );

    await f.crm.store.replace(
      "engagements",
      f.lead.engagementId,{
        ...row.value,
        supersededBy:"e_"+"f".repeat(40)
      },
      row.version
    );

    const result=await processBooking(
      f.crm,f.event
    );

    expect(result.status)
      .toBe("pending-review");

    const booking=await f.crm.store.get(
      "bookings",f.id
    );

    expect(booking.value.engagementId)
      .toBeNull();

    expect((await f.crm.history(
      f.lead.engagementId
    )).stage).toBe("TOUR_OFFERED");

  });

});

test("isolated memory booking scopes remain compatible",async()=>{

  const f=await fixture(
    "isolated-booking-test"
  );

  const result=await processBooking(
    f.crm,f.event
  );

  expect(result.status)
    .toBe("scheduled");

});

test("unsupported non-memory scope fails closed",async()=>{

  const f=await fixture(
    "isolated-booking-test"
  );

  const memory=f.crm.store;

  f.crm.store={
    get:memory.get.bind(memory),
    create:memory.create.bind(memory),
    replace:memory.replace.bind(memory),
    commit:memory.commit.bind(memory),
    list:memory.list.bind(memory)
  };

  await expect(processBooking(
    f.crm,f.event
  )).rejects.toMatchObject({
    status:503
  });

  expect(await memory.list("bookings"))
    .toHaveLength(0);

});
