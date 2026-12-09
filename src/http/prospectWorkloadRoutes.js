"use strict";

const {
  inspectContactResolution,
  resolveContactWork,
  returnDeferredProspect
}=require("../crm/contactResolution");

const fail=(status,message)=>
  Object.assign(Error(message),{status});

function workloadActionsEnabled(env){
  return env?.PHASE29_WORKLOAD_ACTIONS_ENABLED==="true" &&
    env.PHASE26_ANGULAR_STAFF_ENABLED==="true";
}

function matchWorkloadPath(pathname){
  const match=pathname.match(
    /^\/api\/staff\/prospects\/by-engagement\/(e_[a-f0-9]{40})\/(contact-resolution|return-deferred)$/
  );

  return match
    ?{engagementId:match[1],operation:match[2]}
    :null;
}

async function executeWorkloadAction({
  crm,
  env,
  path,
  method,
  actor,
  readBody
}){
  if(!workloadActionsEnabled(env)){
    throw fail(404,"Not found");
  }

  if(typeof actor!=="string" ||
     !/^staff:accounts\.google\.com:[0-9]{6,30}$/
       .test(actor)){
    throw fail(403,"Verified staff identity required");
  }

  if(!path ||
     !/^e_[a-f0-9]{40}$/.test(path.engagementId || "")){
    throw fail(404,"Not found");
  }

  const id=path.engagementId;

  if(path.operation==="contact-resolution" &&
     method==="GET"){
    return inspectContactResolution(
      crm,id,{actor}
    );
  }

  if(path.operation==="contact-resolution" &&
     method==="POST"){
    return resolveContactWork(
      crm,id,await readBody(),{actor}
    );
  }

  if(path.operation==="return-deferred" &&
     method==="POST"){
    return returnDeferredProspect(
      crm,id,await readBody(),{actor}
    );
  }

  throw fail(405,"Method not allowed");
}

module.exports={
  workloadActionsEnabled,
  matchWorkloadPath,
  executeWorkloadAction
};
