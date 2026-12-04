"use strict";

const {Readable}=require("stream");
const {CRM}=require("../crm/workflows");
const {MemoryStore}=require("../crm/storage");

const {
  manualToursEnabled,
  handleOwnerProspectRoute
}=require("./ownerProspectRoutes");

const actor="staff:accounts.google.com:123456789";

const env={
  K_SERVICE:"rental-assistant-staff-staging",
  GOOGLE_CLOUD_PROJECT:"altruistic-platform",
  CRM_STAFF_ENABLED:"true",
  CRM_BACKEND:"firestore",
  CRM_DATABASE:"rental-email-staging",
  CRM_SCOPE:"rental-staging",
  CRM_DELIVERY_MODE:"disabled",
  PHASE26_OWNER_PROSPECTS_ENABLED:"true",
  PHASE26_MANUAL_TOURS_ENABLED:"true",
  PUBLIC_ORIGIN:"https://staging.example.test"
};

async function fixture(){
  const crm=new CRM(
    new MemoryStore(),"rental-staging"
  );

  crm.store.databaseId=env.CRM_DATABASE;

  const lead=await crm.intake({
    name:"Fictional Manual API",
    email:"fictional-manual-api@example.test",
    preferredChannel:"email",
    domain:"rental",
    targetId:"virginia",
    source:"fictional",
    consent:{
      recording:true,
      email:false,
      sms:false
    }
  },{origin:"staff"});

  const engagementId=lead.engagementId;

  async function request({
    method="GET",
    environment=env,
    headers={},
    verifyActor=async()=>actor,
    body={}
  }={}){
    const req=Readable.from([
      Buffer.from(JSON.stringify(body))
    ]);

    req.method=method;
    req.headers={
      origin:env.PUBLIC_ORIGIN,
      "content-type":"application/json",
      "x-goog-iap-jwt-assertion":"fictional-jwt",
      ...headers
    };

    const res={
      writeHead:jest.fn(),
      end:jest.fn()
    };

    const handled=await handleOwnerProspectRoute({
      req,res,crm,
      env:environment,
      pathname:
        "/api/staff/prospects/by-engagement/"+
        engagementId+"/tours",
      verifyActor
    });

    return {
      handled,
      status:res.writeHead.mock.calls[0]?.[0],
      body:JSON.parse(res.end.mock.calls[0][0])
    };
  }

  async function schedule(overrides={}){
    const row=await crm.store.get(
      "engagements",engagementId
    );

    const start=new Date(Date.now()+86400000);

    return request({
      method:"POST",
      body:{
        action:"schedule",
        confirmed:true,
        requestId:require("crypto").randomUUID(),
        expectedVersion:row.version,
        startsAt:start.toISOString(),
        endsAt:new Date(
          start.getTime()+1800000
        ).toISOString(),
        source:"phone"
      },
      ...overrides
    });
  }

  return {crm,engagementId,request,schedule};
}

test("manual tour feature is opt-in",()=>{
  expect(manualToursEnabled(env)).toBe(true);

  expect(manualToursEnabled({
    ...env,
    PHASE26_MANUAL_TOURS_ENABLED:"false"
  })).toBe(false);
});

test("verified staff can load appointments",async()=>{
  const f=await fixture();
  const result=await f.request();

  expect(result.status).toBe(200);

  expect(result.body).toMatchObject({
    engagementId:f.engagementId,
    stage:"CONTACT_CAPTURED",
    bookings:[]
  });
});

test("staff can record a confirmed appointment",async()=>{
  const f=await fixture();
  const result=await f.schedule();

  expect(result.status).toBe(200);

  expect(result.body).toMatchObject({
    stage:"TOUR_SCHEDULED",
    provider:"manual",
    deliveryEnabled:false
  });

  expect(
    (await f.request()).body.bookings
  ).toHaveLength(1);

  const engagement=await f.crm.history(
    f.engagementId
  );

  expect(engagement.history.at(-1))
    .toMatchObject({
      stage:"TOUR_SCHEDULED",
      actor
    });
});

test("cross-origin mutations are rejected",async()=>{
  const f=await fixture();

  expect((await f.schedule({
    headers:{origin:"https://untrusted.example"}
  })).status).toBe(403);

  expect(await f.crm.store.list("bookings"))
    .toHaveLength(0);
});

test("failed IAP verification prevents mutation",async()=>{
  const f=await fixture();

  expect((await f.schedule({
    verifyActor:async()=>{
      throw Error("Invalid assertion");
    }
  })).status).toBe(403);

  expect(await f.crm.store.list("bookings"))
    .toHaveLength(0);
});

test("public agent cannot expose manual tour management",async()=>{
  const f=await fixture();

  expect((await f.request({
    environment:{
      ...env,
      K_SERVICE:"rental-assistant-live-candidate"
    }
  })).status).toBe(404);
});

test("disabled manual tours return not found",async()=>{
  const f=await fixture();

  expect((await f.request({
    environment:{
      ...env,
      PHASE26_MANUAL_TOURS_ENABLED:"false"
    }
  })).status).toBe(404);
});

test("wrong database is rejected",async()=>{
  const f=await fixture();

  f.crm.store.databaseId="rental-leads-prod";

  expect((await f.request()).status).toBe(404);
});

test("unsupported HTTP methods are rejected",async()=>{
  const f=await fixture();

  expect(
    (await f.request({method:"DELETE"})).status
  ).toBe(405);
});

test("manual tour changes require JSON",async()=>{
  const f=await fixture();

  expect((await f.schedule({
    headers:{"content-type":"text/plain"}
  })).status).toBe(415);
});
