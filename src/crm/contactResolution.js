"use strict";

const crypto=require("crypto");
const {StoreConflict}=require("./storage");

const {
  authorize,
  loadEngagement,
  completeList,
  archiveBlockers
}=require("./prospectArchive");

const {
  validateContactResolution,
  validateDeferredUntil
}=require("./prospectWorkloadPolicy");

const fail=(status,message)=>
  Object.assign(Error(message),{status});

const CLOSED=new Set(["completed","cancelled"]);

const OPEN_CONTACT_STATES=new Set([
  "pending-approval",
  "ready-for-automatic-delivery"
]);

const SAFE_UNSENT=new Set([
  "not-sent","cancelled","disabled"
]);

const SAFE_CLOSED_DELIVERY=new Set([
  ...SAFE_UNSENT,"accepted","delivered","sent"
]);

function outstanding(task){
  return !CLOSED.has(task.status) ||
    Boolean(task.delivery &&
      !SAFE_CLOSED_DELIVERY.has(task.delivery.status));
}

function taskResolutionEligible(task){
  return task.owner==="staff" &&
    task.engagementStage==="CONTACT_CAPTURED" &&
    task.source==="scheduler" &&
    task.policyVersion==="rental-followup-v1" &&
    task.messagePurpose==="routine-rental-followup" &&
    OPEN_CONTACT_STATES.has(task.status) &&
    (!task.delivery ||
      SAFE_UNSENT.has(task.delivery.status));
}

async function loadContactWork(crm,engagementId,actor){
  authorize(crm,actor);

  const row=await loadEngagement(crm,engagementId);
  const e=row.value;

  if(e.archivedAt ||
     e.stage!=="CONTACT_CAPTURED"){
    throw fail(
      409,"Contact resolution requires an active contact-captured inquiry"
    );
  }

  const tasks=[];

  for(const task of await completeList(crm,"tasks")){
    if(task.engagementId!==engagementId ||
       !outstanding(task)) continue;

    if(typeof task.id!=="string" ||
       !/^[a-zA-Z0-9_-]{8,120}$/.test(task.id)){
      throw fail(409,"Task identity requires reconciliation");
    }

    const current=await crm.store.get("tasks",task.id);

    if(!current ||
       current.value.id!==task.id ||
       current.value.engagementId!==engagementId ||
       (current.value.scope &&
        current.value.scope!==crm.scope)){
      throw fail(409,"Task ownership requires reconciliation");
    }

    if(outstanding(current.value)){
      tasks.push(current);
    }
  }

  return {row,e,tasks};
}

async function inspectContactResolution(
  crm,engagementId,{actor}={}
){
  const {row,e,tasks}=await loadContactWork(
    crm,engagementId,actor
  );

  return {
    engagementId,
    stage:e.stage,
    version:row.version,
    deferredUntil:e.deferredUntil || null,
    tasks:tasks.map(({value:t,version})=>({
      id:t.id,
      version,
      summary:String(t.summary || "Outstanding work").slice(0,300),
      status:t.status,
      deliveryStatus:t.delivery?.status || null,
      resolvable:taskResolutionEligible(t)
    }))
  };
}

async function resolveContactWork(
  crm,engagementId,input,
  {actor,now=new Date()}={}
){
  authorize(crm,actor);

  if(!input || typeof input!=="object" ||
     Array.isArray(input)){
    throw fail(400,"Contact resolution required");
  }

  const {expectedVersion,tasks:selected,...policy}=input;

  const resolution=validateContactResolution(policy,now);

  if(typeof expectedVersion!=="string" ||
     !expectedVersion ||
     !Array.isArray(selected) ||
     selected.length>90 ||
     selected.some(t=>
       !t || typeof t!=="object" ||
       Array.isArray(t) ||
       Object.keys(t).some(k=>
         !["id","expectedVersion"].includes(k)) ||
       typeof t.id!=="string" ||
       typeof t.expectedVersion!=="string"
     )){
    throw fail(400,"Versioned task selection required");
  }

  const requested=new Map(
    selected.map(t=>[t.id,t.expectedVersion])
  );

  if(requested.size!==selected.length){
    throw fail(400,"Duplicate task selection");
  }

  const {row,e,tasks}=await loadContactWork(
    crm,engagementId,actor
  );

  if(row.version!==expectedVersion){
    throw fail(409,"Prospect changed; refresh and retry");
  }

  if(tasks.length!==requested.size){
    throw fail(409,"Review all outstanding work before disposition");
  }

  const timestamp=now.toISOString();
  const resolvedTasks=new Map();
  const writes=[];

  for(const task of tasks){
    const t=task.value;

    if(!taskResolutionEligible(t)){
      throw fail(409,"Protected task or delivery requires resolution");
    }

    if(requested.get(t.id)!==task.version){
      throw fail(409,"Task selection changed; refresh and retry");
    }

    const updated={
      ...t,
      status:resolution.action==="complete"
        ?"completed":"cancelled",
      resolutionReason:resolution.reason,
      resolvedAt:timestamp,
      resolvedBy:actor,
      updatedAt:timestamp
    };

    resolvedTasks.set(t.id,updated);

    writes.push({
      operation:"replace",
      collection:"tasks",
      id:t.id,
      expectedVersion:task.version,
      value:updated
    });
  }

  const blockers=await archiveBlockers(
    crm,e,{resolvedTasks}
  );

  if(blockers.length){
    throw fail(409,blockers.join("; "));
  }

  const archiving=resolution.disposition==="archive";

  const deferredUntil=archiving
    ?null
    :validateDeferredUntil(resolution.deferredUntil,now);

  const auditId=crypto.randomBytes(16).toString("hex");

  const outcome={
    at:timestamp,
    actor,
    action:resolution.action,
    disposition:resolution.disposition,
    reason:resolution.reason,
    deferredUntil,
    taskIds:[...resolvedTasks.keys()]
  };

  const updated={
    ...e,
    deferredUntil,
    contactWorkHistory:[
      ...(e.contactWorkHistory || []),
      outcome
    ],
    nextAction:archiving?"":"Review deferred inquiry",
    nextActionOwner:archiving?"":"staff",
    nextActionAt:deferredUntil,
    updatedAt:timestamp,
    ...(archiving?{
      archivedAt:timestamp,
      archivedBy:actor,
      archiveReason:resolution.reason,
      sessionEpoch:crypto.randomBytes(16).toString("hex"),
      archiveHistory:[
        ...(e.archiveHistory || []),
        {
          action:"archive",
          at:timestamp,
          actor,
          reason:resolution.reason,
          stage:e.stage
        }
      ]
    }:{})
  };

  writes.push(
    {
      operation:"replace",
      collection:"engagements",
      id:engagementId,
      expectedVersion:row.version,
      value:updated
    },
    {
      operation:"create",
      collection:"audits",
      id:auditId,
      value:{
        id:auditId,
        scope:crm.scope,
        actor,
        type:"contact-work-resolved",
        entityId:engagementId,
        at:timestamp,
        details:outcome
      }
    }
  );

  try{
    await crm.store.commit(writes);
  }catch(error){
    if(error instanceof StoreConflict){
      throw fail(409,"Concurrent modification; refresh and retry");
    }

    throw error;
  }

  return {
    engagementId,
    stage:e.stage,
    disposition:resolution.disposition,
    deferredUntil,
    archived:archiving,
    resolvedTasks:resolvedTasks.size,
    deliveryEnabled:false
  };
}

async function returnDeferredProspect(
  crm,engagementId,input,
  {actor,now=new Date()}={}
){
  authorize(crm,actor);

  if(!input ||
     typeof input!=="object" ||
     Array.isArray(input) ||
     Object.keys(input).some(k=>
       !["expectedVersion","confirmed","reason"].includes(k)
     ) ||
     input.confirmed!==true ||
     typeof input.expectedVersion!=="string" ||
     typeof input.reason!=="string" ||
     input.reason.trim().length<3 ||
     input.reason.length>300 ||
     !(now instanceof Date) ||
     !Number.isFinite(now.getTime())){
    throw fail(400,"Confirmed return and reason required");
  }

  const row=await loadEngagement(crm,engagementId);
  const e=row.value;

  if(row.version!==input.expectedVersion){
    throw fail(409,"Prospect changed; refresh and retry");
  }

  if(e.archivedAt ||
     e.stage!=="CONTACT_CAPTURED" ||
     !Number.isFinite(Date.parse(e.deferredUntil)) ||
     Date.parse(e.deferredUntil)<=now.getTime()){
    throw fail(409,"Prospect is not currently deferred");
  }

  const timestamp=now.toISOString();
  const auditId=crypto.randomBytes(16).toString("hex");

  const outcome={
    action:"return-now",
    at:timestamp,
    actor,
    reason:input.reason.trim(),
    previousDeferredUntil:e.deferredUntil
  };

  try{
    await crm.store.commit([
      {
        operation:"replace",
        collection:"engagements",
        id:engagementId,
        expectedVersion:row.version,
        value:{
          ...e,
          deferredUntil:null,
          nextAction:"Review returned inquiry",
          nextActionOwner:"staff",
          nextActionAt:timestamp,
          updatedAt:timestamp,
          contactWorkHistory:[
            ...(e.contactWorkHistory || []),
            outcome
          ]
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
          type:"deferred-prospect-returned",
          entityId:engagementId,
          at:timestamp,
          details:outcome
        }
      }
    ]);
  }catch(error){
    if(error instanceof StoreConflict){
      throw fail(409,"Concurrent modification; refresh and retry");
    }

    throw error;
  }

  return {
    engagementId,
    stage:e.stage,
    deferredUntil:null,
    disposition:"active",
    deliveryEnabled:false
  };
}

module.exports={
  returnDeferredProspect,
  inspectContactResolution,
  resolveContactWork
};
