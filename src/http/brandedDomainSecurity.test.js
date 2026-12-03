"use strict";

const {
  ORIGINAL_ORIGIN,
  FIREBASE_ORIGINS,
  brandedEnabled,
  publicOrigins,
  allowedPublicOrigin
}=require("./publicOrigins");

const {
  parseSessionCookie,
  hasSessionCookie,
  authorizedOrigin,
  cookie
}=require("./prospectSessionRoutes");

const {
  verifyRealInquiry,
  ACTION
}=require("./turnstile");

const env={
  PHASE26_BRANDED_DOMAIN_ENABLED:"true",
  K_SERVICE:"rental-assistant-live-candidate",
  GOOGLE_CLOUD_PROJECT:"altruistic-platform",
  CRM_BACKEND:"firestore",
  CRM_DATABASE:"rental-leads-prod",
  CRM_SCOPE:"rental-live",
  PUBLIC_ORIGIN:ORIGINAL_ORIGIN,
  CRM_TURNSTILE_SITE_KEY:"fictionalSiteKey123",
  CRM_TURNSTILE_SECRET:"fictionalSecret123"
};

const token="a".repeat(64);

function headers(origin,overrides={}){
  return {
    origin,
    "content-type":"application/json",
    "sec-fetch-site":"same-origin",
    ...overrides
  };
}

test("branded public service authorizes exactly three origins",()=>{
  expect(brandedEnabled(env)).toBe(true);

  expect(publicOrigins(env)).toEqual([
    ORIGINAL_ORIGIN,
    ...FIREBASE_ORIGINS
  ]);
});

test.each([
  "https://evil.example",
  "https://rentals.altruisticdevelopment.com.evil.example",
  "http://rentals.altruisticdevelopment.com",
  "https://rentals.altruisticdevelopment.com:8443",
  "null"
])("rejects unauthorized origin %s",origin=>{
  expect(allowedPublicOrigin(origin,env)).toBe(false);
  expect(authorizedOrigin(
    headers(origin),env.PUBLIC_ORIGIN,env
  )).toBe(false);
});

test.each([
  {PHASE26_BRANDED_DOMAIN_ENABLED:"false"},
  {K_SERVICE:"rental-assistant-staff-live"},
  {K_SERVICE:"rental-assistant-staging"},
  {CRM_DATABASE:"rental-email-staging"},
  {CRM_SCOPE:"rental-staging"},
  {CRM_STAFF_ENABLED:"true"},
  {CRM_REAL_STAFF_ENABLED:"true"},
  {CRM_STAGING_TEST_MODE:"true"},
  {FIRESTORE_EMULATOR_HOST:"localhost:8080"}
])("branded access fails closed for %j",changes=>{
  const invalid={...env,...changes};
  expect(brandedEnabled(invalid)).toBe(false);
  expect(allowedPublicOrigin(
    FIREBASE_ORIGINS[0],invalid
  )).toBe(false);
});

test("all authorized origins retain CSRF checks",()=>{
  for(const origin of publicOrigins(env)){
    expect(authorizedOrigin(
      headers(origin),env.PUBLIC_ORIGIN,env
    )).toBe(true);

    expect(authorizedOrigin(
      headers(origin,{"sec-fetch-site":"cross-site"}),
      env.PUBLIC_ORIGIN,env
    )).toBe(false);

    expect(authorizedOrigin(
      headers(origin,{"content-type":"text/plain"}),
      env.PUBLIC_ORIGIN,env
    )).toBe(false);
  }
});

test("legacy session cookies remain supported",()=>{
  expect(parseSessionCookie(
    "__Host-rental_prospect="+token,env
  )).toBe(token);
});

test("Firebase cookies require branded feature activation",()=>{
  const header="__session="+token;

  expect(parseSessionCookie(header,env)).toBe(token);

  expect(parseSessionCookie(header,{})).toBeNull();

  expect(hasSessionCookie(header,env)).toBe(true);
  expect(hasSessionCookie(header,{})).toBe(false);
});

test("ambiguous cookies are rejected",()=>{
  for(const header of [
    "__session="+token+"; __session="+token,
    "__Host-rental_prospect="+token+
      "; __session="+token
  ]){
    expect(parseSessionCookie(header,env)).toBeNull();
  }
});

test("malformed Firebase cookies are rejected",()=>{
  expect(parseSessionCookie(
    "__session=invalid",env
  )).toBeNull();
});

test("Firebase cookie preserves security attributes",()=>{
  const value=cookie(token,43200,"__session");

  expect(value).toContain("Path=/");
  expect(value).toContain("HttpOnly");
  expect(value).toContain("Secure");
  expect(value).toContain("SameSite=Lax");
  expect(value).toContain("Max-Age=43200");
  expect(value).not.toContain("Domain=");
});

test("Turnstile binds verification to the requesting origin",async()=>{
  for(const origin of publicOrigins(env)){
    const hostname=new URL(origin).hostname;

    const fetchFn=jest.fn(async()=>({
      ok:true,
      json:async()=>({
        success:true,
        hostname,
        action:ACTION
      })
    }));

    await expect(verifyRealInquiry({
      env,
      token:"fictional-token",
      requestOrigin:origin,
      fetchFn
    })).resolves.toBe(true);

    expect(fetchFn).toHaveBeenCalledTimes(1);
  }
});

test("Turnstile rejects a token from another authorized hostname",async()=>{
  await expect(verifyRealInquiry({
    env,
    token:"fictional-token",
    requestOrigin:FIREBASE_ORIGINS[0],
    fetchFn:async()=>({
      ok:true,
      json:async()=>({
        success:true,
        hostname:new URL(ORIGINAL_ORIGIN).hostname,
        action:ACTION
      })
    })
  })).rejects.toHaveProperty("status",403);
});

test("unauthorized origin cannot invoke Siteverify",async()=>{
  const fetchFn=jest.fn();

  await expect(verifyRealInquiry({
    env,
    token:"fictional-token",
    requestOrigin:"https://evil.example",
    fetchFn
  })).rejects.toHaveProperty("status",403);

  expect(fetchFn).not.toHaveBeenCalled();
});
