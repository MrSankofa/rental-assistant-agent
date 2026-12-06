"use strict";

const crypto=require("crypto");
const {StoreConflict}=require("./storage");

const COLLECTION="calendly-exceptions";

const ACTIONS=new Set([
  "staff-review",
  "staff-outcome-required",
  "verify-provider-before-recovery"
]);

function fail(status,message){
  return Object.assign(Error(message),{status});
}

function authorize(crm){
  if(!crm?.store ||
     !["rental-staging","rental-live"].includes(
       crm.scope
     ) ||
     typeof crm.store.commit!=="function"){
    throw fail(503,"Exception repository unavailable");
  }
}

function exceptionId(scope,issue){
  return "ce_"+crypto.createHash("sha256")
    .update(JSON.stringify([
      scope,
      issue.bookingId || null,
      issue.engagementId || null,
      issue.classification
    ]))
    .digest("hex").slice(0,40);
}

function validateIssue(issue){
  if(!issue ||
     (!issue.bookingId && !issue.engagementId) ||
     (issue.bookingId &&
      !/^[A-Za-z0-9_-]{8,120}$/.test(
        issue.bookingId
      )) ||
     (issue.engagementId &&
      !/^[A-Za-z0-9_-]{8,120}$/.test(
        issue.engagementId
      )) ||
     !/^[a-z0-9-]{3,100}$/.test(
       issue.classification || ""
     ) ||
     !ACTIONS.has(issue.action)){
    throw fail(400,"Invalid reconciliation exception");
  }
}

function validateObservation(runId,now){
  if(!/^[A-Za-z0-9_-]{12,100}$/.test(
    runId || ""
  ) ||
     !(now instanceof Date) ||
     !Number.isFinite(now.getTime())){
    throw fail(400,"Invalid reconciliation observation");
  }
}

async function observeException(
  crm,issue,{
    runId,
    now=new Date()
  }={}
){
  authorize(crm);
  validateIssue(issue);
  validateObservation(runId,now);

  const id=exceptionId(crm.scope,issue);
  const at=now.toISOString();

  const observationId="co_"+crypto
    .createHash("sha256")
    .update(JSON.stringify([id,runId]))
    .digest("hex").slice(0,40);

  for(let attempt=0;attempt<5;attempt++){

    const previous=await crm.store.get(
      COLLECTION,id
    );

    const existingObservation=await crm.store.get(
      "calendly-observations",observationId
    );

    if(existingObservation){
      return {
        id,
        changed:false,
        duplicate:true
      };
    }

    const current=previous?.value;

    if(current &&
       (
         current.scope!==crm.scope ||
         current.id!==id
       )){
      throw fail(409,"Exception ownership conflict");
    }

    // An older worker cannot reopen or replace newer state.
    if(current &&
       Date.parse(current.updatedAt)>now.getTime()){
      return {
        id,
        changed:false,
        stale:true
      };
    }

    if(current?.status==="resolved" &&
       Date.parse(current.updatedAt)>=now.getTime()){
      return {
        id,
        changed:false,
        stale:true
      };
    }

    const reopening=current?.status==="resolved";

    const updated={
      id,
      scope:crm.scope,
      bookingId:issue.bookingId || null,
      engagementId:issue.engagementId || null,
      propertyId:issue.propertyId || null,
      classification:issue.classification,
      action:issue.action,
      status:"open",
      firstDetectedAt:
        current?.firstDetectedAt || at,
      lastDetectedAt:at,
      updatedAt:at,
      occurrences:(current?.occurrences || 0)+1,
      reopenCount:
        (current?.reopenCount || 0)+(reopening?1:0),
      lastRunId:runId,
      resolution:null,
      previousResolution:reopening
        ?current.resolution
        :(current?.previousResolution || null)
    };

    try{
      await crm.store.commit([
        previous
          ?{
              operation:"replace",
              collection:COLLECTION,
              id,
              expectedVersion:previous.version,
              value:updated
            }
          :{
              operation:"create",
              collection:COLLECTION,
              id,
              value:updated
            },
        {
          operation:"create",
          collection:"calendly-observations",
          id:observationId,
          value:{
            id:observationId,
            scope:crm.scope,
            exceptionId:id,
            runId,
            observedAt:at
          }
        }
      ]);

      return {
        id,
        changed:true,
        created:!previous,
        reopened:reopening
      };

    }catch(error){
      if(!(error instanceof StoreConflict)){
        throw error;
      }
    }
  }

  throw new StoreConflict();
}

async function resolveException(
  crm,id,{
    actor,
    expectedVersion,
    evidence,
    confirmed,
    now=new Date()
  }={}
){
  authorize(crm);

  if(!/^ce_[a-f0-9]{40}$/.test(id || "") ||
     typeof expectedVersion!=="string" ||
     !expectedVersion ||
     !/^staff:accounts\.google\.com:[0-9]{6,30}$/
       .test(actor || "") ||
     confirmed!==true ||
     typeof evidence!=="string" ||
     evidence.trim().length<10 ||
     evidence.length>300 ||
     !(now instanceof Date) ||
     !Number.isFinite(now.getTime())){
    throw fail(400,"Verified exception resolution required");
  }

  const row=await crm.store.get(COLLECTION,id);

  if(!row ||
     row.value.scope!==crm.scope ||
     row.value.status!=="open" ||
     row.version!==expectedVersion ||
     Date.parse(row.value.updatedAt)>now.getTime()){
    throw fail(409,"Exception changed; reload before resolving");
  }

  const at=now.toISOString();

  const auditId="cea_"+crypto
    .randomBytes(20).toString("hex");

  try{
    await crm.store.commit([
      {
        operation:"replace",
        collection:COLLECTION,
        id,
        expectedVersion:row.version,
        value:{
          ...row.value,
          status:"resolved",
          updatedAt:at,
          resolution:{
            actor,
            evidence:evidence.trim(),
            at
          }
        }
      },
      {
        operation:"create",
        collection:"audits",
        id:auditId,
        value:{
          id:auditId,
          scope:crm.scope,
          actor,
          type:"calendly-exception-resolved",
          entityId:id,
          at,
          details:{
            classification:row.value.classification,
            engagementId:row.value.engagementId,
            bookingId:row.value.bookingId
          }
        }
      }
    ]);
  }catch(error){
    if(error instanceof StoreConflict){
      throw fail(409,"Concurrent exception update");
    }

    throw error;
  }

  return {
    id,
    status:"resolved",
    deliveryEnabled:false
  };
}

async function listOpenExceptions(crm,{limit=1000}={}){
  authorize(crm);

  if(!Number.isInteger(limit) ||
     limit<1 || limit>1000){
    throw fail(400,"Invalid exception inventory limit");
  }

  const records=await crm.store.list(
    COLLECTION,limit+1
  );

  if(records.length>limit){
    throw fail(409,"Exception inventory requires pagination");
  }

  return records
    .filter(e=>
      e.scope===crm.scope &&
      e.status==="open"
    )
    .sort((a,b)=>
      String(b.lastDetectedAt)
        .localeCompare(String(a.lastDetectedAt))
    );
}

module.exports={
  exceptionId,
  observeException,
  resolveException,
  listOpenExceptions
};
