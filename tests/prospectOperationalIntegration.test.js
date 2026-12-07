"use strict";

const {CRM}=require("../src/crm/workflows");

const {
  MemoryStore
}=require("../src/crm/storage");

const {
  processBooking
}=require("../src/crm/calendlyBookings");

const {
  manageManualTour
}=require("../src/crm/manualTours");

const {
  loadProspectOperationalContext
}=require("../src/crm/prospectOperationalContext");

const {
  issueReturnLink,
  exchangeReturnLink,
  getProspectAuthorizationRows
}=require("../src/crm/prospectIdentity");

const {
  loadConversation,
  appendConversation
}=require("../src/crm/prospectConversation");

const {
  loadProspectMemory
}=require("../src/crm/prospectMemory");

const email="fictional@example.test";

const now=new Date(
  "2026-12-06T23:00:00Z"
);

const startsAt="2026-12-07T23:00:00.000Z";
const endsAt="2026-12-07T23:30:00.000Z";

const inviteeId=
  "https://api.calendly.com/scheduled_events/fixture-event/invitees/fixture-invitee";

const actor=
  "staff:accounts.google.com:123456789";

async function fixture(propertyId="virginia"){
  const store=new MemoryStore();

  const crm=new CRM(
    store,"rental-staging"
  );

  const lead=await crm.intake({
    name:"Fictional Appointment Prospect",
    email,
    preferredChannel:"email",
    domain:"rental",
    targetId:propertyId,
    source:"fictional-test",
    consent:{
      recording:true,
      email:false,
      sms:false
    }
  },{origin:"staff"});

  const engagementId=lead.engagementId;

  async function engagement(){
    return store.get(
      "engagements",engagementId
    );
  }

  async function operational(){
    return loadProspectOperationalContext(
      store,(await engagement()).value,{
        now:now.getTime()
      }
    );
  }

  async function calendly(){
    await crm.transition(
      engagementId,{stage:"TOUR_OFFERED"}
    );

    return processBooking(crm,{
      type:"created",
      inviteeId,
      engagementId,
      propertyId,
      email,
      startsAt,
      endsAt
    });
  }

  async function manual(){
    const row=await engagement();

    return manageManualTour(
      crm,engagementId,{
        action:"schedule",
        confirmed:true,
        expectedVersion:row.version,
        requestId:"fictional-manual-tour-operation",
        source:"phone",
        startsAt,
        endsAt
      },{actor,now}
    );
  }

  return {
    store,crm,lead,engagementId,
    engagement,operational,
    calendly,manual
  };
}

test.each([
  "virginia",
  "ziegler"
])("actual Calendly booking is recognized for %s",async property=>{
  const f=await fixture(property);

  const result=await f.calendly();

  expect(result.status).toBe("scheduled");

  const row=await f.engagement();

  expect(row.value.activeTourBookingId)
    .toBe(result.bookingId);

  const context=await f.operational();

  expect(context.bookingRow.value.crmSyncStatus)
    .toBe("completed");

  expect(context.bookingRow.value.contactId)
    .toBeUndefined();

  expect(context.appointment).toEqual({
    status:"upcoming",
    startsAt,
    endsAt,
    timeZone:"America/Detroit",
    source:"crm-confirmed-booking"
  });
});

test.each([
  "virginia",
  "ziegler"
])("actual manual tour is recognized for %s",async property=>{
  const f=await fixture(property);

  const result=await f.manual();

  expect(result.status).toBe("scheduled");

  const row=await f.engagement();

  expect(row.value.activeTourBookingId)
    .toBe(result.bookingId);

  const context=await f.operational();

  expect(context.appointment).toEqual({
    status:"upcoming",
    startsAt,
    endsAt,
    timeZone:"America/Detroit",
    source:"staff-recorded-booking"
  });
});

test("actual cancellation removes active appointment guidance",async()=>{
  const f=await fixture();

  await f.calendly();

  const result=await processBooking(
    f.crm,{
      type:"canceled",
      inviteeId
    }
  );

  expect(result.status).toBe("cancelled");

  expect((await f.operational()).appointment)
    .toEqual({
      status:"not-currently-scheduled"
    });
});

test("actual manual cancellation removes active appointment guidance",async()=>{
  const f=await fixture();

  const tour=await f.manual();

  const row=await f.engagement();

  await manageManualTour(
    f.crm,f.engagementId,{
      action:"cancel",
      confirmed:true,
      expectedVersion:row.version,
      requestId:"fictional-manual-cancellation",
      bookingId:tour.bookingId
    },{actor,now}
  );

  expect((await f.operational()).appointment)
    .toEqual({
      status:"not-currently-scheduled"
    });
});

test("invalid Calendly provider reference requires review",async()=>{
  const f=await fixture();

  await f.calendly();

  const before=await f.operational();

  const row=before.bookingRow;

  await f.store.replace(
    "bookings",row.value.id,{
      ...row.value,
      providerInviteeId:
        "https://api.calendly.com/scheduled_events/other-event/invitees/other-invitee"
    },row.version
  );

  expect((await f.operational()).appointment.status)
    .toBe("confirmation-required");
});

test("booking version change blocks stale authenticated response",async()=>{
  const f=await fixture();

  await f.calendly();

  const link=await issueReturnLink(
    f.store,{
      contactId:f.lead.contactId,
      engagementId:f.engagementId,
      email
    }
  );

  const session=await exchangeReturnLink(
    f.store,link.token
  );

  const authorizationRows=
    await getProspectAuthorizationRows(
      f.store,session.sessionToken
    );

  const context=
    await loadProspectOperationalContext(
      f.store,
      authorizationRows.engagementRow.value,{
        now:now.getTime()
      }
    );

  const memory=await loadProspectMemory(
    f.store,
    authorizationRows.engagementRow.value
  );

  const history=await loadConversation(
    f.store,f.engagementId
  );

  const row=context.bookingRow;

  await f.store.replace(
    "bookings",row.value.id,{
      ...row.value,
      status:"cancelled"
    },row.version
  );

  await expect(appendConversation(
    f.store,
    f.engagementId,
    history.version,[
      {
        role:"user",
        content:"I prefer room 2B."
      },
      {
        role:"assistant",
        content:"Your tour is confirmed."
      }
    ],{
      authorizationRows,
      engagementRow:
        authorizationRows.engagementRow,
      loadedMemory:memory,
      bookingRow:context.bookingRow
    }
  )).rejects.toMatchObject({
    status:409
  });

  expect(await f.store.list(
    "prospectconversations"
  )).toHaveLength(0);

  expect(await f.store.list(
    "prospect-memory"
  )).toHaveLength(0);
});
