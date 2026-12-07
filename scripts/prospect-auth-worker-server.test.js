"use strict";

const {
  Readable
}=require("node:stream");

const {
  MemoryStore
}=require("../src/crm/storage");

const {
  makeHandler
}=require("./prospect-auth-worker-server");

const id="par_"+"a".repeat(64);

function fixture(){

  const store=new MemoryStore();

  store.databaseId="rental-email-staging";

  const crm={
    scope:"rental-staging",
    store
  };

  const env={
    K_SERVICE:"rental-prospect-auth-staging",
    GOOGLE_CLOUD_PROJECT:"altruistic-platform",
    CRM_SCOPE:"rental-staging",
    CRM_DATABASE:"rental-email-staging",
    CRM_BACKEND:"firestore",
    CRM_DELIVERY_MODE:"disabled",
    CRM_PRODUCTION_EMAIL_ENABLED:"false",
    PHASE28_PROSPECT_AUTH_WORKER_ENABLED:"true",
    PHASE28_PROSPECT_AUTH_TEST_DELIVERY:"true",
    PHASE28_PROSPECT_AUTH_EMAIL_DELIVERY_ENABLED:"true",
    PHASE28_AUTH_TEST_RECIPIENT:"fictional@example.test",
    PROSPECT_AUTH_RESEND_API_KEY:"re_fictional",
    AUTH_LINK_ORIGIN:
      "https://rental-assistant-staging-mucnnafpaa-ul.a.run.app"
  };

  const processRequest=jest.fn(
    async()=>({status:"processed"})
  );

  const log=jest.fn();

  async function request({
    method="POST",
    url="/internal/auth/process",
    body={requestId:id},
    contentType="application/json"
  }={}){

    const req=Readable.from([
      JSON.stringify(body)
    ]);

    req.method=method;
    req.url=url;
    req.headers={
      "content-type":contentType
    };

    const result={};

    const res={
      writeHead(status,headers){
        result.status=status;
        result.headers=headers;
      },
      end(body){
        result.body=JSON.parse(body);
      }
    };

    await makeHandler({
      crm,env,processRequest,log
    })(req,res);

    return result;
  }

  return {
    crm,env,request,processRequest,log
  };
}

test("authorized worker accepts opaque request reference",async()=>{

  const f=fixture();

  const result=await f.request();

  expect(result.status).toBe(200);
  expect(result.body).toEqual({accepted:true});

  expect(f.processRequest)
    .toHaveBeenCalledTimes(1);

  expect(f.processRequest.mock.calls[0][1])
    .toBe(id);
});

test("private worker rejects email supplied in task payload",async()=>{

  const f=fixture();

  expect((await f.request({
    body:{
      requestId:id,
      email:"fictional@example.test"
    }
  })).status).toBe(400);

  expect(f.processRequest)
    .not.toHaveBeenCalled();
});

test("worker does not expose public assistant endpoints",async()=>{

  const f=fixture();

  expect((await f.request({
    url:"/api/prospect/auth/request"
  })).status).toBe(404);

  expect(f.processRequest)
    .not.toHaveBeenCalled();
});

test("worker refuses execution with disabled feature gate",async()=>{

  const f=fixture();

  delete f.env.PHASE28_PROSPECT_AUTH_WORKER_ENABLED;

  expect((await f.request()).status)
    .toBe(503);

  expect(f.processRequest)
    .not.toHaveBeenCalled();
});

test("worker provides health endpoint",async()=>{

  const f=fixture();

  expect((await f.request({
    method:"GET",
    url:"/health"
  })).body).toEqual({ok:true});
});

test("processing exception does not expose private information",async()=>{

  const f=fixture();

  f.processRequest.mockRejectedValue(
    Error("Private recipient fictional@example.test")
  );

  const result=await f.request();

  expect(result.status).toBe(503);

  expect(JSON.stringify(result))
    .not.toContain("fictional@example.test");

  expect(JSON.stringify(f.log.mock.calls))
    .not.toContain("fictional@example.test");
});

test("worker rejects malformed request references",async()=>{

  const f=fixture();

  expect((await f.request({
    body:{requestId:"invalid"}
  })).status).toBe(400);

  expect(f.processRequest)
    .not.toHaveBeenCalled();
});

test("non-JSON request cannot execute task",async()=>{

  const f=fixture();

  expect((await f.request({
    contentType:"text/plain"
  })).status).toBe(400);
});

test("GET cannot execute authentication task",async()=>{

  const f=fixture();

  expect((await f.request({
    method:"GET"
  })).status).toBe(405);
});
