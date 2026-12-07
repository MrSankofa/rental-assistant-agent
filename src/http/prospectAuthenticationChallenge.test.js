"use strict";

const {
  verifyRealInquiry,
  verifyProspectAuthentication
}=require("./turnstile");

const origin="https://rental.example.test";

const env={
  PUBLIC_ORIGIN:origin,
  CRM_TURNSTILE_SITE_KEY:"fictional_site_key",
  CRM_TURNSTILE_SECRET:"fictional_secret_key"
};

function options(action){
  return {
    env,
    token:"fictional-challenge",
    requestOrigin:origin,
    fetchFn:async()=>({
      ok:true,
      json:async()=>({
        success:true,
        hostname:"rental.example.test",
        action
      })
    })
  };
}

test("accepts dedicated authentication challenge",async()=>{
  await expect(
    verifyProspectAuthentication(
      options("rental_authentication")
    )
  ).resolves.toBe(true);
});

test("inquiry challenge cannot authorize authentication",async()=>{
  await expect(
    verifyProspectAuthentication(
      options("rental_inquiry")
    )
  ).rejects.toMatchObject({status:403});
});

test("authentication challenge cannot authorize inquiry",async()=>{
  await expect(
    verifyRealInquiry(
      options("rental_authentication")
    )
  ).rejects.toMatchObject({status:403});
});
