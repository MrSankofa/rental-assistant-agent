"use strict";

const {
  handleOwnerProspectRoute
}=require("./ownerProspectRoutes");

const origin=
  "https://rental-assistant-staff-staging.example.test";

const env={
  GOOGLE_CLOUD_PROJECT:"altruistic-platform",
  K_SERVICE:"rental-assistant-staff-staging",
  CRM_BACKEND:"firestore",
  CRM_DATABASE:"rental-email-staging",
  CRM_SCOPE:"rental-staging",
  CRM_STAFF_ENABLED:"true",
  CRM_DELIVERY_MODE:"disabled",
  CRM_PRODUCTION_EMAIL_ENABLED:"false",
  PHASE26_OWNER_PROSPECTS_ENABLED:"true",
  PHASE26_ANGULAR_STAFF_ENABLED:"true",
  PHASE26_PROSPECT_ARCHIVE_ENABLED:"true",
  PHASE29_WORKLOAD_ACTIONS_ENABLED:"true",
  PHASE29_CONTACT_IDENTITIES_ENABLED:"true",
  PUBLIC_ORIGIN:origin
};

const base=
  "/api/staff/prospects/by-engagement/e_"+
  "a".repeat(40);

async function request(
  suffix,
  headers
){

  const verifyActor=jest.fn(async()=>
    "staff:accounts.google.com:123456789"
  );

  const get=jest.fn();

  const res={
    writeHead:jest.fn(),
    end:jest.fn()
  };

  const req={
    method:"POST",
    headers:{
      origin,
      "content-type":"application/json",
      "x-goog-iap-jwt-assertion":"fictional",
      ...headers
    }
  };

  const handled=await handleOwnerProspectRoute({
    req,
    res,
    pathname:base+suffix,
    crm:{
      scope:"rental-staging",
      store:{
        databaseId:"rental-email-staging",
        get
      }
    },
    env,
    verifyActor
  });

  expect(handled).toBe(true);

  expect(verifyActor)
    .not.toHaveBeenCalled();

  expect(get)
    .not.toHaveBeenCalled();

  return res.writeHead.mock.calls[0][0];
}

describe("Private workload mutation boundary",()=>{

  test.each([
    "/workload",
    "/workload-return",
    "/contact-resolution",
    "/return-deferred",
    "/identities"
  ])("rejects foreign origin on %s",async suffix=>{

    expect(await request(suffix,{
      origin:"https://untrusted.example.test"
    })).toBe(403);
  });

  test.each([
    "/workload",
    "/workload-return",
    "/identities"
  ])("rejects cross-site request on %s",async suffix=>{

    expect(await request(suffix,{
      "sec-fetch-site":"cross-site"
    })).toBe(403);
  });

  test.each([
    "/workload",
    "/workload-return",
    "/identities"
  ])("requires JSON mutation on %s",async suffix=>{

    expect(await request(suffix,{
      "content-type":"text/plain"
    })).toBe(415);
  });

  test.each([
    "/workload",
    "/workload-return",
    "/identities"
  ])("rejects missing origin on %s",async suffix=>{

    expect(await request(suffix,{
      origin:undefined
    })).toBe(403);
  });

});
