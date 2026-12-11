"use strict";

const http=require("node:http");

const {
  CRM
}=require("../src/crm/workflows");

const {
  makeStore
}=require("../src/crm/storage");

const {
  workerEnabled,
  deliverVerifiedAuthentication
}=require("../src/crm/prospectEmailAuthentication");

const {
  processAuthRequest
}=require("../src/crm/prospectAuthRequests");

function reply(res,status,body){

  res.writeHead(status,{
    "Content-Type":"application/json",
    "Cache-Control":"no-store",
    "X-Content-Type-Options":"nosniff"
  });

  res.end(JSON.stringify(body));
}

async function readTask(req){

  if(!/^application\/json(?:\s*;\s*charset=utf-8)?\s*$/i
    .test(req.headers["content-type"] || "")){
    throw Error("JSON required");
  }

  const chunks=[];
  let size=0;

  for await(const chunk of req){

    const buffer=Buffer.from(chunk);

    size+=buffer.length;

    if(size>1024){
      throw Error("Task payload too large");
    }

    chunks.push(buffer);
  }

  const body=JSON.parse(
    Buffer.concat(chunks).toString("utf8")
  );

  if(!body ||
     typeof body!=="object" ||
     Array.isArray(body) ||
     Object.keys(body).length!==1 ||
     !/^par_[a-f0-9]{64}$/
       .test(body.requestId || "")){
    throw Error("Invalid task payload");
  }

  return body.requestId;
}

function makeHandler({
  crm,
  env=process.env,
  processRequest=processAuthRequest,
  authenticate=deliverVerifiedAuthentication,
  log=console.log
}={}){

  return async function handler(req,res){

    if(!workerEnabled(crm,env)){
      reply(res,503,{error:"Worker unavailable"});
      return;
    }

    if(req.url==="/health" && req.method==="GET"){
      reply(res,200,{ok:true});
      return;
    }

    if(req.url!=="/internal/auth/process"){
      reply(res,404,{error:"Not found"});
      return;
    }

    if(req.method!=="POST"){
      reply(res,405,{error:"Method not allowed"});
      return;
    }

    // Cloud Run IAM must authenticate the caller
    // before this handler is reached.
    // Cloud Tasks headers are NOT authentication.
    let id;

    try{
      id=await readTask(req);
    }catch(_){
      reply(res,400,{error:"Invalid task request"});
      return;
    }

    try{

      const result=await processRequest(
        crm,id,{
          authenticate:(request,{
            now,requestCreatedAt,
            requestAuthenticationGeneration
          })=>authenticate(
            crm,request,{
              env,now,requestCreatedAt,
              ...(requestAuthenticationGeneration!==undefined
                ?{requestAuthenticationGeneration}
                :{})
            }
          )
        }
      );

      const allowedStatuses=new Set([
        "processed",
        "unchanged",
        "expired",
        "delivery-uncertain"
      ]);

      log(
        "PROSPECT_AUTH_WORKER",
        JSON.stringify({
          status:allowedStatuses.has(result?.status)
            ?result.status
            :"unknown"
        })
      );

      // Never include recipient identity,
      // token values or provider response details.
      reply(res,200,{accepted:true});

    }catch(_){

      log(
        "PROSPECT_AUTH_WORKER",
        JSON.stringify({
          status:"processing-error"
        })
      );

      reply(res,503,{error:"Processing unavailable"});
    }
  };
}

function start(env=process.env){

  const crm=new CRM(
    makeStore(env),
    env.CRM_SCOPE
  );

  if(!workerEnabled(crm,env)){
    throw Error("Private authentication worker not authorized");
  }

  const server=http.createServer(
    makeHandler({crm,env})
  );

  server.requestTimeout=30000;
  server.headersTimeout=10000;

  server.listen(
    Number(env.PORT || 8080),
    "0.0.0.0",
    ()=>console.log(
      "PRIVATE_AUTH_WORKER_READY"
    )
  );

  return server;
}

if(require.main===module){

  try{
    start();
  }catch(_){
    console.error(
      "PRIVATE_AUTH_WORKER_STARTUP_FAILED"
    );
    process.exitCode=1;
  }
}

module.exports={
  makeHandler,
  start
};
