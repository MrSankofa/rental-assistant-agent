"use strict";

const http=require("node:http");

const {CRM}=require("./workflows");

const {MemoryStore}=require("./storage");

const {
  createManualProspect
}=require("./manualProspects");

const {
  deliverVerifiedAuthentication
}=require("./prospectEmailAuthentication");

const {
  enqueueAuthRequest,
  processAuthRequest
}=require("./prospectAuthRequests");

const {
  makeHandler
}=require("../../scripts/prospect-auth-worker-server");

const actor=
  "staff:accounts.google.com:123456789";

const email=
  "fictional-worker@example.test";

async function fixture(){

  const store=new MemoryStore();

  store.databaseId="rental-email-staging";

  const crm=new CRM(
    store,"rental-staging"
  );

  const env={
    K_SERVICE:"rental-prospect-auth-staging",
    GOOGLE_CLOUD_PROJECT:"altruistic-platform",
    CRM_SCOPE:"rental-staging",
    CRM_DATABASE:"rental-email-staging",
    CRM_BACKEND:"firestore",
    CRM_DELIVERY_MODE:"disabled",
    CRM_PRODUCTION_EMAIL_ENABLED:"false",
    PHASE28_PROSPECT_AUTH_TEST_DELIVERY:"true",
    PHASE28_PROSPECT_AUTH_WORKER_ENABLED:"true",
    PHASE28_PROSPECT_AUTH_EMAIL_DELIVERY_ENABLED:"true",
    PHASE28_AUTH_TEST_RECIPIENT:email,
    PROSPECT_AUTH_RESEND_API_KEY:"re_fictional_test",
    AUTH_LINK_ORIGIN:
      "https://rental-assistant-staging-mucnnafpaa-ul.a.run.app"
  };

  const lead=await createManualProspect(
    crm,{
      name:"Fictional Worker Prospect",
      email,
      phone:"",
      source:"Zillow",
      externalReference:"",
      targetId:"virginia",
      interest:"Tour inquiry",
      notes:"",
      recordingConfirmed:true
    },{actor}
  );

  const contact=await store.get(
    "contacts",lead.contactId
  );

  const boundary=Date.parse(
    contact.value.authenticationNotBefore
  );

  const now=boundary+10000;

  const request={
    email,
    propertyId:"virginia"
  };

  const deliver=jest.fn(
    async()=>({
      status:"accepted",
      provider:"resend",
      providerId:"fictional-message"
    })
  );

  const log=jest.fn();

  async function authenticate(
    crm,input,options={}
  ){

    return deliverVerifiedAuthentication(
      crm,input,{
        ...options,
        deliver
      }
    );
  }

  async function run(options={}){

    return authenticate(
      crm,request,{
        env,
        now,
        ...options
      }
    );
  }

  async function enqueue(createdAt){

    const dispatch=jest.fn(
      async()=>{}
    );

    await enqueueAuthRequest(
      crm,request,{
        now:createdAt,
        humanVerified:true,
        reserve:async()=>({
          allowed:true
        }),
        dispatch
      }
    );

    return dispatch.mock.calls[0][0]
      .requestId;
  }

  async function invokeWorker(requestId){

    const handler=makeHandler({
      crm,
      env,
      log,
      authenticate,
      processRequest:(
        crm,id,options
      )=>processAuthRequest(
        crm,id,{
          ...options,
          clock:()=>now
        }
      )
    });

    const server=http.createServer(handler);

    await new Promise(
      (resolve,reject)=>{
        server.once("error",reject);

        server.listen(
          0,"127.0.0.1",resolve
        );
      }
    );

    try{

      const port=server.address().port;


      const body=JSON.stringify({requestId});

      return await new Promise(
        (resolve,reject)=>{

          const req=http.request({
            hostname:"127.0.0.1",
            port,
            path:"/internal/auth/process",
            method:"POST",
            headers:{
              "Content-Type":"application/json",
              "Content-Length":
                Buffer.byteLength(body)
            }
          },res=>{

            const chunks=[];

            res.on("data",chunk=>
              chunks.push(Buffer.from(chunk))
            );

            res.on("error",reject);

            res.on("end",()=>{

              try{
                resolve({
                  status:res.statusCode,
                  body:JSON.parse(
                    Buffer.concat(chunks)
                      .toString("utf8")
                  )
                });
              }catch(error){
                reject(error);
              }
            });
          });

          req.on("error",reject);

          req.setTimeout(5000,()=>{
            req.destroy(
              Error("Local HTTP test timeout")
            );
          });

          req.end(body);
        }
      );

    }finally{

      server.closeAllConnections();

      await new Promise(
        resolve=>server.close(resolve)
      );
    }
  }

  return {
    crm,store,lead,env,
    boundary,now,
    deliver,log,
    run,enqueue,invokeWorker
  };
}

test("verified worker rejects missing request provenance",async()=>{

  const f=await fixture();

  expect(await f.run())
    .toEqual({accepted:true});

  expect(f.deliver)
    .not.toHaveBeenCalled();

  expect(await f.store.list(
    "returnlinks"
  )).toHaveLength(0);
});

test("worker HTTP entrypoint blocks stale queued authentication",async()=>{

  const f=await fixture();

  const id=await f.enqueue(
    f.boundary-1000
  );

  expect(await f.invokeWorker(id))
    .toEqual({
      status:200,
      body:{accepted:true}
    });

  expect(f.deliver)
    .not.toHaveBeenCalled();

  expect(await f.store.list(
    "returnlinks"
  )).toHaveLength(0);
});

test("worker HTTP entrypoint permits fresh queued authentication",async()=>{

  const f=await fixture();

  const id=await f.enqueue(
    f.boundary+1000
  );

  expect(await f.invokeWorker(id))
    .toEqual({
      status:200,
      body:{accepted:true}
    });

  expect(f.deliver)
    .toHaveBeenCalledTimes(1);

  expect(await f.store.list(
    "returnlinks"
  )).toHaveLength(1);
});

test("stale authentication does not disclose recipient or token",async()=>{

  const f=await fixture();

  const id=await f.enqueue(
    f.boundary-1000
  );

  const result=await f.invokeWorker(id);

  expect(result.body)
    .toEqual({accepted:true});

  expect(JSON.stringify(f.log.mock.calls))
    .not.toContain(email);

  expect(JSON.stringify(f.log.mock.calls))
    .not.toContain("token");

  const row=await f.store.get(
    "prospect-auth-requests",id
  );

  expect(JSON.stringify(row.value))
    .not.toContain(email);
});
