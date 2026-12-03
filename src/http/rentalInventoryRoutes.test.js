"use strict";

const {Readable}=require("node:stream");
const {MemoryStore}=require("../crm/storage");

const {
  handleRentalInventoryRoute
}=require("./rentalInventoryRoutes");

const origin=
  "https://rental-assistant-staff-live-mucnnafpaa-ul.a.run.app";

const base="/api/staff/rental-inventory";

function fixture(){
  const store=new MemoryStore();
  store.databaseId="rental-leads-prod";

  const crm={scope:"rental-live",store};

  const env={
    K_SERVICE:"rental-assistant-staff-live",
    NODE_ENV:"production",
    CRM_BACKEND:"firestore",
    GOOGLE_CLOUD_PROJECT:"altruistic-platform",
    CRM_SCOPE:"rental-live",
    CRM_DATABASE:"rental-leads-prod",
    CRM_STAFF_ENABLED:"true",
    CRM_REAL_STAFF_ENABLED:"true",
    CRM_LIVE_STAFF_ACTIONS_ENABLED:"true",
    CRM_PRODUCTION_EMAIL_ENABLED:"false",
    CRM_DELIVERY_MODE:"disabled",
    CRM_STAFF_ALLOWED_EMAILS:"fictional@example.test",
    PHASE26_OWNER_PROSPECTS_ENABLED:"true",
    PHASE26_OWNER_PROSPECTS_LIVE_ENABLED:"true",
    PHASE26_DYNAMIC_INVENTORY_ENABLED:"true",
    PUBLIC_ORIGIN:origin
  };

  return {
    crm,
    env,
    verifyActor:jest.fn(async()=>
      "staff:accounts.google.com:123456789012"
    )
  };
}

function update(overrides={}){
  return {
    rentCents:70000,
    acceptingInquiries:true,
    moveInStatus:"future",
    availableFrom:"2026-12-26",
    acceptingTourRequests:true,
    acceptingApplications:true,
    listingUrl:
      "https://www.zillow.com/homedetails/fictional/123_zpid/",
    expectedVersion:null,
    confirmed:true,
    ...overrides
  };
}

async function request(f,{
  method="GET",
  pathname=base,
  headers={},
  body={}
}={}){
  const req=Readable.from([
    Buffer.from(JSON.stringify(body))
  ]);

  req.method=method;
  req.headers={
    origin,
    "content-type":"application/json",
    "x-goog-iap-jwt-assertion":"fictional-assertion",
    ...headers
  };

  let status;
  let result;

  const res={
    writeHead(code){status=code;},
    end(text){result=JSON.parse(text);}
  };

  const handled=await handleRentalInventoryRoute({
    ...f,req,res,pathname
  });

  return {handled,status,result};
}

test("authenticated staff can read inventory",async()=>{
  const f=fixture();
  const response=await request(f);

  expect(response.status).toBe(200);
  expect(response.result.offerings).toHaveLength(3);
});

test("authenticated staff can publish room configuration",
  async()=>{
    const f=fixture();

    const response=await request(f,{
      method:"POST",
      pathname:base+"/virginia-2b",
      body:update()
    });

    expect(response.status).toBe(200);

    expect(response.result.rentCents).toBe(70000);

    expect(await f.crm.store.list("audits"))
      .toHaveLength(1);
  }
);

test("disabled feature returns 404",async()=>{
  const f=fixture();

  f.env.PHASE26_DYNAMIC_INVENTORY_ENABLED="false";

  expect((await request(f)).status).toBe(404);
});

test("public service cannot use staff inventory routes",
  async()=>{
    const f=fixture();

    f.env.K_SERVICE="rental-assistant-live-candidate";

    expect((await request(f)).status).toBe(404);
  }
);

test("wrong database fails closed",async()=>{
  const f=fixture();

  f.crm.store.databaseId="rental-email-staging";

  expect((await request(f)).status).toBe(404);
});

test("missing IAP assertion is rejected",async()=>{
  const f=fixture();

  const response=await request(f,{
    headers:{"x-goog-iap-jwt-assertion":""}
  });

  expect(response.status).toBe(403);
});

test("invalid IAP assertion is rejected",async()=>{
  const f=fixture();

  f.verifyActor.mockRejectedValue(
    Error("Invalid identity")
  );

  expect((await request(f)).status).toBe(403);
});

test("cross-origin writes are rejected",async()=>{
  const f=fixture();

  const response=await request(f,{
    method:"POST",
    pathname:base+"/virginia-2b",
    headers:{origin:"https://untrusted.example"},
    body:update()
  });

  expect(response.status).toBe(403);
  expect(await f.crm.store.list("audits"))
    .toHaveLength(0);
});

test("missing owner confirmation prevents writes",async()=>{
  const f=fixture();

  const response=await request(f,{
    method:"POST",
    pathname:base+"/virginia-2b",
    body:update({confirmed:false})
  });

  expect(response.status).toBe(400);
  expect(await f.crm.store.list("audits"))
    .toHaveLength(0);
});

test("concurrent stale edits cannot overwrite prices",async()=>{
  const f=fixture();

  const options={
    method:"POST",
    pathname:base+"/virginia-2b",
    body:update()
  };

  expect((await request(f,options)).status).toBe(200);

  const stale=await request(f,{
    ...options,
    body:update({rentCents:100})
  });

  expect(stale.status).toBe(409);
});
