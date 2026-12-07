"use strict";

const {Readable}=require("stream");

const {MemoryStore}=require("../crm/storage");

const {
  handleOwnerProspectRoute
}=require("./ownerProspectRoutes");

const {
  appointmentActionsEnabled
}=require("../crm/appointmentActionPolicy");

const actor=
  "staff:accounts.google.com:123456789";

const bookingId="b_"+"a".repeat(40);

const exceptionId="ce_"+"b".repeat(40);

function fixture(){
  const store=new MemoryStore();

  store.databaseId="rental-leads-prod";

  const crm={
    scope:"rental-live",
    store
  };

  const env={
    K_SERVICE:"rental-assistant-staff-live",
    GOOGLE_CLOUD_PROJECT:"altruistic-platform",
    CRM_SCOPE:"rental-live",
    CRM_DATABASE:"rental-leads-prod",
    CRM_BACKEND:"firestore",
    CRM_STAFF_ENABLED:"true",
    CRM_REAL_STAFF_ENABLED:"true",
    CRM_DELIVERY_MODE:"disabled",
    CRM_PRODUCTION_EMAIL_ENABLED:"false",
    CRM_STAFF_ALLOWED_EMAILS:"fictional@example.test",
    PUBLIC_ORIGIN:
      "https://rental-assistant-staff-live-mucnnafpaa-ul.a.run.app",
    PHASE26_OWNER_PROSPECTS_ENABLED:"true",
    PHASE26_OWNER_PROSPECTS_LIVE_ENABLED:"true",
    PHASE26_ANGULAR_STAFF_ENABLED:"true",
    PHASE27_CALENDLY_DASHBOARD_ENABLED:"true",
    PHASE27_CALENDLY_DASHBOARD_LIVE_ENABLED:"true",
    PHASE28_APPOINTMENT_WORKSPACE_ENABLED:"true",
    PHASE28_APPOINTMENT_WORKSPACE_LIVE_ENABLED:"true",
    PHASE28_APPOINTMENT_ACTIONS_ENABLED:"true",
    PHASE28_APPOINTMENT_ACTIONS_LIVE_ENABLED:"true"
  };

  return {crm,env};
}

async function request({
  crm,env,
  pathname=
    "/api/staff/appointments/"+bookingId+"/review",
  method="GET",
  headers={},
  body={},
  verifyActor=async()=>actor
}){
  const req=Readable.from([
    JSON.stringify(body)
  ]);

  req.method=method;

  req.headers={
    "x-goog-iap-jwt-assertion":
      "fictional-verified-assertion",
    origin:env.PUBLIC_ORIGIN,
    "sec-fetch-site":"same-origin",
    "content-type":"application/json",
    ...headers
  };

  const response={};

  const res={
    writeHead(status,responseHeaders){
      response.status=status;
      response.headers=responseHeaders;
    },
    end(text){
      response.body=JSON.parse(text);
    }
  };

  response.handled=await handleOwnerProspectRoute({
    req,res,pathname,crm,env,verifyActor
  });

  return response;
}

test("actions require separate production authorization",()=>{
  const {crm,env}=fixture();

  expect(appointmentActionsEnabled(crm,env))
    .toBe(true);

  delete env.PHASE28_APPOINTMENT_ACTIONS_LIVE_ENABLED;

  expect(appointmentActionsEnabled(crm,env))
    .toBe(false);
});

test("disabled feature has no accessible write endpoint",async()=>{
  const f=fixture();

  delete f.env.PHASE28_APPOINTMENT_ACTIONS_ENABLED;

  const result=await request({
    ...f,method:"POST"
  });

  expect(result.status).toBe(404);
});

test("public service cannot use staff review routes",async()=>{
  const f=fixture();

  f.env.K_SERVICE="rental-assistant-live-candidate";

  const result=await request(f);

  expect(result.status).toBe(404);
});

test("missing IAP assertion blocks inspection",async()=>{
  const result=await request({
    ...fixture(),
    headers:{
      "x-goog-iap-jwt-assertion":""
    }
  });

  expect(result.status).toBe(403);
});

test("unverified actor blocks inspection",async()=>{
  const result=await request({
    ...fixture(),
    verifyActor:async()=>"unverified"
  });

  expect(result.status).toBe(403);
});

test("cross-origin request cannot modify reviews",async()=>{
  const result=await request({
    ...fixture(),
    method:"POST",
    headers:{
      origin:"https://untrusted.example.test"
    }
  });

  expect(result.status).toBe(403);
});

test("cross-origin exception resolution is blocked",async()=>{
  const result=await request({
    ...fixture(),
    pathname:
      "/api/staff/calendly-exceptions/"+exceptionId,
    method:"POST",
    headers:{
      "sec-fetch-site":"cross-site"
    }
  });

  expect(result.status).toBe(403);
});

test("non-JSON review request is rejected",async()=>{
  const result=await request({
    ...fixture(),
    method:"POST",
    headers:{
      "content-type":"text/plain"
    }
  });

  expect(result.status).toBe(415);
});

test("unsupported method is rejected",async()=>{
  const result=await request({
    ...fixture(),
    method:"DELETE"
  });

  expect(result.status).toBe(405);
});

test("missing snapshot prevents review inspection",async()=>{
  const result=await request(fixture());

  expect(result.status).toBe(409);

  expect(result.headers["Cache-Control"])
    .toBe("private, no-store");
});

test("missing exception is not exposed",async()=>{
  const result=await request({
    ...fixture(),
    pathname:
      "/api/staff/calendly-exceptions/"+exceptionId
  });

  expect(result.status).toBe(404);
});

test("unrelated paths remain untouched",async()=>{
  const result=await request({
    ...fixture(),
    pathname:"/api/unrelated"
  });

  expect(result.handled).toBe(false);
});

function associationFixture(){
  const f=fixture();

  f.env.PHASE28_ASSOCIATION_ACTIONS_ENABLED="true";
  f.env.PHASE28_ASSOCIATION_ACTIONS_LIVE_ENABLED="true";

  return {
    ...f,
    pathname:
      "/api/staff/appointments/"+bookingId+"/association"
  };
}

test("association requires separate live feature authorization",async()=>{
  const f=associationFixture();

  delete f.env.PHASE28_ASSOCIATION_ACTIONS_LIVE_ENABLED;

  expect((await request(f)).status)
    .toBe(404);
});

test("association inspection requires verified staff identity",async()=>{
  const result=await request({
    ...associationFixture(),
    verifyActor:async()=>"anonymous"
  });

  expect(result.status).toBe(403);
});

test("cross-origin association approval is blocked",async()=>{
  const result=await request({
    ...associationFixture(),
    method:"POST",
    headers:{
      origin:"https://untrusted.example.test"
    }
  });

  expect(result.status).toBe(403);
});

test("missing candidate prevents association inspection",async()=>{
  const result=await request(
    associationFixture()
  );

  expect(result.status).toBe(409);
});

test("association request requires explicit confirmation",async()=>{
  const result=await request({
    ...associationFixture(),
    method:"POST",
    body:{confirmed:false}
  });

  expect(result.status).toBe(400);
});
