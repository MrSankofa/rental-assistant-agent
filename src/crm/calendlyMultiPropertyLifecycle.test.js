"use strict";

const {
  processBooking,
  bookingId
}=require("./calendlyBookings");

const {
  MemoryStore
}=require("./storage");

const {
  CRM
}=require("./workflows");

const EMAIL="fictional-multi@example.test";

async function fixture(propertyId){
  const crm=new CRM(
    new MemoryStore(),
    "rental-staging"
  );

  await crm.intake({
    name:"Fictional Multi",
    email:EMAIL,
    phone:"",
    preferredChannel:"email",
    domain:"rental",
    targetId:propertyId,
    interest:"Tour inquiry",
    source:"rental-assistant-web",
    consent:{
      recording:true,
      email:false,
      sms:false
    }
  });

  const [engagement]=await crm.listEngagements();

  await crm.transition(
    engagement.id,
    {stage:"TOUR_OFFERED"},
    "verified-intake"
  );

  const event={
    type:"created",
    inviteeId:
      "https://api.calendly.com/scheduled_events/"+
      "fictional-event/invitees/fictional-invitee",
    propertyId,
    engagementId:engagement.id,
    email:EMAIL,
    startsAt:"2026-12-10T23:00:00Z",
    endsAt:"2026-12-10T23:30:00Z"
  };

  return {crm,event,engagement};
}

describe.each(["ziegler","virginia"])(
  "Approved property booking lifecycle: %s",
  propertyId=>{

    test("creates and synchronizes the correct booking",async()=>{
      const {crm,event,engagement}=
        await fixture(propertyId);

      const result=await processBooking(crm,event);

      expect(result.status).toBe("scheduled");

      const booking=await crm.store.get(
        "bookings",bookingId(event.inviteeId)
      );

      expect(booking.value).toMatchObject({
        propertyId,
        engagementId:engagement.id,
        status:"scheduled",
        crmSyncStatus:"completed"
      });

      expect(
        (await crm.history(engagement.id)).stage
      ).toBe("TOUR_SCHEDULED");
    });

    test("duplicate booking does not create another record",async()=>{
      const {crm,event}=await fixture(propertyId);

      await processBooking(crm,event);

      expect(
        (await processBooking(crm,event)).status
      ).toBe("duplicate");

      expect(
        await crm.store.list("bookings",10)
      ).toHaveLength(1);
    });

    test("cancellation updates the matched engagement",async()=>{
      const {crm,event,engagement}=
        await fixture(propertyId);

      await processBooking(crm,event);

      const cancelled=await processBooking(crm,{
        type:"canceled",
        inviteeId:event.inviteeId
      });

      expect(cancelled.status).toBe("cancelled");

      expect(
        (await crm.history(engagement.id)).stage
      ).toBe("TOUR_CANCELLED");
    });

    test("cannot schedule against another property's engagement",async()=>{
      const {crm,event,engagement}=
        await fixture(propertyId);

      const wrongProperty=
        propertyId==="ziegler"
          ?"virginia":"ziegler";

      const result=await processBooking(crm,{
        ...event,
        propertyId:wrongProperty
      });

      expect(result.status).toBe("pending-review");

      expect(
        (await crm.history(engagement.id)).stage
      ).toBe("TOUR_OFFERED");
    });

    test("unknown event property is rejected",async()=>{
      const {crm,event}=await fixture(propertyId);

      await expect(processBooking(crm,{
        ...event,
        propertyId:"unapproved-property"
      })).rejects.toHaveProperty("status",400);

      expect(
        await crm.store.list("bookings",10)
      ).toHaveLength(0);
    });

    test("incorrect email cannot advance the engagement",async()=>{
      const {crm,event,engagement}=
        await fixture(propertyId);

      const result=await processBooking(crm,{
        ...event,
        email:"unmatched@example.test"
      });

      expect(result.status).toBe("pending-review");

      expect(
        (await crm.history(engagement.id)).stage
      ).toBe("TOUR_OFFERED");
    });
  }
);
