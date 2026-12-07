"use strict";

const {
  resolveException
}=require("./calendlyExceptions");

const COLLECTION="calendly-exceptions";

const fail=(status,message)=>
  Object.assign(Error(message),{status});

function authorize(crm,actor){
  if(!crm?.store ||
     !["rental-live","rental-staging"]
       .includes(crm.scope)){
    throw fail(503,"Exception service unavailable");
  }

  if(!/^staff:accounts\.google\.com:[0-9]{6,30}$/
    .test(actor || "")){
    throw fail(403,"Verified staff identity required");
  }
}

async function inspectOwnerException(
  crm,id,{actor}={}
){
  authorize(crm,actor);

  if(!/^ce_[a-f0-9]{40}$/.test(id || "")){
    throw fail(400,"Invalid exception reference");
  }

  const row=await crm.store.get(
    COLLECTION,id
  );

  if(!row ||
     row.value.id!==id ||
     row.value.scope!==crm.scope){
    throw fail(404,"Exception unavailable");
  }

  const e=row.value;

  return {
    exceptionId:id,
    version:row.version,
    status:e.status,
    classification:e.classification,
    propertyId:e.propertyId || null,
    bookingId:e.bookingId || null,
    engagementId:e.engagementId || null,
    firstDetectedAt:e.firstDetectedAt,
    lastDetectedAt:e.lastDetectedAt,
    occurrences:e.occurrences,
    resolution:e.status==="resolved"
      ?{
        at:e.resolution?.at || null
      }
      :null
  };
}

async function resolveOwnerException(
  crm,id,input,{actor,now=new Date()}={}
){
  authorize(crm,actor);

  if(!input ||
     typeof input!=="object" ||
     Array.isArray(input) ||
     Object.keys(input).some(key=>
       ![
         "expectedVersion",
         "evidence",
         "confirmed"
       ].includes(key)
     )){
    throw fail(400,"Invalid exception resolution");
  }

  return resolveException(
    crm,id,{
      actor,
      now,
      expectedVersion:input.expectedVersion,
      evidence:input.evidence,
      confirmed:input.confirmed
    }
  );
}

module.exports={
  inspectOwnerException,
  resolveOwnerException
};
