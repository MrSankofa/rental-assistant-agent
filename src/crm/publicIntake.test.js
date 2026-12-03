"use strict";
const {intakeStatus,requireIntakeRequest,acceptPublicInquiry}=require("./publicIntake");
const {MemoryStore}=require("./storage");
const {CRM}=require("./workflows");
const live={
 K_SERVICE:"rental-assistant-live-candidate",
 GOOGLE_CLOUD_PROJECT:"altruistic-platform",
 CRM_BACKEND:"firestore",CRM_DATABASE:"rental-leads-prod",CRM_SCOPE:"rental-live",
 CRM_PUBLIC_INTAKE_ENABLED:"true",CRM_REAL_INTAKE_ENABLED:"true",
 PUBLIC_ORIGIN:"https://altruisticdevelopment.com",
 CRM_PRIVACY_URL:"https://altruisticdevelopment.com/privacy/",
 CRM_TURNSTILE_SITE_KEY:"0x4AAAAAexampleSiteKey",CRM_TURNSTILE_SECRET:"exampleSecret0123456789"
};
const staging={
 K_SERVICE:"rental-assistant-staging",CRM_STAGING_TEST_MODE:"true",
 CRM_PUBLIC_INTAKE_ENABLED:"true",CRM_BACKEND:"firestore",
 CRM_DATABASE:"rental-email-staging",CRM_SCOPE:"rental-staging",
 GOOGLE_CLOUD_PROJECT:"altruistic-platform",
 PUBLIC_ORIGIN:"https://8080-cs-example-default.cs-us-east1.cloudshell.dev"
};
const headers=origin=>({origin,"content-type":"application/json","sec-fetch-site":"same-origin"});
const lead={
 name:"Fictional Public",email:"fictional-public@example.test",phone:"",
 domain:"rental",targetId:"ziegler",interest:"Tour inquiry",
 preferredChannel:"email",consent:{recording:true,email:false,sms:false}
};
const lookup=()=>({found:true,property:{available:true}});
describe("public intake route orchestration without external I/O",()=>{
 test("staging remains fictional-only and live mode remains off by default",()=>{
  expect(intakeStatus(staging,true)).toMatchObject({publicIntakeEnabled:true,stagingTestMode:true,realIntakeEnabled:false});
  expect(intakeStatus(live,true)).toMatchObject({publicIntakeEnabled:true,stagingTestMode:false,realIntakeEnabled:true});
  expect(intakeStatus({...live,CRM_REAL_INTAKE_ENABLED:"false"},true).publicIntakeEnabled).toBe(false);
  expect(intakeStatus({...live,CRM_DATABASE:"rental-email-staging"},true).publicIntakeEnabled).toBe(false);
  expect(intakeStatus({...live,CRM_TURNSTILE_SECRET:""},true).publicIntakeEnabled).toBe(false);
 });
 test("requires exact origin and JSON MIME type before any database write",()=>{
  expect(()=>requireIntakeRequest(headers(live.PUBLIC_ORIGIN),live.PUBLIC_ORIGIN)).not.toThrow();
  for(const bad of [
   headers("https://evil.example"),
   {origin:live.PUBLIC_ORIGIN,"content-type":"text/plain"},
   {"content-type":"application/json"},
   {...headers(live.PUBLIC_ORIGIN),"sec-fetch-site":"cross-site"}
  ]) {
    let thrown;
    try { requireIntakeRequest(bad, live.PUBLIC_ORIGIN); }
    catch (error) { thrown = error; }
    expect(thrown).toHaveProperty("status", 403);
  }
 });
 test("real inquiry persists once with private public acknowledgement",async()=>{
  const crm=new CRM(new MemoryStore(),"rental-live");
  const verify=jest.fn(async()=>true);
  const request={env:live,crm,headers:headers(live.PUBLIC_ORIGIN),body:lead,lookupProperty:lookup,verify};
  const first=await acceptPublicInquiry(request);
  const second=await acceptPublicInquiry(request);
  expect(first).toEqual({received:true,message:expect.any(String)});
  expect(second).toEqual(first);
  expect(await crm.listContacts()).toHaveLength(1);
  expect(await crm.listEngagements()).toHaveLength(1);
  expect((await crm.listEngagements())[0].stage).toBe("TOUR_OFFERED");
  expect(verify).toHaveBeenCalledTimes(2);
 });
 test("does not persist invalid fields or accept real people in staging",async()=>{
  const realCrm=new CRM(new MemoryStore(),"rental-live");
  await expect(acceptPublicInquiry({
   env:live,crm:realCrm,headers:headers(live.PUBLIC_ORIGIN),
   body:{...lead,consent:{recording:false,email:false,sms:false}},lookupProperty:lookup
  })).rejects.toHaveProperty("status",400);
  expect(await realCrm.listContacts()).toHaveLength(0);
  const stageCrm=new CRM(new MemoryStore(),"rental-staging");
  await expect(acceptPublicInquiry({
   env:staging,crm:stageCrm,headers:headers(staging.PUBLIC_ORIGIN),
   body:{...lead,name:"Real Person",email:"person@gmail.com"},lookupProperty:lookup
  })).rejects.toHaveProperty("status",400);
  expect(await stageCrm.listContacts()).toHaveLength(0);
 });
 test("rejects unconfigured environments without writing",async()=>{
  const crm=new CRM(new MemoryStore(),"rental-live");
  await expect(acceptPublicInquiry({
   env:{...live,CRM_REAL_INTAKE_ENABLED:"false"},crm,
   headers:headers(live.PUBLIC_ORIGIN),body:lead,lookupProperty:lookup
  })).rejects.toHaveProperty("status",503);
  expect(await crm.listContacts()).toHaveLength(0);
 });
});

test("real intake fails closed when human verification fails",async()=>{
 const crm=new CRM(new MemoryStore(),"rental-live");
 await expect(acceptPublicInquiry({env:live,crm,headers:headers(live.PUBLIC_ORIGIN),body:lead,
 lookupProperty:lookup,verify:async()=>{throw Object.assign(new Error("Human verification required"),{status:403})}
 })).rejects.toHaveProperty("status",403);
 expect(await crm.listContacts()).toHaveLength(0);
});

test("verified production tour inquiry returns a trusted booking link", async () => {
  const crm = new CRM(new MemoryStore(),"rental-live");
  const propertyLookup = () => ({
    found:true,
    property:{
      available:true,
      showingUrl:"https://calendly.com/altruistic-re/dearborn-heights-rental"
    }
  });

  const request = {
    env:live,
    crm,
    headers:headers(live.PUBLIC_ORIGIN),
    body:lead,
    lookupProperty:propertyLookup,
    verify:async()=>true
  };

  const first = await acceptPublicInquiry(request);
  const second = await acceptPublicInquiry(request);

  expect(first).toEqual({
    received:true,
    message:expect.any(String),
    nextSteps:{
      propertyId:"ziegler",
      showingAvailable:true,
      showingUrl:
        "https://calendly.com/altruistic-re/dearborn-heights-rental",
      bookingRecorded:false
    }
  });

  expect(second).toEqual(first);
  expect(await crm.listContacts()).toHaveLength(1);
  expect(await crm.listEngagements()).toHaveLength(1);
  expect((await crm.listEngagements())[0].stage)
    .toBe("TOUR_OFFERED");
});

test("general inquiry never receives a tour offer", async () => {
  const crm = new CRM(new MemoryStore(),"rental-live");

  const result = await acceptPublicInquiry({
    env:live,
    crm,
    headers:headers(live.PUBLIC_ORIGIN),
    body:{
      ...lead,
      interest:"General property question"
    },
    lookupProperty:()=>({
      found:true,
      property:{
        available:true,
        showingUrl:
          "https://calendly.com/altruistic-re/dearborn-heights-rental"
      }
    }),
    verify:async()=>true
  });

  expect(result.nextSteps).toBeUndefined();
  expect((await crm.listEngagements())[0].stage)
    .toBe("CONTACT_CAPTURED");
});

test("unsafe scheduling URL is never returned", async () => {
  const crm = new CRM(new MemoryStore(),"rental-live");

  const result = await acceptPublicInquiry({
    env:live,
    crm,
    headers:headers(live.PUBLIC_ORIGIN),
    body:lead,
    lookupProperty:()=>({
      found:true,
      property:{
        available:true,
        showingUrl:"https://example.com/redirect"
      }
    }),
    verify:async()=>true
  });

  expect(result.nextSteps).toBeUndefined();
  expect((await crm.listEngagements())[0].stage)
    .toBe("TOUR_OFFERED");
});

describe("Phase 25D Detroit production intake", () => {
  const detroitLookup = id => ({
    found: id === "virginia" || id === "ziegler",
    property: {
      available: id === "ziegler",
      anticipatedAvailableFrom:
        id === "virginia" ? "2026-12-25" : undefined,
      showingUrl: id === "ziegler"
        ? "https://calendly.com/altruistic-re/dearborn-heights-rental"
        : ""
    }
  });

  test("Detroit inquiry remains staff-reviewed without a booking link", async () => {
    const crm = new CRM(new MemoryStore(), "rental-live");

    const result = await acceptPublicInquiry({
      env: live,
      crm,
      headers: headers(live.PUBLIC_ORIGIN),
      body: {...lead, targetId: "virginia"},
      lookupProperty: detroitLookup,
      verify: async () => true
    });

    expect(result.received).toBe(true);
    expect(result.nextSteps).toBeUndefined();

    const engagements = await crm.listEngagements();

    expect(engagements).toHaveLength(1);
    expect(engagements[0]).toMatchObject({
      targetId: "virginia",
      stage: "CONTACT_CAPTURED"
    });
  });

  test("one prospect can inquire about both properties", async () => {
    const crm = new CRM(new MemoryStore(), "rental-live");

    for (const targetId of ["ziegler", "virginia"]) {
      await acceptPublicInquiry({
        env: live,
        crm,
        headers: headers(live.PUBLIC_ORIGIN),
        body: {
          ...lead,
          targetId,
          interest: "General property question"
        },
        lookupProperty: detroitLookup,
        verify: async () => true
      });
    }

    expect(await crm.listContacts()).toHaveLength(1);

    const engagements = await crm.listEngagements();

    expect(engagements).toHaveLength(2);
    expect(engagements.map(x => x.targetId).sort())
      .toEqual(["virginia", "ziegler"]);
  });

  test("Detroit cannot bypass human verification", async () => {
    const crm = new CRM(new MemoryStore(), "rental-live");

    await expect(acceptPublicInquiry({
      env: live,
      crm,
      headers: headers(live.PUBLIC_ORIGIN),
      body: {...lead, targetId: "virginia"},
      lookupProperty: detroitLookup,
      verify: async () => {
        throw Object.assign(
          new Error("Human verification required"),
          {status: 403}
        );
      }
    })).rejects.toHaveProperty("status", 403);

    expect(await crm.listContacts()).toHaveLength(0);
  });
});

describe("Phase 26O7 Detroit scheduling integration",()=>{
  const {
    updateOffering
  }=require("./rentalInventory");

  const enabled={
    ...live,
    PHASE26_DETROIT_SCHEDULING_ENABLED:"true",
    PHASE26_DYNAMIC_INVENTORY_ENABLED:"true"
  };

  const detroitLookup=()=>({
    found:true,
    property:{
      available:false,
      anticipatedAvailableFrom:"2026-12-26"
    }
  });

  async function fixture(acceptingTourRequests=true){
    const crm=new CRM(new MemoryStore(),"rental-live");

    await updateOffering(
      crm,
      "virginia-2b",
      {
        rentCents:70000,
        acceptingInquiries:true,
        moveInStatus:"future",
        availableFrom:"2026-12-26",
        acceptingTourRequests,
        acceptingApplications:false,
        listingUrl:null,
        confirmed:true,
        expectedVersion:null
      },
      {
        actor:"staff:accounts.google.com:123456789"
      }
    );

    return crm;
  }

  function request(crm){
    return {
      env:enabled,
      crm,
      headers:headers(enabled.PUBLIC_ORIGIN),
      body:{
        ...lead,
        targetId:"virginia",
        interest:"Tour inquiry"
      },
      lookupProperty:detroitLookup,
      verify:async()=>true
    };
  }

  test("verified Detroit intake persists and returns the correct scheduling link",async()=>{
    const crm=await fixture();

    const result=await acceptPublicInquiry(
      request(crm)
    );

    expect(result.received).toBe(true);

    expect(result.nextSteps).toEqual({
      propertyId:"virginia",
      showingAvailable:true,
      showingUrl:
        "https://calendly.com/altruistic-re/detroit-rental",
      bookingRecorded:false,
      requiresStaffReconciliation:true
    });

    expect(await crm.listContacts()).toHaveLength(1);

    const engagements=await crm.listEngagements();

    expect(engagements).toHaveLength(1);

    expect(engagements[0]).toMatchObject({
      targetId:"virginia",
      stage:"CONTACT_CAPTURED"
    });
  });

  test("closed Detroit tours retain inquiry without exposing a scheduling link",async()=>{
    const crm=await fixture(false);

    const result=await acceptPublicInquiry(
      request(crm)
    );

    expect(result.received).toBe(true);
    expect(result.nextSteps).toBeUndefined();

    expect(await crm.listEngagements()).toHaveLength(1);
  });

  test("failed human verification cannot obtain scheduling or create a prospect",async()=>{
    const crm=await fixture();

    await expect(acceptPublicInquiry({
      ...request(crm),
      verify:async()=>{
        throw Object.assign(
          Error("Human verification required"),
          {status:403}
        );
      }
    })).rejects.toHaveProperty("status",403);

    expect(await crm.listContacts()).toHaveLength(0);
    expect(await crm.listEngagements()).toHaveLength(0);
  });
});

describe("Phase 26B Detroit intake to verified booking",()=>{

  const crypto=require("crypto");

  const {
    updateOffering
  }=require("./rentalInventory");

  const {
    dispatchCalendlyWebhook
  }=require("./calendlyDispatcher");

  const {
    getPropertyEvent
  }=require("./calendlyEventRegistry");

  const {
    makeCalendlyCandidateLookup
  }=require("./calendlyCandidates");

  const enabled={
    ...live,
    PHASE26_DYNAMIC_INVENTORY_ENABLED:"true",
    PHASE26_DETROIT_SCHEDULING_ENABLED:"true",
    PHASE26_DETROIT_RECONCILIATION_ENABLED:"true"
  };

  const signingKey=
    "fictional-complete-detroit-signing-key";

  const now=Date.parse("2026-12-03T22:00:00Z");

  const eventUri=
    "https://api.calendly.com/scheduled_events/"+
    "fictional-full-journey";

  const inviteeUri=
    eventUri+"/invitees/fictional-full-invitee";

  async function fixture(){
    const crm=new CRM(
      new MemoryStore(),
      "rental-live"
    );

    await updateOffering(
      crm,
      "virginia-2b",
      {
        rentCents:70000,
        acceptingInquiries:true,
        moveInStatus:"future",
        availableFrom:"2026-12-26",
        acceptingTourRequests:true,
        acceptingApplications:false,
        listingUrl:null,
        confirmed:true,
        expectedVersion:null
      },
      {
        actor:"staff:accounts.google.com:123456789"
      }
    );

    const request={
      env:enabled,
      crm,
      headers:headers(enabled.PUBLIC_ORIGIN),
      body:{
        ...lead,
        targetId:"virginia",
        interest:"Tour inquiry"
      },
      lookupProperty:()=>({
        found:true,
        property:{
          available:false,
          anticipatedAvailableFrom:"2026-12-26"
        }
      }),
      verify:jest.fn(async()=>true)
    };

    const approved=getPropertyEvent("virginia");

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
        email:lead.email,
        status:"active",
        questions_and_answers:[
          {
            question:"Appointment purpose",
            answer:"Property tour"
          }
        ]
      }
    };

    async function dispatch(type="created",overrides={}){
      const rawBody=Buffer.from(JSON.stringify({
        event:type==="created"
          ?"invitee.created":"invitee.canceled",
        payload:{
          uri:inviteeUri,
          event:eventUri,
          email:provider.invitee.email
        }
      }));

      const timestamp=String(
        Math.floor(now/1000)
      );

      const digest=crypto
        .createHmac("sha256",signingKey)
        .update(timestamp+".")
        .update(rawBody)
        .digest("hex");

      return dispatchCalendlyWebhook({
        crm,
        rawBody,
        signatureHeader:
          `t=${timestamp},v1=${digest}`,
        signingKey,
        expectedEventTypeUri:
          getPropertyEvent("ziegler").eventTypeUri,
        expectedHostUri:approved.hostUri,
        useApprovedRegistry:true,
        writesEnabled:true,
        matchedWritesEnabled:true,
        fetchProviderResources:async()=>provider,
        loadCrmCandidates:
          makeCalendlyCandidateLookup(crm),
        now,
        ...overrides
      });
    }

    return {
      crm,request,provider,dispatch
    };
  }

  test("verified public intake proceeds through booking and cancellation",async()=>{
    const f=await fixture();

    const result=await acceptPublicInquiry(
      f.request
    );

    expect(result.received).toBe(true);

    expect(result.nextSteps).toMatchObject({
      propertyId:"virginia",
      showingUrl:
        "https://calendly.com/altruistic-re/detroit-rental",
      bookingRecorded:false
    });

    const [engagement]=
      await f.crm.listEngagements();

    expect(engagement.stage)
      .toBe("TOUR_OFFERED");

    expect(await f.dispatch()).toMatchObject({
      status:"scheduled",
      crmUpdated:true
    });

    expect(
      (await f.crm.history(engagement.id)).stage
    ).toBe("TOUR_SCHEDULED");

    expect(
      await f.crm.store.list("bookings",10)
    ).toHaveLength(1);

    expect(
      (await f.dispatch()).status
    ).toBe("duplicate");

    f.provider.invitee.status="canceled";

    expect(
      (await f.dispatch("canceled")).status
    ).toBe("cancelled");

    expect(
      (await f.crm.history(engagement.id)).stage
    ).toBe("TOUR_CANCELLED");
  });

  test("existing intake without a verified offer cannot be booked automatically",async()=>{
    const f=await fixture();

    await acceptPublicInquiry({
      ...f.request,
      env:{
        ...enabled,
        PHASE26_DETROIT_RECONCILIATION_ENABLED:"false"
      }
    });

    expect(
      (await f.crm.listEngagements())[0].stage
    ).toBe("CONTACT_CAPTURED");

    expect(
      (await f.dispatch()).status
    ).toBe("requires-review");

    expect(
      await f.crm.store.list("bookings",10)
    ).toHaveLength(0);
  });

  test("different booking email cannot match the existing prospect",async()=>{
    const f=await fixture();

    await acceptPublicInquiry(f.request);

    f.provider.invitee.email=
      "different-fictional@example.test";

    expect(
      (await f.dispatch()).status
    ).toBe("requires-review");

    expect(
      (await f.crm.listEngagements())[0].stage
    ).toBe("TOUR_OFFERED");

    expect(
      await f.crm.store.list("bookings",10)
    ).toHaveLength(0);
  });

  test("verified Detroit event cannot advance a Dearborn engagement",async()=>{
    const f=await fixture();

    await acceptPublicInquiry({
      ...f.request,
      body:{
        ...f.request.body,
        targetId:"ziegler"
      },
      lookupProperty:()=>({
        found:true,
        property:{
          available:true,
          showingUrl:
            "https://calendly.com/altruistic-re/dearborn-heights-rental"
        }
      })
    });

    expect(
      (await f.dispatch()).status
    ).toBe("requires-review");

    expect(
      await f.crm.store.list("bookings",10)
    ).toHaveLength(0);
  });
});
