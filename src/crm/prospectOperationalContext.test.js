"use strict";

const {
  MemoryStore
}=require("./storage");

const {
  safeAppointment,
  loadProspectOperationalContext
}=require("./prospectOperationalContext");

const {
  bookingId
}=require("./calendlyBookings");

const inviteeId=
  "https://api.calendly.com/scheduled_events/fixture-event/invitees/fixture-invitee";

const now=Date.parse(
  "2026-12-06T23:00:00Z"
);

const engagement={
  id:"e_"+"a".repeat(40),
  contactId:"c_"+"b".repeat(40),
  domain:"rental",
  targetId:"virginia",
  scope:"rental-staging",
  stage:"TOUR_SCHEDULED",
  activeTourBookingId:bookingId(inviteeId)
};

const booking={
  id:engagement.activeTourBookingId,
  provider:"calendly",
  providerInviteeId:inviteeId,
  engagementId:engagement.id,
  propertyId:"virginia",
  scope:"rental-staging",
  status:"scheduled",
  crmSyncStatus:"completed",
  startsAt:"2026-12-07T23:00:00.000Z",
  endsAt:"2026-12-07T23:30:00.000Z",
  privateNotes:"Confidential",
  inviteeId:"private-provider-reference"
};

function project(overrides={}){
  return safeAppointment({
    engagement,
    booking,
    now,
    ...overrides
  });
}

test("projects confirmed upcoming appointment",()=>{
  const result=project();

  expect(result).toEqual({
    status:"upcoming",
    startsAt:booking.startsAt,
    endsAt:booking.endsAt,
    timeZone:"America/Detroit",
    source:"crm-confirmed-booking"
  });

  expect(JSON.stringify(result))
    .not.toMatch(/Confidential|private-provider/);
});

test("missing booking requires confirmation",()=>{
  expect(project({
    booking:null
  })).toEqual({
    status:"confirmation-required"
  });
});

test("rejects unrelated prospect booking",()=>{
  expect(project({
    booking:{
      ...booking,
      contactId:"c_"+"d".repeat(40)
    }
  })).toEqual({
    status:"confirmation-required"
  });
});

test("rejects cross-property appointment",()=>{
  expect(project({
    booking:{
      ...booking,
      propertyId:"ziegler"
    }
  }).status).toBe("confirmation-required");
});

test("rejects cross-scope appointment",()=>{
  expect(project({
    booking:{
      ...booking,
      scope:"rental-live"
    }
  }).status).toBe("confirmation-required");
});

test("cancelled appointments are not upcoming",()=>{
  expect(project({
    booking:{
      ...booking,
      status:"cancelled"
    }
  }).status).toBe("confirmation-required");
});

test("incomplete synchronization requires confirmation",()=>{
  expect(project({
    booking:{
      ...booking,
      crmSyncStatus:"pending"
    }
  }).status).toBe("confirmation-required");
});

test("elapsed appointment does not imply attendance",()=>{
  expect(project({
    now:Date.parse(booking.endsAt)+1000
  })).toEqual({
    status:"outcome-unconfirmed"
  });
});

test("active appointment is classified in progress",()=>{
  expect(project({
    now:Date.parse(booking.startsAt)+1000
  }).status).toBe("in-progress");
});

test("invalid timestamps require confirmation",()=>{
  expect(project({
    booking:{
      ...booking,
      startsAt:"invalid"
    }
  }).status).toBe("confirmation-required");
});

test("later rental stage does not expose an old appointment",()=>{
  expect(project({
    engagement:{
      ...engagement,
      stage:"APPLICATION_RECEIVED"
    }
  })).toEqual({
    status:"not-currently-scheduled"
  });
});

test("loads only the associated booking",async()=>{
  const store=new MemoryStore();

  await store.create(
    "bookings",booking.id,booking
  );

  store.list=jest.fn(async()=>{
    throw Error("Collection scan forbidden");
  });

  const result=
    await loadProspectOperationalContext(
      store,engagement,{now}
    );

  expect(result.appointment.status)
    .toBe("upcoming");

  expect(result.bookingRow.version)
    .toBeDefined();

  expect(store.list).not.toHaveBeenCalled();
});

test("archived engagements cannot access operational context",async()=>{
  await expect(
    loadProspectOperationalContext(
      new MemoryStore(),{
        ...engagement,
        archivedAt:"2026-12-06T00:00:00Z"
      },{now}
    )
  ).rejects.toMatchObject({
    status:403
  });
});
