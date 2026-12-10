"use strict";

const {CRM}=require("./workflows");
const {MemoryStore}=require("./storage");

const {
  processBooking,
  bookingId
}=require("./calendlyBookings");

const contactId="c_"+"a".repeat(40);
const engagementId="e_"+"b".repeat(40);

const event={
  type:"created",
  inviteeId:
    "https://api.calendly.com/scheduled_events/fictional-event/invitees/fictional-invitee",
  engagementId,
  propertyId:"virginia",
  email:"fictional@example.test",
  startsAt:"2026-12-15T15:00:00.000Z",
  endsAt:"2026-12-15T15:30:00.000Z"
};

async function fixture(suspended){
  const crm=new CRM(
    new MemoryStore(),
    "rental-staging"
  );

  const contact={
    id:contactId,
    scope:crm.scope,
    name:"Fictional Appointment Prospect",
    email:event.email,
    phone:"",
    identityEpoch:"fictional-epoch"
  };

  if(suspended){
    contact.identitySuspensions={
      email:{
        identityId:"ci_"+"c".repeat(40),
        suspendedAt:"2026-12-10T19:00:00.000Z",
        suspendedBy:
          "staff:accounts.google.com:123456789"
      }
    };
  }

  await crm.store.create(
    "contacts",contactId,contact
  );

  await crm.store.create(
    "engagements",engagementId,{
      id:engagementId,
      contactId,
      scope:crm.scope,
      domain:"rental",
      targetId:"virginia",
      stage:"TOUR_OFFERED",
      history:[],
      createdAt:"2026-12-10T19:00:00.000Z",
      updatedAt:"2026-12-10T19:00:00.000Z"
    }
  );

  return crm;
}

test("suspended email cannot acquire a new Calendly appointment",async()=>{
  const crm=await fixture(true);

  const before=await crm.store.get(
    "engagements",engagementId
  );

  await processBooking(crm,event);

  const after=await crm.store.get(
    "engagements",engagementId
  );

  expect(after.value.stage)
    .toBe("TOUR_OFFERED");

  expect(after.value.activeTourBookingId)
    .toBeUndefined();

  expect(after).toEqual(before);
});

test("suspended identity preserves provider event for reconciliation",async()=>{
  const crm=await fixture(true);

  await processBooking(crm,event);

  const booking=await crm.store.get(
    "bookings",
    bookingId(event.inviteeId)
  );

  expect(booking).not.toBeNull();

  expect(booking.value.crmSyncStatus)
    .not.toBe("completed");
});

test("ordinary verified primary email retains existing booking behavior",async()=>{
  const crm=await fixture(false);

  await processBooking(crm,event);

  const row=await crm.store.get(
    "engagements",engagementId
  );

  expect(row.value.stage)
    .toBe("TOUR_SCHEDULED");

  expect(row.value.activeTourBookingId)
    .toBe(bookingId(event.inviteeId));
});
