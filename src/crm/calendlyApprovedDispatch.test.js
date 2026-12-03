"use strict";

const crypto=require("crypto");

const {CRM}=require("./workflows");
const {MemoryStore}=require("./storage");

const {
  dispatchCalendlyWebhook
}=require("./calendlyDispatcher");

const {
  getPropertyEvent
}=require("./calendlyEventRegistry");

const {
  makeCalendlyCandidateLookup
}=require("./calendlyCandidates");

const {bookingId}=require("./calendlyBookings");

const signingKey=
  "fictional-phase26-signing-key-123456";

const now=Date.parse("2026-12-03T20:00:00Z");

const email="fictional-approved@example.test";

const eventUri=
  "https://api.calendly.com/scheduled_events/"+
  "phase26-fictional-event";

const inviteeUri=
  eventUri+"/invitees/phase26-fictional-invitee";

async function fixture(propertyId){
  const crm=new CRM(
    new MemoryStore(),
    "rental-staging"
  );

  const approved=getPropertyEvent(propertyId);

  await crm.intake({
    name:"Fictional Approved Prospect",
    email,
    preferredChannel:"email",
    domain:"rental",
    targetId:propertyId,
    source:"phase26-fictional",
    interest:"Tour inquiry",
    consent:{
      recording:true,
      email:false,
      sms:false
    }
  },{origin:"staff"});

  const [engagement]=await crm.listEngagements();

  await crm.transition(
    engagement.id,
    {stage:"TOUR_OFFERED"},
    "verified-intake"
  );

  const provider={
    scheduledEvent:{
      uri:eventUri,
      event_type:approved.eventTypeUri,
      event_memberships:[
        {user:approved.hostUri}
      ],
      status:"active",
      start_time:"2026-12-10T23:00:00Z",
      end_time:"2026-12-10T23:30:00Z"
    },
    invitee:{
      uri:inviteeUri,
      event:eventUri,
      email,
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

  async function dispatch(type="created",overrides={}){
    const rawBody=Buffer.from(JSON.stringify({
      event:type==="created"
        ?"invitee.created":"invitee.canceled",
      payload:{
        uri:inviteeUri,
        event:eventUri,
        email
      }
    }));

    const timestamp=String(
      Math.floor(now/1000)
    );

    const signature=crypto
      .createHmac("sha256",signingKey)
      .update(timestamp+".")
      .update(rawBody)
      .digest("hex");

    return dispatchCalendlyWebhook({
      crm,
      rawBody,
      signatureHeader:
        `t=${timestamp},v1=${signature}`,
      signingKey,
      expectedEventTypeUri:
        getPropertyEvent("ziegler").eventTypeUri,
      expectedHostUri:
        getPropertyEvent("ziegler").hostUri,
      fetchProviderResources,
      loadCrmCandidates:
        makeCalendlyCandidateLookup(crm),
      writesEnabled:true,
      matchedWritesEnabled:true,
      useApprovedRegistry:true,
      now,
      ...overrides
    });
  }

  return {
    crm,
    engagement,
    provider,
    dispatch,
    fetchProviderResources
  };
}

describe.each(["ziegler","virginia"])(
  "Signed approved Calendly lifecycle: %s",
  propertyId=>{

    test("confirmed booking updates correct CRM engagement",async()=>{
      const f=await fixture(propertyId);

      expect(await f.dispatch()).toMatchObject({
        status:"scheduled",
        crmUpdated:true
      });

      expect(
        (await f.crm.history(f.engagement.id)).stage
      ).toBe("TOUR_SCHEDULED");

      const record=await f.crm.store.get(
        "bookings",bookingId(inviteeUri)
      );

      expect(record.value).toMatchObject({
        propertyId,
        engagementId:f.engagement.id,
        crmSyncStatus:"completed"
      });
    });

    test("duplicate webhook is idempotent",async()=>{
      const f=await fixture(propertyId);

      await f.dispatch();

      expect(
        (await f.dispatch()).status
      ).toBe("duplicate");

      expect(
        await f.crm.store.list("bookings",10)
      ).toHaveLength(1);
    });

    test("verified cancellation updates correct property",async()=>{
      const f=await fixture(propertyId);

      await f.dispatch();

      f.provider.invitee.status="canceled";

      expect(
        (await f.dispatch("canceled")).status
      ).toBe("cancelled");

      expect(
        (await f.crm.history(f.engagement.id)).stage
      ).toBe("TOUR_CANCELLED");
    });

    test("non-tour appointment purpose prevents CRM writes",async()=>{
      const f=await fixture(propertyId);

      f.provider.invitee.questions_and_answers=[
        {
          question:"Appointment purpose",
          answer:"Other appointment"
        }
      ];

      expect(await f.dispatch()).toMatchObject({
        status:"requires-review",
        reason:"appointment-purpose-not-tour",
        crmUpdated:false
      });

      expect(
        await f.crm.store.list("bookings",10)
      ).toHaveLength(0);
    });

    test("unapproved host prevents CRM writes",async()=>{
      const f=await fixture(propertyId);

      f.provider.scheduledEvent.event_memberships=[
        {
          user:"https://api.calendly.com/users/unapproved"
        }
      ];

      expect(
        (await f.dispatch()).status
      ).toBe("requires-review");

      expect(
        await f.crm.store.list("bookings",10)
      ).toHaveLength(0);
    });

    test("invalid signature prevents provider access",async()=>{
      const f=await fixture(propertyId);

      await expect(f.dispatch("created",{
        signatureHeader:
          "t=123,v1="+"0".repeat(64)
      })).rejects.toHaveProperty("status",401);

      expect(
        f.fetchProviderResources
      ).not.toHaveBeenCalled();
    });

    test("dry-run does not write confirmed bookings",async()=>{
      const f=await fixture(propertyId);

      expect(
        await f.dispatch("created",{
          writesEnabled:false
        })
      ).toMatchObject({
        status:"verified-dry-run",
        crmUpdated:false
      });

      expect(
        await f.crm.store.list("bookings",10)
      ).toHaveLength(0);

      expect(
        (await f.crm.history(f.engagement.id)).stage
      ).toBe("TOUR_OFFERED");
    });

    test("wrong property appointment is not matched",async()=>{
      const f=await fixture(propertyId);

      f.provider.scheduledEvent.event_type=
        getPropertyEvent(
          propertyId==="virginia"
            ?"ziegler":"virginia"
        ).eventTypeUri;

      expect(
        (await f.dispatch()).status
      ).toBe("requires-review");

      expect(
        await f.crm.store.list("bookings",10)
      ).toHaveLength(0);
    });
  }
);

test("Detroit requires explicit registry activation",async()=>{
  const f=await fixture("virginia");

  expect(
    (await f.dispatch("created",{
      useApprovedRegistry:false
    })).status
  ).toBe("requires-review");

  expect(
    await f.crm.store.list("bookings",10)
  ).toHaveLength(0);
});

describe.each(["ziegler","virginia"])(
  "Interrupted signed booking recovery: %s",
  propertyId=>{

    test("retried webhook completes interrupted CRM synchronization",async()=>{
      const f=await fixture(propertyId);

      const originalTransition=
        f.crm.transition.bind(f.crm);

      let failed=false;

      f.crm.transition=async(...args)=>{
        if(!failed){
          failed=true;
          throw Error("Simulated CRM interruption");
        }

        return originalTransition(...args);
      };

      await expect(f.dispatch())
        .rejects.toThrow("Simulated CRM interruption");

      const pending=await f.crm.store.get(
        "bookings",bookingId(inviteeUri)
      );

      expect(pending.value.crmSyncStatus)
        .toBe("pending");

      expect(
        (await f.crm.history(f.engagement.id)).stage
      ).toBe("TOUR_OFFERED");

      expect(await f.dispatch()).toMatchObject({
        status:"scheduled",
        crmUpdated:true
      });

      const completed=await f.crm.store.get(
        "bookings",bookingId(inviteeUri)
      );

      expect(completed.value.crmSyncStatus)
        .toBe("completed");

      expect(
        (await f.crm.history(f.engagement.id)).stage
      ).toBe("TOUR_SCHEDULED");

      expect(
        await f.crm.store.list("bookings",10)
      ).toHaveLength(1);
    });

    test("disabled writes cannot repair pending CRM state",async()=>{
      const f=await fixture(propertyId);

      f.crm.transition=async()=>{
        throw Error("Simulated interruption");
      };

      await expect(f.dispatch())
        .rejects.toThrow("Simulated interruption");

      expect(await f.dispatch("created",{
        writesEnabled:false
      })).toMatchObject({
        status:"verified-dry-run",
        crmUpdated:false
      });

      const pending=await f.crm.store.get(
        "bookings",bookingId(inviteeUri)
      );

      expect(pending.value.crmSyncStatus)
        .toBe("pending");
    });
  }
);
