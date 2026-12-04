"use strict";

const {Readable}=require("stream");
const {CRM}=require("../crm/workflows");
const {MemoryStore}=require("../crm/storage");

const {
  createManualProspect
}=require("../crm/manualProspects");

const {
  handleOwnerProspectRoute
}=require("./ownerProspectRoutes");

const actor=
  "staff:accounts.google.com:123456789";

const env={
  K_SERVICE:"rental-assistant-staff-live",
  GOOGLE_CLOUD_PROJECT:"altruistic-platform",
  CRM_STAFF_ENABLED:"true",
  CRM_REAL_STAFF_ENABLED:"true",
  CRM_BACKEND:"firestore",
  CRM_DATABASE:"rental-leads-prod",
  CRM_SCOPE:"rental-live",
  CRM_DELIVERY_MODE:"disabled",
  CRM_PRODUCTION_EMAIL_ENABLED:"false",
  PHASE26_OWNER_PROSPECTS_ENABLED:"true",
  PHASE26_OWNER_PROSPECTS_LIVE_ENABLED:"true",
  PHASE26_FULL_CONTACT_EDIT_ENABLED:"true",
  CRM_STAFF_ALLOWED_EMAILS:"staff@example.test",
  PUBLIC_ORIGIN:
    "https://rental-assistant-staff-live-mucnnafpaa-ul.a.run.app"
};

async function fixture(){
  const crm=new CRM(
    new MemoryStore(),"rental-live"
  );

  crm.store.databaseId="rental-leads-prod";

  const lead=await createManualProspect(crm,{
    name:"Fictional Contact Edit",
    email:"before-edit@example.test",
    phone:"",
    targetId:"virginia",
    source:"Facebook Marketplace",
    externalReference:"full-edit-test-001",
    interest:"Tour inquiry",
    recordingConfirmed:true
  },{actor});

  async function edit(
    patch={},
    environment=env,
    headers={}
  ){
    const row=await crm.store.get(
      "contacts",lead.contactId
    );

    const req=Readable.from([
      Buffer.from(JSON.stringify({
        expectedVersion:row.version,
        confirmed:true,
        ...patch
      }))
    ]);

    req.method="POST";

    req.headers={
      origin:env.PUBLIC_ORIGIN,
      "content-type":"application/json",
      "x-goog-iap-jwt-assertion":"fictional",
      ...headers
    };

    const res={
      writeHead:jest.fn(),
      end:jest.fn()
    };

    await handleOwnerProspectRoute({
      req,res,
      pathname:
        "/api/staff/prospects/"+lead.contactId,
      crm,
      env:environment,
      verifyActor:async()=>actor
    });

    return {
      status:res.writeHead.mock.calls[0][0],
      body:JSON.parse(res.end.mock.calls[0][0])
    };
  }

  return {crm,lead,edit};
}

test("production supports full contact editing",async()=>{
  const f=await fixture();

  const result=await f.edit({
    name:"Fictional Updated Contact",
    email:"after-edit@example.test",
    phone:"3135550101"
  });

  expect(result.status).toBe(200);

  expect(result.body.updated).toBe(true);

  const contact=await f.crm.store.get(
    "contacts",f.lead.contactId
  );

  expect(contact.value).toMatchObject({
    name:"Fictional Updated Contact",
    email:"after-edit@example.test",
    consent:{
      email:false,
      sms:false
    }
  });

  expect(contact.value.phone)
    .toMatch(/3135550101$/);

  expect((await f.crm.history(
    f.lead.engagementId
  )).contactId).toBe(f.lead.contactId);
});

test("production feature flag preserves previous restriction",async()=>{
  const f=await fixture();

  const result=await f.edit({
    email:"restricted@example.test"
  },{
    ...env,
    PHASE26_FULL_CONTACT_EDIT_ENABLED:"false"
  });

  expect(result.status).toBe(409);
});

test("cross-origin contact changes are rejected",async()=>{
  const f=await fixture();

  const result=await f.edit({
    email:"untrusted@example.test"
  },env,{
    origin:"https://untrusted.example"
  });

  expect(result.status).toBe(403);
});

test("stale contact versions are rejected",async()=>{
  const f=await fixture();

  const result=await f.edit({
    expectedVersion:"stale-version",
    email:"stale@example.test"
  });

  expect(result.status).toBe(409);
});

test("duplicate identity cannot overwrite another contact",async()=>{
  const f=await fixture();

  await createManualProspect(f.crm,{
    name:"Fictional Other Contact",
    email:"already-used@example.test",
    targetId:"ziegler",
    source:"Other",
    interest:"Tour inquiry",
    recordingConfirmed:true
  },{actor});

  const result=await f.edit({
    email:"already-used@example.test"
  });

  expect(result.status).toBe(409);
});
