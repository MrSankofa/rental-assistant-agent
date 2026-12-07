"use strict";

const {
  dispatchConfig,
  makeAuthDispatcher
}=require("./prospectAuthDispatch");

const requestId="par_"+"a".repeat(64);

function fixture(){

  const crm={
    scope:"rental-live"
  };

  const env={
    K_SERVICE:"rental-assistant-live-candidate",
    GOOGLE_CLOUD_PROJECT:"altruistic-platform",
    CRM_SCOPE:"rental-live",
    PHASE28_PROSPECT_AUTH_ASYNC_ENABLED:"true",
    PHASE28_PROSPECT_AUTH_ASYNC_LIVE_ENABLED:"true",
    PROSPECT_AUTH_QUEUE_LOCATION:"us-east1",
    PROSPECT_AUTH_QUEUE:"rental-prospect-auth-live",
    PROSPECT_AUTH_TASK_INVOKER:
      "rental-auth-task-live@altruistic-platform.iam.gserviceaccount.com",
    PROSPECT_AUTH_WORKER_ORIGIN:
      "https://rental-prospect-auth-live-mucnnafpaa-ul.a.run.app"
  };

  const fetchFn=jest.fn(
    async()=>({
      ok:true,
      status:200
    })
  );

  const getToken=jest.fn(
    async()=>"fictional-access-token"
  );

  function create(){
    return makeAuthDispatcher(
      crm,env,{fetchFn,getToken}
    );
  }

  return {
    crm,env,fetchFn,getToken,create
  };
}

test("requires explicit production dispatch authorization",()=>{

  const f=fixture();

  expect(dispatchConfig(
    f.crm,f.env
  )).not.toBeNull();

  delete f.env.PHASE28_PROSPECT_AUTH_ASYNC_LIVE_ENABLED;

  expect(dispatchConfig(
    f.crm,f.env
  )).toBeNull();
});

test("rejects public service with email delivery credential",()=>{

  const f=fixture();

  f.env.PROSPECT_AUTH_RESEND_API_KEY=
    "re_fictional";

  expect(dispatchConfig(
    f.crm,f.env
  )).toBeNull();
});

test("rejects cross-environment queue",()=>{

  const f=fixture();

  f.env.PROSPECT_AUTH_QUEUE=
    "rental-prospect-auth-staging";

  expect(dispatchConfig(
    f.crm,f.env
  )).toBeNull();
});

test("rejects unapproved worker origin",()=>{

  const f=fixture();

  f.env.PROSPECT_AUTH_WORKER_ORIGIN=
    "https://untrusted.example.test";

  expect(dispatchConfig(
    f.crm,f.env
  )).toBeNull();
});

test("rejects arbitrary task invocation identity",()=>{

  const f=fixture();

  f.env.PROSPECT_AUTH_TASK_INVOKER=
    "owner@altruistic-platform.iam.gserviceaccount.com";

  expect(dispatchConfig(
    f.crm,f.env
  )).toBeNull();
});

test("dispatch uses deterministic task name and OIDC audience",async()=>{

  const f=fixture();

  await f.create()({requestId});

  const [url,options]=
    f.fetchFn.mock.calls[0];

  expect(url).toBe(
    "https://cloudtasks.googleapis.com/v2/projects/altruistic-platform/locations/us-east1/queues/rental-prospect-auth-live/tasks"
  );

  expect(options.redirect)
    .toBe("error");

  const {task}=JSON.parse(
    options.body
  );

  expect(task.name).toContain(
    "/tasks/"+requestId
  );

  expect(task.httpRequest.oidcToken)
    .toEqual({
      serviceAccountEmail:
        f.env.PROSPECT_AUTH_TASK_INVOKER,
      audience:
        f.env.PROSPECT_AUTH_WORKER_ORIGIN
    });

  expect(task.httpRequest.url).toBe(
    f.env.PROSPECT_AUTH_WORKER_ORIGIN+
    "/internal/auth/process"
  );

  expect(JSON.parse(
    Buffer.from(
      task.httpRequest.body,"base64"
    ).toString("utf8")
  )).toEqual({requestId});
});

test("task creation conflict is treated as idempotent acceptance",async()=>{

  const f=fixture();

  f.fetchFn.mockResolvedValue({
    ok:false,
    status:409
  });

  expect(await f.create()({requestId}))
    .toEqual({accepted:true});
});

test("task dispatch failure is not reported as successful dispatch",async()=>{

  const f=fixture();

  f.fetchFn.mockResolvedValue({
    ok:false,
    status:403
  });

  await expect(
    f.create()({requestId})
  ).rejects.toThrow(
    "Authentication task dispatch failed"
  );
});

test("invalid request ID cannot create a task",async()=>{

  const f=fixture();

  await expect(
    f.create()({
      requestId:"arbitrary-reference"
    })
  ).rejects.toThrow();

  expect(f.fetchFn)
    .not.toHaveBeenCalled();
});

test("accepts actual deployed staging worker origin",()=>{

  const f=fixture();

  f.crm.scope="rental-staging";

  Object.assign(f.env,{
    K_SERVICE:"rental-assistant-staging",
    CRM_SCOPE:"rental-staging",
    PHASE28_PROSPECT_AUTH_ASYNC_LIVE_ENABLED:"false",
    PROSPECT_AUTH_QUEUE:"rental-prospect-auth-staging",
    PROSPECT_AUTH_TASK_INVOKER:
      "rental-auth-task-staging@altruistic-platform.iam.gserviceaccount.com",
    PROSPECT_AUTH_WORKER_ORIGIN:
      "https://rental-prospect-auth-staging-mucnnafpaa-ul.a.run.app"
  });

  expect(dispatchConfig(f.crm,f.env))
    .not.toBeNull();

});

test.each([
  "https://rental-prospect-auth-live-fixture.run.app",
  "https://rental-prospect-auth-live-other.a.run.app",
  "https://rental-prospect-auth-staging-mucnnafpaa-ul.a.run.app",
  "https://rental-prospect-auth-live-mucnnafpaa-ul.a.run.app/",
  "https://rental-prospect-auth-live-mucnnafpaa-ul.a.run.app/path",
  "https://rental-prospect-auth-live-mucnnafpaa-ul.a.run.app?redirect=1",
  "https://rental-prospect-auth-live-mucnnafpaa-ul.a.run.app.evil.example",
  "https://rental-prospect-auth-live-mucnnafpaa-ul.a.run.app:443",
  "http://rental-prospect-auth-live-mucnnafpaa-ul.a.run.app"
])("rejects noncanonical worker origin %s",origin=>{

  const f=fixture();

  f.env.PROSPECT_AUTH_WORKER_ORIGIN=origin;

  expect(dispatchConfig(f.crm,f.env))
    .toBeNull();

});
