"use strict";

const {
  enabled,
  normalizeRequest
}=require("../crm/prospectEmailAuthentication");

const {
  enqueueAuthRequest
}=require("../crm/prospectAuthRequests");

const {
  dispatchConfig,
  makeAuthDispatcher
}=require("../crm/prospectAuthDispatch");

const {
  turnstileConfigured,
  verifyProspectAuthentication
}=require("./turnstile");

const {
  authorizedOrigin
}=require("./prospectSessionRoutes");

const {
  LocalAbuseGuard,
  peerIdentity
}=require("./localAbuseGuard");

const guard=new LocalAbuseGuard({
  maxRequests:30,
  maxInFlight:4,
  maxTotal:120
});

const REQUEST="/api/prospect/auth/request";
const STATUS="/api/prospect/auth/status";

const ACCEPTED={accepted:true};

function ready(crm,env){
  return Boolean(
    enabled(crm,env) &&
    turnstileConfigured(env) &&
    env.PHASE28_SAFE_PROSPECT_CONTEXT_ENABLED==="true" &&
    dispatchConfig(crm,env)!==null
  );
}

function reply(res,status,body){
  res.writeHead(status,{
    "Content-Type":"application/json",
    "Cache-Control":"no-store",
    "Pragma":"no-cache",
    "Referrer-Policy":"no-referrer",
    "X-Content-Type-Options":"nosniff"
  });

  res.end(JSON.stringify(body));
}

async function readRequest(req){
  const chunks=[];
  let size=0;

  for await(const chunk of req){
    const bytes=Buffer.isBuffer(chunk)
      ?chunk
      :Buffer.from(chunk);

    size+=bytes.length;

    if(size>4096){
      throw Object.assign(
        Error("Request too large"),
        {status:413}
      );
    }

    chunks.push(bytes);
  }

  let data;

  try{
    data=JSON.parse(
      Buffer.concat(chunks).toString("utf8")
    );
  }catch(_){
    throw Object.assign(
      Error("Invalid request"),
      {status:400}
    );
  }

  if(!data ||
     Array.isArray(data) ||
     typeof data!=="object" ||
     !normalizeRequest(data) ||
     typeof data.turnstileToken!=="string" ||
     data.turnstileToken.length<1 ||
     data.turnstileToken.length>2048 ||
     Object.keys(data).some(k=>
       !["email","propertyId","turnstileToken"].includes(k)
     )){
    throw Object.assign(
      Error("Invalid request"),
      {status:400}
    );
  }

  return data;
}

async function submitAuthentication(
  crm,input,{env,humanVerified}
){
  return enqueueAuthRequest(
    crm,input,{
      humanVerified,
      dispatch:makeAuthDispatcher(crm,env)
    }
  );
}

async function handleProspectAuthRoute({
  req,res,crm,env={},pathname,
  verify=verifyProspectAuthentication,
  authenticate=submitAuthentication,
  limiter=guard
}){
  if(![STATUS,REQUEST].includes(pathname)){
    return false;
  }

  const available=ready(crm,env);

  if(pathname===STATUS){
    if(req.method!=="GET"){
      reply(res,405,{error:"Method not allowed"});
      return true;
    }

    reply(res,200,{
      enabled:available,
      ...(available?{
        turnstileSiteKey:env.CRM_TURNSTILE_SITE_KEY
      }:{})
    });

    return true;
  }

  if(!available){
    reply(res,404,{error:"Not found"});
    return true;
  }

  if(req.method!=="POST"){
    reply(res,405,{error:"Method not allowed"});
    return true;
  }

  if(!authorizedOrigin(
    req.headers,env.PUBLIC_ORIGIN,env
  )){
    reply(res,403,{error:"Request not permitted"});
    return true;
  }

  if(!limiter.allow(peerIdentity(req)) ||
     !limiter.enter()){
    reply(res,429,{
      error:"Please wait before trying again."
    });
    return true;
  }

  try{
    let body;

    try{
      body=await readRequest(req);
    }catch(error){
      reply(res,error.status || 400,{
        error:"Invalid authentication request"
      });
      return true;
    }

    try{
      const verified=await verify({
        env,
        token:body.turnstileToken,
        requestOrigin:req.headers.origin
      });

      if(verified!==true){
        throw Error("Verification unavailable");
      }

    }catch(_){
      reply(res,403,{
        error:"Human verification required"
      });
      return true;
    }

    try{
      await authenticate(crm,{
        email:body.email,
        propertyId:body.propertyId
      },{
        env,
        humanVerified:true
      });
    }catch(_){
      // Never reveal identity or delivery outcomes.
    }

    reply(res,202,ACCEPTED);

  }finally{
    limiter.leave();
  }

  return true;
}

module.exports={
  ready,
  handleProspectAuthRoute
};
