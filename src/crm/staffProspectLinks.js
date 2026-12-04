"use strict";

const {
  issueReturnLink
}=require("./prospectIdentity");

const fail=(status,message)=>
  Object.assign(Error(message),{status});

async function createStaffProspectLink(
  crm,engagementId,input,{actor,env={}}={}
){
  if(!["rental-live","rental-staging"]
       .includes(crm?.scope) ||
     !/^staff:accounts\.google\.com:[0-9]{6,30}$/
       .test(actor || "")){
    throw fail(403,"Verified staff required");
  }

  if(env.PHASE26_PERSONALIZED_LINKS_ENABLED!=="true"){
    throw fail(403,"Personalized links disabled");
  }

  if(input?.confirmed!==true ||
     Object.keys(input).some(k=>k!=="confirmed") ||
     !/^e_[a-f0-9]{40}$/.test(
       engagementId || ""
     )){
    throw fail(400,"Confirm selected prospect");
  }

  const row=await crm.store.get(
    "engagements",engagementId
  );

  const e=row?.value;

  if(!e ||
     e.id!==engagementId ||
     e.archivedAt ||
     e.supersededBy ||
     e.stage==="WITHDRAWN" ||
     e.domain!=="rental" ||
     (e.scope && e.scope!==crm.scope)){
    throw fail(409,"Inquiry unavailable");
  }

  const contact=await crm.store.get(
    "contacts",e.contactId
  );

  const c=contact?.value;

  if(!c ||
     c.archivedAt ||
     c.doNotContact ||
     c.optedOutAt ||
     e.optedOutAt ||
     (c.scope && c.scope!==crm.scope) ||
     !c.email){
    throw fail(409,"Contact identity requires review");
  }

  const recorded=
    c.consent?.recording===true ||
    (
      c.origin==="manual-staff" &&
      c.staffRecording?.confirmed===true &&
      /^staff:accounts\.google\.com:[0-9]{6,30}$/
        .test(c.staffRecording.actor || "")
    );

  if(!recorded){
    throw fail(409,"Contact recording not authorized");
  }

  const origin=crm.scope==="rental-live"
    ?"https://rentals.altruisticdevelopment.com"
    :env.PHASE26_STAGING_PROSPECT_ORIGIN;

  if(crm.scope==="rental-staging" &&
     !/^https:\/\/[a-z0-9-]+---rental-assistant-staging-mucnnafpaa-ul\.a\.run\.app$/
       .test(origin || "")){
    throw fail(409,"Staging prospect origin unavailable");
  }

  const issued=await issueReturnLink(
    crm.store,{
      contactId:e.contactId,
      engagementId,
      email:c.email
    }
  );

  await crm.audit(
    actor,
    "staff-prospect-link-issued",
    engagementId,{
      expiresAt:issued.expiresAt,
      propertyId:e.targetId
    }
  );

  return {
    url:origin+"/#resume="+
      encodeURIComponent(issued.token),
    expiresAt:issued.expiresAt,
    deliveryEnabled:false
  };
}

module.exports={createStaffProspectLink};
