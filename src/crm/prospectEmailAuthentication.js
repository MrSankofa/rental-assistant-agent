"use strict";

const {
  identitySuspended
}=require("./contactIdentitySuspension");

const crypto=require("crypto");

const {
  makeCalendlyCandidateLookup
}=require("./calendlyCandidates");

const {
  issueReturnLink
}=require("./prospectIdentity");

const {
  reserveAuthRequest
}=require("./prospectAuthLimiter");

const {
  sendResendEmail
}=require("./resendTransport");

const {
  brandedEnabled,
  publicOrigins
}=require("../http/publicOrigins");

const ACCEPTED=Object.freeze({
  accepted:true
});

const CLOSED_STAGES=new Set([
  "DENIED",
  "WITHDRAWN",
  "MOVE_IN_COMPLETED"
]);

const AUTH_LINK_TTL_MS=30*60*1000;

function enabled(crm,env){
  const staging=
    env.K_SERVICE==="rental-assistant-staging" &&
    crm?.scope==="rental-staging" &&
    crm.store?.databaseId==="rental-email-staging" &&
    env.CRM_DATABASE==="rental-email-staging" &&
    env.CRM_REAL_INTAKE_ENABLED!=="true";

  const live=
    env.K_SERVICE==="rental-assistant-live-candidate" &&
    crm?.scope==="rental-live" &&
    crm.store?.databaseId==="rental-leads-prod" &&
    env.CRM_DATABASE==="rental-leads-prod" &&
    env.PHASE28_PROSPECT_EMAIL_AUTH_LIVE_ENABLED==="true" &&
    env.CRM_REAL_INTAKE_ENABLED==="true";

  return Boolean(
    (staging || live) &&
    env.GOOGLE_CLOUD_PROJECT==="altruistic-platform" &&
    env.CRM_SCOPE===crm.scope &&
    env.CRM_BACKEND==="firestore" &&
    env.CRM_DELIVERY_MODE==="disabled" &&
    env.CRM_PRODUCTION_EMAIL_ENABLED==="false" &&
    env.PROSPECT_SESSION_ENABLED==="true" &&
    env.PHASE28_PROSPECT_EMAIL_AUTH_ENABLED==="true" &&
    env.CRM_STAFF_ENABLED!=="true" &&
    env.CRM_REAL_STAFF_ENABLED!=="true" &&
    !env.FIRESTORE_EMULATOR_HOST &&
    !env.RESEND_API_KEY &&
    publicOrigins(env).length>0
  );
}

function normalizeRequest(input){
  if(!input ||
     typeof input.email!=="string" ||
     !["virginia","ziegler"].includes(
       input.propertyId
     )){
    return null;
  }

  const email=input.email.trim().toLowerCase();

  if(email.length>254 ||
     !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/
       .test(email)){
    return null;
  }

  return {
    email,
    propertyId:input.propertyId
  };
}

function linkOrigin(env){
  return brandedEnabled(env)
    ?"https://rentals.altruisticdevelopment.com"
    :env.PUBLIC_ORIGIN;
}

function makeAuthenticationEmail({
  email,token,origin
}){
  if(!/^[A-Za-z0-9_-]{40,100}$/.test(token) ||
     typeof origin!=="string" ||
     !/^https:\/\/[a-z0-9.-]+$/.test(origin)){
    throw Error("Invalid authentication email");
  }

  const url=new URL("/",origin);

  url.hash=new URLSearchParams({
    "resume":token
  }).toString();

  return {
    from:"Rental Assistant <rentals@altruisticdevelopment.com>",
    to:email,
    subject:"Continue your rental inquiry securely",
    text:[
      "You requested secure access to your rental inquiry.",
      "",
      "Use this single-use link within 30 minutes:",
      url.toString(),
      "",
      "If you did not request this email, you can ignore it.",
      "Do not forward this link to anyone."
    ].join("\n"),
    idempotencyKey:"auth_"+crypto
      .createHash("sha256")
      .update(token)
      .digest("hex")
  };
}

function workerEnabled(crm,env){
  const staging=
    env.K_SERVICE==="rental-prospect-auth-staging" &&
    crm?.scope==="rental-staging" &&
    crm.store?.databaseId==="rental-email-staging" &&
    env.CRM_DATABASE==="rental-email-staging" &&
    env.PHASE28_PROSPECT_AUTH_TEST_DELIVERY==="true";

  const live=
    env.K_SERVICE==="rental-prospect-auth-live" &&
    crm?.scope==="rental-live" &&
    crm.store?.databaseId==="rental-leads-prod" &&
    env.CRM_DATABASE==="rental-leads-prod" &&
    env.PHASE28_PROSPECT_AUTH_WORKER_LIVE_ENABLED==="true";

  return Boolean(
    (staging || live) &&
    env.GOOGLE_CLOUD_PROJECT==="altruistic-platform" &&
    env.CRM_SCOPE===crm.scope &&
    env.CRM_BACKEND==="firestore" &&
    env.CRM_DELIVERY_MODE==="disabled" &&
    env.CRM_PRODUCTION_EMAIL_ENABLED==="false" &&
    env.PHASE28_PROSPECT_AUTH_WORKER_ENABLED==="true" &&
    env.PHASE28_PROSPECT_AUTH_EMAIL_DELIVERY_ENABLED==="true" &&
    typeof env.PROSPECT_AUTH_RESEND_API_KEY==="string" &&
    env.PROSPECT_AUTH_RESEND_API_KEY.startsWith("re_") &&
    env.CRM_REAL_INTAKE_ENABLED!=="true" &&
    env.CRM_PUBLIC_INTAKE_ENABLED!=="true" &&
    env.CRM_STAFF_ENABLED!=="true" &&
    env.CRM_REAL_STAFF_ENABLED!=="true" &&
    !env.FIRESTORE_EMULATOR_HOST &&
    !env.RESEND_API_KEY &&
    (
      live
        ?env.AUTH_LINK_ORIGIN===
          "https://rentals.altruisticdevelopment.com"
        :env.AUTH_LINK_ORIGIN===
          "https://rental-assistant-staging-mucnnafpaa-ul.a.run.app"
    )
  );
}

async function deliverVerifiedAuthentication(
  crm,input,{
    env={},
    now=Date.now(),
    requestCreatedAt,
    requestAuthenticationGeneration,
    loadCandidates,
    issue=issueReturnLink,
    deliver=sendResendEmail
  }={}
){
  if(!workerEnabled(crm,env)){
    throw Error("Authentication worker not authorized");
  }

  // Queued authentication requires trusted request provenance.
  if(!Number.isSafeInteger(requestCreatedAt) ||
     requestCreatedAt<0 ||
     !Number.isSafeInteger(now) ||
     requestCreatedAt>now){
    return ACCEPTED;
  }

  const request=normalizeRequest(input);

  if(!request){
    return ACCEPTED;
  }

  const staging=crm.scope==="rental-staging";

  if(staging &&
     request.email!==env.PHASE28_AUTH_TEST_RECIPIENT){
    return ACCEPTED;
  }

  const lookup=loadCandidates ||
    makeCalendlyCandidateLookup(crm);

  const candidates=await lookup(request);

  if(candidates?.complete!==true ||
     candidates.contacts?.length!==1 ||
     candidates.engagements?.length!==1){
    return ACCEPTED;
  }

  const contact=candidates.contacts[0];
  const engagement=candidates.engagements[0];

  if(!contact ||
     !engagement ||
     contact.archivedAt ||
     identitySuspended(contact,"email") ||
     engagement.archivedAt ||
     engagement.supersededBy ||
     (contact.scope && contact.scope!==crm.scope) ||
     (engagement.scope && engagement.scope!==crm.scope) ||
     contact.email?.trim().toLowerCase()!==request.email ||
     engagement.contactId!==contact.id ||
     engagement.targetId!==request.propertyId ||
     engagement.domain!=="rental" ||
     CLOSED_STAGES.has(engagement.stage)){
    return ACCEPTED;
  }

  if(staging &&
     (
       !/^Fictional\s+/i.test(contact.name || "") ||
       contact.phone
     )){
    return ACCEPTED;
  }

  const link=await issue(crm.store,{
    contactId:contact.id,
    engagementId:engagement.id,
    email:request.email
  },{
    clock:()=>now,
    ttlMs:AUTH_LINK_TTL_MS,
    requestCreatedAt,
    ...(requestAuthenticationGeneration!==undefined
      ?{requestAuthenticationGeneration}
      :{})
  });

  const message=makeAuthenticationEmail({
    email:request.email,
    token:link.token,
    origin:env.AUTH_LINK_ORIGIN
  });

  await deliver(message,{
    apiKey:env.PROSPECT_AUTH_RESEND_API_KEY,
    fetchFn:(url,options)=>globalThis.fetch(url,{
      ...options,
      redirect:"error",
      signal:AbortSignal.timeout(5000)
    })
  });

  return ACCEPTED;
}

async function requestProspectAuthentication(
  crm,input,{
    env={},
    now=Date.now(),
    humanVerified=false,
    reserve=reserveAuthRequest,
    loadCandidates,
    issue=issueReturnLink,
    deliver=sendResendEmail
  }={}
){
  // Coordinated authentication must use the provenance-aware
  // queue. The legacy synchronous path cannot bypass it.
  if(crm?.store?.authenticationGenerationCoordination ||
     !enabled(crm,env)){
    return ACCEPTED;
  }

  const request=normalizeRequest(input);

  if(!request || humanVerified!==true){
    return ACCEPTED;
  }

  const staging=crm.scope==="rental-staging";

  // Staging must never deliver to genuine prospects.
  if(staging &&
     (
       env.PHASE28_PROSPECT_AUTH_TEST_DELIVERY!=="true" ||
       request.email!==env.PHASE28_AUTH_TEST_RECIPIENT
     )){
    return ACCEPTED;
  }

  // Authentication email has its own credential and gate.
  // Do not enable general CRM or marketing delivery.
  if(env.PHASE28_PROSPECT_AUTH_EMAIL_DELIVERY_ENABLED!=="true" ||
     typeof env.PROSPECT_AUTH_RESEND_API_KEY!=="string" ||
     !env.PROSPECT_AUTH_RESEND_API_KEY.startsWith("re_")){
    return ACCEPTED;
  }

  try{
    const reservation=await reserve(
      crm,request.email,{now}
    );

    if(!reservation.allowed){
      return ACCEPTED;
    }

    const lookup=loadCandidates ||
      makeCalendlyCandidateLookup(crm);

    const candidates=await lookup(request);

    if(candidates?.complete!==true ||
       candidates.contacts?.length!==1 ||
       candidates.engagements?.length!==1){
      return ACCEPTED;
    }

    const contact=candidates.contacts[0];
    const engagement=candidates.engagements[0];

    if(!contact ||
       !engagement ||
       contact.archivedAt ||
     identitySuspended(contact,"email") ||
       engagement.archivedAt ||
       engagement.supersededBy ||
       (contact.scope && contact.scope!==crm.scope) ||
       (engagement.scope && engagement.scope!==crm.scope) ||
       contact.email?.trim().toLowerCase()!==request.email ||
       engagement.contactId!==contact.id ||
       engagement.targetId!==request.propertyId ||
       engagement.domain!=="rental" ||
       CLOSED_STAGES.has(engagement.stage)){
      return ACCEPTED;
    }

    if(staging &&
       (
         !/^Fictional\s+/i.test(contact.name || "") ||
         contact.phone
       )){
      return ACCEPTED;
    }

    const link=await issue(crm.store,{
      contactId:contact.id,
      engagementId:engagement.id,
      email:request.email
    },{
      clock:()=>now,
      ttlMs:AUTH_LINK_TTL_MS
    });

    const message=makeAuthenticationEmail({
      email:request.email,
      token:link.token,
      origin:linkOrigin(env)
    });

    await deliver(message,{
      apiKey:env.PROSPECT_AUTH_RESEND_API_KEY,
      fetchFn:(url,options)=>globalThis.fetch(url,{
        ...options,
        redirect:"error",
        signal:AbortSignal.timeout(5000)
      })
    });

  }catch(_){
    // Never return identity existence, delivery details,
    // email provider errors or token values to a caller.
    return ACCEPTED;
  }

  return ACCEPTED;
}

module.exports={
  workerEnabled,
  deliverVerifiedAuthentication,
  enabled,
  normalizeRequest,
  makeAuthenticationEmail,
  requestProspectAuthentication,
  AUTH_LINK_TTL_MS
};
