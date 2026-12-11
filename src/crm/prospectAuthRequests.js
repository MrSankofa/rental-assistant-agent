"use strict";

const crypto=require("crypto");

const {
  StoreConflict
}=require("./storage");

const {
  normalizeRequest
}=require("./prospectEmailAuthentication");

const {
  reserveAuthRequest
}=require("./prospectAuthLimiter");

const {
  retentionTimestamp
}=require("./prospectRetention");

const {
  readAuthenticationGeneration,
  authenticationGenerationMatches
}=require("./authenticationGeneration");

const COLLECTION="prospect-auth-requests";

const REQUEST_TTL_MS=10*60*1000;

const RETENTION_MS=24*60*60*1000;

const ACCEPTED=Object.freeze({
  accepted:true
});

const fail=(status,message)=>
  Object.assign(Error(message),{status});

function authorize(crm){
  if(!crm?.store ||
     !["rental-live","rental-staging"]
       .includes(crm.scope) ||
     typeof crm.store.commit!=="function"){
    throw fail(503,"Authentication request service unavailable");
  }
}

function validId(id){
  return typeof id==="string" &&
    /^par_[a-f0-9]{64}$/.test(id);
}

function validTime(now){
  return Number.isSafeInteger(now) &&
    now>=0;
}

async function enqueueAuthRequest(
  crm,input,{
    now=Date.now(),
    humanVerified=false,
    reserve=reserveAuthRequest,
    dispatch
  }={}
){
  authorize(crm);

  const request=normalizeRequest(input);

  if(!request ||
     humanVerified!==true ||
     !validTime(now) ||
     typeof dispatch!=="function"){
    return ACCEPTED;
  }

  try{
    // Identical operation for known and unknown
    // email identities. No CRM identity lookup.
    const reservation=await reserve(
      crm,request.email,{now}
    );

    if(!reservation.allowed){
      return ACCEPTED;
    }

    const generation=crm.store.authenticationGenerationCoordination
      ?await readAuthenticationGeneration(crm,request.email)
      :undefined;

    const id="par_"+crypto
      .randomBytes(32).toString("hex");

    const value={
      id,
      scope:crm.scope,
      schemaVersion:1,
      status:"pending",
      ...(generation!==undefined
        ?{authenticationGeneration:generation}
        :{}),
      email:request.email,
      propertyId:request.propertyId,
      createdAt:new Date(now).toISOString(),
      expiresAt:new Date(
        now+REQUEST_TTL_MS
      ).toISOString(),
      deleteAfter:new Date(
        now+RETENTION_MS
      ).toISOString()
    };

    await crm.store.commit([{
      operation:"create",
      collection:COLLECTION,
      id,
      value
    }],generation!==undefined
      ?{authenticationGenerationGuard:{
        email:request.email,
        expected:generation
      }}
      :{});

    // Dispatch receives only the opaque request ID.
    // No email or authentication token enters
    // the external task payload.
    await dispatch({requestId:id});

  }catch(_){
    // Never expose queue, identity or delivery
    // outcomes through the public response.
  }

  return ACCEPTED;
}

function validateRecord(row,crm,id){
  const value=row?.value;

  if(!value ||
     value.id!==id ||
     value.scope!==crm.scope ||
     value.schemaVersion!==1 ||
     ![
       "pending",
       "processing",
       "processed",
       "expired",
       "delivery-uncertain"
     ].includes(value.status) ||
     !Number.isFinite(
       Date.parse(value.createdAt)
     ) ||
     !Number.isFinite(
       Date.parse(value.expiresAt)
     ) ||
     !Number.isFinite(
       Date.parse(value.deleteAfter)
     )){
    throw fail(409,"Authentication request unavailable");
  }

  try{
    retentionTimestamp(COLLECTION,value);
  }catch(_){
    throw fail(
      409,
      "Authentication request unavailable"
    );
  }

  return value;
}

function scrubbedRecord(
  value,status,now
){
  return {
    id:value.id,
    scope:value.scope,
    schemaVersion:1,
    status,
    createdAt:value.createdAt,
    expiresAt:value.expiresAt,
    deleteAfter:value.deleteAfter,
    processedAt:new Date(now).toISOString()
  };
}

async function claimAuthRequest(
  crm,id,{now=Date.now()}={}
){
  authorize(crm);

  if(!validId(id) || !validTime(now)){
    throw fail(400,"Invalid authentication request reference");
  }

  const row=await crm.store.get(
    COLLECTION,id
  );

  if(!row){
    return null;
  }

  const value=validateRecord(
    row,crm,id
  );

  if(value.status!=="pending"){
    return null;
  }

  if(Date.parse(value.createdAt)>now ||
     Date.parse(value.expiresAt)<=now){

    try{
      await crm.store.commit([{
        operation:"replace",
        collection:COLLECTION,
        id,
        expectedVersion:row.version,
        value:scrubbedRecord(
          value,"expired",now
        )
      }]);
    }catch(error){
      if(!(error instanceof StoreConflict)){
        throw error;
      }
    }

    return null;
  }

  const request=normalizeRequest(value);

  if(!request){
    throw fail(409,"Invalid stored authentication request");
  }

  const generation=value.authenticationGeneration;

  if(crm.store.authenticationGenerationCoordination){
    const current=await readAuthenticationGeneration(
      crm,request.email
    );

    if(!authenticationGenerationMatches(generation,current)){
      await crm.store.commit([{
        operation:"replace",
        collection:COLLECTION,
        id,
        expectedVersion:row.version,
        value:scrubbedRecord(value,"expired",now)
      }]);
      return null;
    }
  }

  const claimId="pac_"+crypto
    .randomBytes(24).toString("hex");

  // Remove recipient identity from the durable
  // record before starting delivery.
  const processing={
    ...scrubbedRecord(
      value,"processing",now
    ),
    claimId,
    claimedAt:new Date(now).toISOString()
  };

  try{
    await crm.store.commit([{
      operation:"replace",
      collection:COLLECTION,
      id,
      expectedVersion:row.version,
      value:processing
    }],crm.store.authenticationGenerationCoordination
      ?{authenticationGenerationGuard:{
        email:request.email,
        expected:generation
      }}
      :{});
  }catch(error){
    if(error instanceof StoreConflict){
      return null;
    }

    throw error;
  }

  return {
    requestId:id,
    claimId,
    request,
    requestCreatedAt:Date.parse(value.createdAt),
    ...(generation!==undefined
      ?{requestAuthenticationGeneration:generation}
      :{}),
    expiresAt:value.expiresAt
  };
}

async function finishAuthRequest(
  crm,id,claimId,{
    now=Date.now(),
    status="processed"
  }={}
){
  authorize(crm);

  if(!validId(id) ||
     !validTime(now) ||
     !/^pac_[a-f0-9]{48}$/
       .test(claimId || "") ||
     ![
       "processed",
       "delivery-uncertain",
       "expired"
     ].includes(status)){
    throw fail(400,"Invalid authentication completion");
  }

  const row=await crm.store.get(
    COLLECTION,id
  );

  if(!row){
    return false;
  }

  const value=validateRecord(
    row,crm,id
  );

  if(value.status!=="processing" ||
     value.claimId!==claimId){
    return false;
  }

  try{
    await crm.store.commit([{
      operation:"replace",
      collection:COLLECTION,
      id,
      expectedVersion:row.version,
      value:scrubbedRecord(
        value,status,now
      )
    }]);
  }catch(error){
    if(error instanceof StoreConflict){
      return false;
    }

    throw error;
  }

  return true;
}

async function processAuthRequest(
  crm,id,{
    clock=Date.now,
    authenticate
  }={}
){
  authorize(crm);

  if(typeof authenticate!=="function" ||
     typeof clock!=="function"){
    throw fail(503,"Authentication worker unavailable");
  }

  const claim=await claimAuthRequest(
    crm,id,{now:clock()}
  );

  if(!claim){
    return {status:"unchanged"};
  }

  let status="processed";

  try{
    const current=clock();

    if(Date.parse(claim.expiresAt)<=current){
      status="expired";
    }else{
      await authenticate(
        claim.request,{
          now:current,
          requestCreatedAt:claim.requestCreatedAt,
          ...(claim.requestAuthenticationGeneration!==undefined
            ?{requestAuthenticationGeneration:
              claim.requestAuthenticationGeneration}
            :{})
        }
      );
    }

  }catch(_){
    // A delivery timeout can happen after the
    // provider accepts a message. Never issue a
    // second authentication link automatically.
    status="delivery-uncertain";
  }

  await finishAuthRequest(
    crm,
    claim.requestId,
    claim.claimId,{
      now:clock(),
      status
    }
  );

  return {status};
}

module.exports={
  COLLECTION,
  REQUEST_TTL_MS,
  RETENTION_MS,
  enqueueAuthRequest,
  claimAuthRequest,
  finishAuthRequest,
  processAuthRequest
};
