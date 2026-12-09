"use strict";

const {
  inspectContactIdentities,
  manageContactIdentity
}=require("../crm/alternateContactIdentities");

const {
  validateIdentityOperation
}=require("../crm/alternateIdentityPolicy");

const fail=(status,message)=>
  Object.assign(Error(message),{status});

function identityActionsEnabled(env){
  return env?.PHASE29_CONTACT_IDENTITIES_ENABLED==="true" &&
    env.PHASE26_ANGULAR_STAFF_ENABLED==="true";
}

function matchIdentityPath(pathname){
  const match=pathname.match(
    /^\/api\/staff\/prospects\/by-engagement\/(e_[a-f0-9]{40})\/identities$/
  );

  return match
    ?{engagementId:match[1]}
    :null;
}

async function executeIdentityAction({
  crm,
  env,
  contactId,
  method,
  actor,
  readBody
}){
  if(!identityActionsEnabled(env)){
    throw fail(404,"Not found");
  }

  if(!crm?.store ||
     !["rental-live","rental-staging"]
       .includes(crm.scope)){
    throw fail(403,"Invalid identity workspace");
  }

  if(typeof actor!=="string" ||
     !/^staff:accounts\.google\.com:[0-9]{6,30}$/
       .test(actor)){
    throw fail(403,"Verified staff identity required");
  }

  if(!/^c_[a-f0-9]{40}$/.test(contactId || "")){
    throw fail(404,"Contact unavailable");
  }

  if(method==="GET"){
    return inspectContactIdentities(
      crm,contactId,{actor}
    );
  }

  if(method!=="POST"){
    throw fail(405,"Method not allowed");
  }

  const body=await readBody();

  const operation=validateIdentityOperation(body);

  // Staging continues to use fictional contact data.
  // Phone additions remain disabled in staging until
  // their dedicated isolation policy is verified.

  if(crm.scope==="rental-staging" &&
     operation.action==="add"){
    if(operation.identity.type==="phone"){
      throw fail(
        400,
        "Phone additions are restricted in staging"
      );
    }

    if(!/@example\.test$/i.test(
      operation.identity.value
    )){
      throw fail(
        400,
        "Use a fictional example.test email"
      );
    }
  }

  if(crm.scope==="rental-staging" &&
     operation.action==="make-primary"){
    const inspection=await inspectContactIdentities(
      crm,contactId,{actor}
    );

    const selected=inspection.identities.find(
      identity=>identity.id===operation.identityId
    );

    if(!selected ||
       selected.type!=="email" ||
       !/@example\.test$/i.test(selected.value)){
      throw fail(
        400,
        "Select a fictional staging email"
      );
    }
  }

  return manageContactIdentity(
    crm,contactId,body,{actor}
  );
}

module.exports={
  identityActionsEnabled,
  matchIdentityPath,
  executeIdentityAction
};
