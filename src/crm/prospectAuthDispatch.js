"use strict";

const PROJECT="altruistic-platform";

const TARGETS=Object.freeze({
  "rental-staging":{
    service:"rental-assistant-staging",
    queue:"rental-prospect-auth-staging",
    worker:"rental-prospect-auth-staging",
    origin:"https://rental-prospect-auth-staging-mucnnafpaa-ul.a.run.app",
    invoker:"rental-auth-task-staging"
  },
  "rental-live":{
    service:"rental-assistant-live-candidate",
    queue:"rental-prospect-auth-live",
    worker:"rental-prospect-auth-live",
    origin:"https://rental-prospect-auth-live-mucnnafpaa-ul.a.run.app",
    invoker:"rental-auth-task-live"
  }
});

function dispatchConfig(crm,env){

  const target=TARGETS[crm?.scope];

  if(!target ||
     env.K_SERVICE!==target.service ||
     env.GOOGLE_CLOUD_PROJECT!==PROJECT ||
     env.CRM_SCOPE!==crm.scope ||
     env.PHASE28_PROSPECT_AUTH_ASYNC_ENABLED!=="true" ||
     env.PROSPECT_AUTH_RESEND_API_KEY ||
     env.RESEND_API_KEY ||
     env.FIRESTORE_EMULATOR_HOST ||
     (
       crm.scope==="rental-live" &&
       env.PHASE28_PROSPECT_AUTH_ASYNC_LIVE_ENABLED!=="true"
     ) ||
     env.PROSPECT_AUTH_QUEUE!==target.queue ||
     env.PROSPECT_AUTH_QUEUE_LOCATION!=="us-east1" ||
     env.PROSPECT_AUTH_TASK_INVOKER!==
       target.invoker+"@"+PROJECT+".iam.gserviceaccount.com"){
    return null;
  }

  const origin=env.PROSPECT_AUTH_WORKER_ORIGIN;

  // Only the designated environment-specific
  // worker may receive authentication tasks.
  if(origin!==target.origin){
    return null;
  }

  return {
    project:PROJECT,
    location:"us-east1",
    queue:target.queue,
    origin,
    invoker:env.PROSPECT_AUTH_TASK_INVOKER
  };
}

async function metadataToken(fetchFn){

  const response=await fetchFn(
    "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token",
    {
      method:"GET",
      redirect:"error",
      signal:AbortSignal.timeout(3000),
      headers:{
        "Metadata-Flavor":"Google"
      }
    }
  );

  if(!response.ok){
    throw Error("Task dispatch credentials unavailable");
  }

  const body=await response.json();

  if(typeof body?.access_token!=="string" ||
     !body.access_token){
    throw Error("Invalid task dispatch credentials");
  }

  return body.access_token;
}

function makeAuthDispatcher(
  crm,env,{
    fetchFn=globalThis.fetch,
    getToken
  }={}
){
  const config=dispatchConfig(crm,env);

  if(!config ||
     typeof fetchFn!=="function"){
    throw Error("Authentication dispatch unavailable");
  }

  const tokenProvider=getToken ||
    (()=>metadataToken(fetchFn));

  const parent=[
    "projects",config.project,
    "locations",config.location,
    "queues",config.queue
  ].join("/");

  return async function dispatch({requestId}){

    if(!/^par_[a-f0-9]{64}$/
      .test(requestId || "")){
      throw Error("Invalid task request reference");
    }

    const token=await tokenProvider();

    if(typeof token!=="string" || !token){
      throw Error("Task authorization unavailable");
    }

    const task={
      name:parent+"/tasks/"+requestId,
      dispatchDeadline:"60s",
      httpRequest:{
        httpMethod:"POST",
        url:config.origin+"/internal/auth/process",
        headers:{
          "Content-Type":"application/json"
        },
        body:Buffer.from(
          JSON.stringify({requestId}),
          "utf8"
        ).toString("base64"),
        oidcToken:{
          serviceAccountEmail:config.invoker,
          audience:config.origin
        }
      }
    };

    const response=await fetchFn(
      "https://cloudtasks.googleapis.com/v2/"+
        parent+"/tasks",
      {
        method:"POST",
        redirect:"error",
        signal:AbortSignal.timeout(5000),
        headers:{
          Authorization:"Bearer "+token,
          "Content-Type":"application/json"
        },
        body:JSON.stringify({task})
      }
    );

    // A deterministic task name makes dispatch
    // retries for the same request idempotent.
    if(response.status===409){
      return {accepted:true};
    }

    if(!response.ok){
      throw Error("Authentication task dispatch failed");
    }

    return {accepted:true};
  };
}

module.exports={
  dispatchConfig,
  makeAuthDispatcher
};
