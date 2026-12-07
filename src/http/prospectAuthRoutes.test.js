"use strict";

const {MemoryStore}=require("../crm/storage");

const {
  handleProspectAuthRoute
}=require("./prospectAuthRoutes");

const ORIGIN=
  "https://rental-assistant-live-candidate-mucnnafpaa-ul.a.run.app";

function fixture(){
  const store=new MemoryStore();

  store.databaseId="rental-leads-prod";

  const crm={
    store,
    scope:"rental-live"
  };

  const env={
    K_SERVICE:"rental-assistant-live-candidate",
    GOOGLE_CLOUD_PROJECT:"altruistic-platform",
    CRM_SCOPE:"rental-live",
    CRM_DATABASE:"rental-leads-prod",
    CRM_BACKEND:"firestore",
    CRM_DELIVERY_MODE:"disabled",
    CRM_PRODUCTION_EMAIL_ENABLED:"false",
    CRM_REAL_INTAKE_ENABLED:"true",
    PROSPECT_SESSION_ENABLED:"true",
    PUBLIC_ORIGIN:ORIGIN,
    PHASE28_PROSPECT_EMAIL_AUTH_ENABLED:"true",
    PHASE28_PROSPECT_EMAIL_AUTH_LIVE_ENABLED:"true",
    PHASE28_PROSPECT_AUTH_EMAIL_DELIVERY_ENABLED:"true",
    PHASE28_SAFE_PROSPECT_CONTEXT_ENABLED:"true",
    PHASE28_PROSPECT_AUTH_ASYNC_ENABLED:"true",
    PHASE28_PROSPECT_AUTH_ASYNC_LIVE_ENABLED:"true",
    PROSPECT_AUTH_QUEUE_LOCATION:"us-east1",
    PROSPECT_AUTH_QUEUE:"rental-prospect-auth-live",
    PROSPECT_AUTH_TASK_INVOKER:
      "rental-auth-task-live@altruistic-platform.iam.gserviceaccount.com",
    PROSPECT_AUTH_WORKER_ORIGIN:
      "https://rental-prospect-auth-live-mucnnafpaa-ul.a.run.app",
    CRM_TURNSTILE_SITE_KEY:"fictional_site_key",
    CRM_TURNSTILE_SECRET:"fictional_turnstile_secret"
  };

  const verify=jest.fn(async()=>true);
  const authenticate=jest.fn(async()=>({accepted:true}));

  const limiter={
    allow:jest.fn(()=>true),
    enter:jest.fn(()=>true),
    leave:jest.fn()
  };

  async function invoke({
    method="POST",
    pathname="/api/prospect/auth/request",
    headers={},
    body={
      email:"fictional@example.test",
      propertyId:"virginia",
      turnstileToken:"fictional-challenge"
    }
  }={}){
    const req={
      method,
      headers:{
        origin:ORIGIN,
        "content-type":"application/json",
        ...headers
      },
      async *[Symbol.asyncIterator](){
        yield Buffer.from(JSON.stringify(body));
      }
    };

    const res={
      writeHead(status,headers){
        this.status=status;
        this.headers=headers;
      },
      end(value){
        this.body=JSON.parse(value);
      }
    };

    const handled=await handleProspectAuthRoute({
      req,res,crm,env,pathname,
      verify,authenticate,limiter
    });

    return {handled,...res};
  }

  return {
    crm,env,verify,authenticate,limiter,invoke
  };
}

test("status exposes site key but never secret credentials",async()=>{
  const f=fixture();

  const result=await f.invoke({
    method:"GET",
    pathname:"/api/prospect/auth/status"
  });

  expect(result.body).toEqual({
    enabled:true,
    turnstileSiteKey:"fictional_site_key"
  });

  expect(JSON.stringify(result.body))
    .not.toContain("secret");
});

test("feature is unavailable without live authorization",async()=>{
  const f=fixture();

  delete f.env.PHASE28_PROSPECT_EMAIL_AUTH_LIVE_ENABLED;

  expect((await f.invoke()).status).toBe(404);
  expect(f.authenticate).not.toHaveBeenCalled();
});

test("requires safe context feature before exposing authentication",async()=>{
  const f=fixture();

  delete f.env.PHASE28_SAFE_PROSPECT_CONTEXT_ENABLED;

  expect((await f.invoke()).status).toBe(404);
});

test("rejects cross-origin request before identity lookup",async()=>{
  const f=fixture();

  expect((await f.invoke({
    headers:{origin:"https://untrusted.example"}
  })).status).toBe(403);

  expect(f.verify).not.toHaveBeenCalled();
  expect(f.authenticate).not.toHaveBeenCalled();
});

test("rejects unsupported request methods",async()=>{
  const f=fixture();

  expect((await f.invoke({
    method:"GET"
  })).status).toBe(405);
});

test("requires successful human verification",async()=>{
  const f=fixture();

  f.verify.mockResolvedValue(false);

  expect((await f.invoke()).status).toBe(403);
  expect(f.authenticate).not.toHaveBeenCalled();
});

test("verified request returns generic acceptance",async()=>{
  const f=fixture();

  const r=await f.invoke();

  expect(r.status).toBe(202);
  expect(r.body).toEqual({accepted:true});

  expect(f.authenticate).toHaveBeenCalledWith(
    f.crm,
    {
      email:"fictional@example.test",
      propertyId:"virginia"
    },
    {
      env:f.env,
      humanVerified:true
    }
  );
});

test("does not trust browser-supplied identity or verification flags",async()=>{
  const f=fixture();

  const r=await f.invoke({
    body:{
      email:"fictional@example.test",
      propertyId:"virginia",
      turnstileToken:"fictional-challenge",
      humanVerified:true,
      engagementId:"arbitrary-prospect"
    }
  });

  expect(r.status).toBe(400);
  expect(f.authenticate).not.toHaveBeenCalled();
});

test("authentication failure does not disclose provider details",async()=>{
  const f=fixture();

  f.authenticate.mockRejectedValue(
    Error("Private provider response")
  );

  const r=await f.invoke();

  expect(r.status).toBe(202);
  expect(r.body).toEqual({accepted:true});
});

test("rejects oversized authentication requests",async()=>{
  const f=fixture();

  expect((await f.invoke({
    body:{email:"x".repeat(5000)}
  })).status).toBe(413);

  expect(f.authenticate).not.toHaveBeenCalled();
});

test("local abuse limit rejects excessive requests",async()=>{
  const f=fixture();

  f.limiter.allow.mockReturnValue(false);

  expect((await f.invoke()).status).toBe(429);
  expect(f.authenticate).not.toHaveBeenCalled();
});

test("unrelated endpoints remain unchanged",async()=>{
  const f=fixture();

  expect((await f.invoke({
    pathname:"/api/chat"
  })).handled).toBe(false);
});

test("releases concurrency slot after failed verification",async()=>{
  const f=fixture();

  f.verify.mockRejectedValue(Error("Unavailable"));

  await f.invoke();

  expect(f.limiter.leave).toHaveBeenCalledTimes(1);
});
