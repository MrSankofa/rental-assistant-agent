"use strict";

const {Readable}=require("stream");
const {CRM}=require("../crm/workflows");
const {MemoryStore}=require("../crm/storage");

const {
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
  PHASE26_ANGULAR_STAFF_ENABLED:"true",
  PHASE26_FLEXIBLE_PROGRESS_ENABLED:"true",
  PUBLIC_ORIGIN:"https://staging.example.test"
};

describe("Phase 26.5 flexible progress HTTP boundary",()=>{

  let crm,id,version,pathname;

  beforeEach(async()=>{
    crm=new CRM(new MemoryStore(),"rental-staging");
    crm.store.databaseId="rental-email-staging";

    const lead=await crm.intake({
      name:"Fictional Route Progress",
      email:"route-progress@example.test",
      preferredChannel:"email",
      domain:"rental",
      targetId:"virginia",
      source:"fictional-test",
      interest:"Rental inquiry",
      consent:{
        recording:true,
        email:false,
        sms:false
      }
    },{origin:"staff"});

    id=lead.engagementId;

    version=(
      await crm.store.get("engagements",id)
    ).version;

    pathname=
      "/api/staff/prospects/by-engagement/"+id+"/progress";
  });

  function invitation(extra={}){
    return {
      action:"application-invited",
      expectedVersion:version,
      confirmed:true,
      reason:"Fictional route acceptance",
      applicationUrl:"https://example.test/application",
      externalDeliveryConfirmed:true,
      ...extra
    };
  }

  async function call({
    method="GET",
    body={},
    headers={},
    environment=env,
    verifier=async()=>actor
  }={}){
    const req=Readable.from([
      Buffer.from(JSON.stringify(body))
    ]);

    req.method=method;

    req.headers={
      origin:env.PUBLIC_ORIGIN,
      "content-type":"application/json",
      "x-goog-iap-jwt-assertion":"fictional-assertion",
      ...headers
    };

    const res={
      writeHead:jest.fn(),
      end:jest.fn()
    };

    const handled=await handleOwnerProspectRoute({
      req,res,pathname,crm,
      env:environment,
      verifyActor:verifier
    });

    return {
      handled,
      status:res.writeHead.mock.calls[0]?.[0],
      body:res.end.mock.calls.length
        ?JSON.parse(res.end.mock.calls[0][0])
        :null
    };
  }

  async function snapshot(){
    return {
      engagement:await crm.store.get("engagements",id),
      audits:await crm.store.list("audits"),
      tasks:await crm.store.list("tasks"),
      bookings:await crm.store.list("bookings")
    };
  }

  test("GET exposes eligible progression without writing",async()=>{
    const before=await snapshot();
    const r=await call();

    expect(r.handled).toBe(true);
    expect(r.status).toBe(200);

    expect(r.body).toMatchObject({
      engagementId:id,
      stage:"CONTACT_CAPTURED",
      version
    });

    expect(r.body.actions)
      .toContain("application-invited");

    expect(await snapshot()).toEqual(before);
  });

  test.each([
    "PHASE26_OWNER_PROSPECTS_ENABLED",
    "PHASE26_ANGULAR_STAFF_ENABLED",
    "PHASE26_FLEXIBLE_PROGRESS_ENABLED"
  ])("disables route without %s",async flag=>{
    const before=await snapshot();

    const r=await call({
      method:"POST",
      body:invitation(),
      environment:{...env,[flag]:"false"}
    });

    expect(r.handled).toBe(true);
    expect(r.status).toBe(404);
    expect(await snapshot()).toEqual(before);
  });

  test("rejects missing staff assertion",async()=>{
    const before=await snapshot();

    const r=await call({
      method:"POST",
      body:invitation(),
      headers:{"x-goog-iap-jwt-assertion":""}
    });

    expect(r.status).toBe(403);
    expect(await snapshot()).toEqual(before);
  });

  test("rejects failed identity verification",async()=>{
    const before=await snapshot();

    const r=await call({
      method:"POST",
      body:invitation(),
      verifier:async()=>{
        throw Error("Invalid identity");
      }
    });

    expect(r.status).toBe(403);
    expect(await snapshot()).toEqual(before);
  });

  test("rejects unauthorized actor format",async()=>{
    const before=await snapshot();

    const r=await call({
      method:"POST",
      body:invitation(),
      verifier:async()=>"anonymous"
    });

    expect(r.status).toBe(403);
    expect(await snapshot()).toEqual(before);
  });

  test.each([
    {origin:"https://untrusted.example"},
    {origin:""},
    {"sec-fetch-site":"cross-site"}
  ])("rejects unsafe mutation origin %#",async headers=>{
    const before=await snapshot();

    const r=await call({
      method:"POST",
      body:invitation(),
      headers
    });

    expect(r.status).toBe(403);
    expect(await snapshot()).toEqual(before);
  });

  test("rejects non-JSON mutation",async()=>{
    const before=await snapshot();

    const r=await call({
      method:"POST",
      body:invitation(),
      headers:{"content-type":"text/plain"}
    });

    expect(r.status).toBe(415);
    expect(await snapshot()).toEqual(before);
  });

  test("rejects unexpected HTTP method",async()=>{
    const before=await snapshot();

    const r=await call({method:"DELETE"});

    expect(r.status).toBe(405);
    expect(await snapshot()).toEqual(before);
  });

  test("rejects mismatched database",async()=>{
    const before=await snapshot();

    crm.store.databaseId="rental-leads-prod";

    const r=await call({
      method:"POST",
      body:invitation()
    });

    expect(r.status).toBe(404);
    expect(await snapshot()).toEqual(before);
  });

  test("rejects mismatched CRM scope",async()=>{
    const before=await snapshot();

    crm.scope="rental-live";

    const r=await call({
      method:"POST",
      body:invitation()
    });

    expect(r.status).toBe(404);
    expect(await snapshot()).toEqual(before);
  });

  test("rejects stale version without writing",async()=>{
    const before=await snapshot();

    const r=await call({
      method:"POST",
      body:invitation({expectedVersion:"stale"})
    });

    expect(r.status).toBe(409);
    expect(await snapshot()).toEqual(before);
  });

  test("rejects client-supplied actor",async()=>{
    const before=await snapshot();

    const r=await call({
      method:"POST",
      body:invitation({
        actor:"staff:accounts.google.com:999999999"
      })
    });

    expect(r.status).toBe(400);
    expect(await snapshot()).toEqual(before);
  });

  test("rejects arbitrary landlord approval",async()=>{
    const before=await snapshot();

    const r=await call({
      method:"POST",
      body:invitation({action:"APPROVED"})
    });

    expect(r.status).toBe(409);
    expect(await snapshot()).toEqual(before);
  });

  test("rejects archived engagement",async()=>{
    const row=await crm.store.get("engagements",id);

    await crm.store.replace(
      "engagements",id,{
        ...row.value,
        archivedAt:new Date().toISOString()
      },row.version
    );

    const before=await snapshot();

    const r=await call({
      method:"POST",
      body:invitation({
        expectedVersion:before.engagement.version
      })
    });

    expect([404,409]).toContain(r.status);
    expect(await snapshot()).toEqual(before);
  });

  test("persists invitation, receipt and review through HTTP",async()=>{
    const initial=await snapshot();

    const invited=await call({
      method:"POST",
      body:invitation()
    });

    expect(invited.status).toBe(200);
    expect(invited.body.stage).toBe("APPLICATION_INVITED");

    let current=await call();
    expect(current.body.actions)
      .toContain("application-received");

    const received=await call({
      method:"POST",
      body:{
        action:"application-received",
        expectedVersion:current.body.version,
        confirmed:true,
        reason:"Fictional application received",
        submissionReference:"FICTIONAL-ROUTE-001"
      }
    });

    expect(received.status).toBe(200);
    expect(received.body.stage).toBe("APPLICATION_RECEIVED");

    current=await call();

    const reviewed=await call({
      method:"POST",
      body:{
        action:"application-review",
        expectedVersion:current.body.version,
        confirmed:true,
        reason:"Fictional landlord review"
      }
    });

    expect(reviewed.status).toBe(200);
    expect(reviewed.body.stage).toBe("UNDER_LANDLORD_REVIEW");

    const final=await snapshot();

    expect(final.engagement.value.application.status)
      .toBe("under-review");

    expect(final.audits.length)
      .toBe(initial.audits.length+3);

    expect(final.tasks).toEqual(initial.tasks);
    expect(final.bookings).toEqual(initial.bookings);
  });

  test("allows only one mutation with the same version",async()=>{
    const before=await snapshot();

    const results=await Promise.all([
      call({method:"POST",body:invitation()}),
      call({method:"POST",body:invitation()})
    ]);

    expect(results.map(r=>r.status).sort())
      .toEqual([200,409]);

    const after=await snapshot();

    expect(after.audits.length)
      .toBe(before.audits.length+1);
  });

});
