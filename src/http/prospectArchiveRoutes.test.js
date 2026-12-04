"use strict";

const {Readable}=require("stream");
const {CRM}=require("../crm/workflows");
const {MemoryStore}=require("../crm/storage");

const {
  createManualProspect
}=require("../crm/manualProspects");

const {
  prospectArchiveEnabled,
  handleOwnerProspectRoute
}=require("./ownerProspectRoutes");

const actor="staff:accounts.google.com:123456789";

const staging={
  K_SERVICE:"rental-assistant-staff-staging",
  GOOGLE_CLOUD_PROJECT:"altruistic-platform",
  CRM_STAFF_ENABLED:"true",
  CRM_BACKEND:"firestore",
  CRM_DATABASE:"rental-email-staging",
  CRM_SCOPE:"rental-staging",
  CRM_DELIVERY_MODE:"disabled",
  PHASE26_OWNER_PROSPECTS_ENABLED:"true",
  PHASE26_PROSPECT_ARCHIVE_ENABLED:"true",
  PUBLIC_ORIGIN:"https://staging.example.test"
};

const live={
  ...staging,
  K_SERVICE:"rental-assistant-staff-live",
  CRM_DATABASE:"rental-leads-prod",
  CRM_SCOPE:"rental-live",
  CRM_REAL_STAFF_ENABLED:"true",
  CRM_PRODUCTION_EMAIL_ENABLED:"false",
  PHASE26_OWNER_PROSPECTS_LIVE_ENABLED:"true",
  CRM_STAFF_ALLOWED_EMAILS:"staff@example.test",
  PUBLIC_ORIGIN:
    "https://rental-assistant-staff-live-mucnnafpaa-ul.a.run.app"
};

async function fixture(environment=staging){
  const crm=new CRM(
    new MemoryStore(),environment.CRM_SCOPE
  );

  crm.store.databaseId=environment.CRM_DATABASE;

  const lead=await createManualProspect(crm,{
    name:"Fictional Archive API",
    email:"archive-api@example.test",
    phone:"",
    targetId:"virginia",
    source:"Facebook Marketplace",
    externalReference:"fictional-archive-api",
    interest:"Tour inquiry",
    notes:"Fictional acceptance",
    recordingConfirmed:true
  },{actor});

  const endpoint=
    "/api/staff/prospects/by-engagement/"+
    lead.engagementId+"/archive";

  async function request({
    method="GET",
    pathname=endpoint,
    body={},
    env=environment,
    headers={},
    verifyActor=async()=>actor
  }={}){
    const req=Readable.from([
      Buffer.from(JSON.stringify(body))
    ]);

    req.method=method;

    req.headers={
      origin:environment.PUBLIC_ORIGIN,
      "content-type":"application/json",
      "x-goog-iap-jwt-assertion":"fictional-jwt",
      ...headers
    };

    const res={
      writeHead:jest.fn(),
      end:jest.fn()
    };

    const handled=await handleOwnerProspectRoute({
      req,res,pathname,crm,env,verifyActor
    });

    return {
      handled,
      status:res.writeHead.mock.calls[0]?.[0],
      body:JSON.parse(res.end.mock.calls[0][0])
    };
  }

  async function change(action="archive",overrides={}){
    const row=await crm.store.get(
      "engagements",lead.engagementId
    );

    return request({
      method:"POST",
      body:{
        action,
        confirmed:true,
        reason:"Fictional API acceptance",
        expectedVersion:row.version
      },
      ...overrides
    });
  }

  return {crm,lead,request,change};
}

describe.each([
  ["staging",staging],
  ["production",live]
])("Protected archive: %s",(name,environment)=>{

  test("inspects archive eligibility",async()=>{
    const f=await fixture(environment);

    const result=await f.request();

    expect(result.status).toBe(200);

    expect(result.body).toMatchObject({
      canArchive:true,
      canRestore:false
    });
  });

  test("archives and lists the selected engagement",async()=>{
    const f=await fixture(environment);

    expect((await f.change()).status).toBe(200);

    const result=await f.request({
      pathname:"/api/staff/prospects/archived"
    });

    expect(result.status).toBe(200);

    expect(result.body.records).toHaveLength(1);

    expect(result.body.records[0])
      .toMatchObject({
        engagementId:f.lead.engagementId,
        stage:"CONTACT_CAPTURED"
      });
  });

  test("restores without changing lifecycle stage",async()=>{
    const f=await fixture(environment);

    await f.change();

    const result=await f.change("restore");

    expect(result.status).toBe(200);

    expect(result.body).toMatchObject({
      archived:false,
      stage:"CONTACT_CAPTURED"
    });
  });

  test("cross-origin archive is blocked",async()=>{
    const f=await fixture(environment);

    const result=await f.change("archive",{
      headers:{
        origin:"https://untrusted.example"
      }
    });

    expect(result.status).toBe(403);

    expect((await f.crm.history(
      f.lead.engagementId
    )).archivedAt).toBeFalsy();
  });

  test("failed identity verification blocks mutation",async()=>{
    const f=await fixture(environment);

    const result=await f.change("archive",{
      verifyActor:async()=>{
        throw Error("Invalid identity");
      }
    });

    expect(result.status).toBe(403);
  });

  test("feature can be disabled",async()=>{
    const f=await fixture(environment);

    expect(prospectArchiveEnabled({
      ...environment,
      PHASE26_PROSPECT_ARCHIVE_ENABLED:"false"
    })).toBe(false);

    const result=await f.request({
      env:{
        ...environment,
        PHASE26_PROSPECT_ARCHIVE_ENABLED:"false"
      }
    });

    expect(result.status).toBe(404);
  });

  test("unsupported permanent delete is blocked",async()=>{
    const f=await fixture(environment);

    expect((await f.request({
      method:"DELETE"
    })).status).toBe(405);
  });

  test("database mismatch is rejected",async()=>{
    const f=await fixture(environment);

    f.crm.store.databaseId="incorrect-database";

    expect((await f.request()).status).toBe(404);
  });
});

test("public service cannot use archive endpoints",async()=>{
  const f=await fixture();

  const result=await f.request({
    env:{
      ...staging,
      K_SERVICE:"rental-assistant-live-candidate"
    }
  });

  expect(result.status).toBe(404);
});

test("staging cannot mutate non-fictional prospects",async()=>{
  const f=await fixture();

  const row=await f.crm.store.get(
    "contacts",f.lead.contactId
  );

  await f.crm.store.replace(
    "contacts",f.lead.contactId,{
      ...row.value,
      name:"Nonfictional prospect",
      email:"nonfictional@example.com"
    },row.version
  );

  expect((await f.change()).status).toBe(400);
});

test("archived list requires verified staff identity",async()=>{
  const f=await fixture();

  const result=await f.request({
    pathname:"/api/staff/prospects/archived",
    verifyActor:async()=>{
      throw Error("Invalid identity");
    }
  });

  expect(result.status).toBe(403);
});
