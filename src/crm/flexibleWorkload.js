"use strict";

const crypto=require("crypto");

const {StoreConflict}=require("./storage");

const {
  authorize,
  loadEngagement,
  completeList
}=require("./prospectArchive");

const {
  validateDeferredUntil,
  isDeferred
}=require("./prospectWorkloadPolicy");

const {
  inspectFlexibleWorkload,
  routineWorkResolutionEligible,
  unresolvedWork
}=require("./flexibleWorkloadPolicy");

const {
  readDependencyRevision
}=require("./dependencyRevision");

const fail=(status,message)=>
  Object.assign(Error(message),{status});

async function loadContext(
  crm,id,actor,now
){

  authorize(crm,actor);

  const coordinationOptions=
    crm.store.dependencyCoordination
      ?{
        expectedDependencyRevision:
          await readDependencyRevision(crm.store)
      }
      :{};

  const row=await loadEngagement(crm,id);

  const engagement=row.value;

  if(engagement.archivedAt ||
     engagement.supersededBy){

    throw fail(
      409,"Inquiry requires lifecycle review"
    );
  }

  const contact=await crm.store.get(
    "contacts",engagement.contactId
  );

  if(!contact ||
     contact.value.archivedAt ||
     contact.value.id!==engagement.contactId ||
     (
       contact.value.scope &&
       contact.value.scope!==crm.scope
     )){

    throw fail(
      409,"Contact requires staff review"
    );
  }

  if(crm.scope==="rental-staging" &&
     (
       !/^Fictional\s+/i.test(contact.value.name || "") ||
       !/@example\.test$/i.test(contact.value.email || "") ||
       contact.value.phone
     )){

    throw fail(
      403,"Fictional staging prospect required"
    );
  }

  const [
    bookings,taskInventory,drafts,approvals
  ]=await Promise.all([
    completeList(crm,"bookings"),
    completeList(crm,"tasks"),
    completeList(crm,"lease-owner-drafts"),
    completeList(crm,"lease-owner-draft-approvals")
  ]);

  const tasks=[];

  for(const task of taskInventory){

    if(task.engagementId!==id ||
       !unresolvedWork(task)) continue;

    if(
      typeof task.id!=="string" ||
      !/^[a-zA-Z0-9_-]{8,120}$/.test(task.id)
    ){

      throw fail(
        409,"Task identity requires reconciliation"
      );
    }

    const current=await crm.store.get(
      "tasks",task.id
    );

    if(
      !current ||
      current.value.id!==task.id ||
      current.value.engagementId!==id ||
      (
        current.value.scope &&
        current.value.scope!==crm.scope
      )
    ){

      throw fail(
        409,"Task ownership requires reconciliation"
      );
    }

    if(unresolvedWork(current.value)){
      tasks.push(current);
    }
  }

  const policy=inspectFlexibleWorkload({
    engagement,
    bookings,
    tasks:tasks.map(task=>task.value),
    leaseDependency:
      drafts.some(d=>d.engagementId===id) ||
      approvals.some(d=>d.engagementId===id)
  },now);

  return {
    row,engagement,contact,tasks,policy,
    coordinationOptions
  };
}

async function inspectFlexibleDisposition(
  crm,id,{actor,now=new Date()}={}
){

  const context=await loadContext(
    crm,id,actor,now
  );

  return {
    engagementId:id,
    stage:context.engagement.stage,
    version:context.row.version,
    deferredUntil:
      context.engagement.deferredUntil || null,
    ...context.policy,
    tasks:context.tasks.map(
      ({value,version})=>({
        id:value.id,
        version,
        summary:String(
          value.summary || "Outstanding work"
        ).slice(0,300),
        status:value.status,
        deliveryStatus:
          value.delivery?.status || null,
        resolvable:routineWorkResolutionEligible(
          value,context.engagement
        )
      })
    )
  };
}

function validate(input,action,now){

  const allowed=new Set([
    "expectedVersion","reason","confirmed",
    ...(action==="defer"
      ?["deferredUntil","tasks"]
      :[])
  ]);

  if(
    !input ||
    typeof input!=="object" ||
    Array.isArray(input) ||
    Object.keys(input).some(
      key=>!allowed.has(key)
    ) ||
    input.confirmed!==true ||
    typeof input.expectedVersion!=="string" ||
    !input.expectedVersion ||
    typeof input.reason!=="string" ||
    input.reason.trim().length<3 ||
    input.reason.length>300 ||
    !(now instanceof Date) ||
    !Number.isFinite(now.getTime())
  ){

    throw fail(
      400,"Confirmed workload operation and reason required"
    );
  }
}

function auditWrite(
  crm,id,actor,type,details,timestamp
){

  const auditId=crypto.randomUUID()
    .replace(/-/g,"");

  return {
    operation:"create",
    collection:"audits",
    id:auditId,
    value:{
      id:auditId,
      scope:crm.scope,
      actor,
      type,
      entityId:id,
      at:timestamp,
      details
    }
  };
}

async function commit(
  crm,writes,options
){

  try{

    await crm.store.commit(
      writes,options
    );

  }catch(error){

    if(error instanceof StoreConflict){

      throw fail(
        409,"Concurrent update; refresh workload records"
      );
    }

    throw error;
  }
}

async function deferProspect(
  crm,id,input,
  {actor,now=new Date()}={}
){

  authorize(crm,actor);

  validate(input,"defer",now);

  const deferredUntil=
    validateDeferredUntil(
      input.deferredUntil,now
    );

  if(!Array.isArray(input.tasks) ||
     input.tasks.length>90 ||
     input.tasks.some(task=>
       !task ||
       typeof task!=="object" ||
       Array.isArray(task) ||
       Object.keys(task).some(key=>
         !["id","expectedVersion"].includes(key)
       ) ||
       typeof task.id!=="string" ||
       typeof task.expectedVersion!=="string" ||
       !task.expectedVersion
     )){

    throw fail(
      400,"Versioned task selection required"
    );
  }

  const selected=new Map(
    input.tasks.map(task=>[
      task.id,task.expectedVersion
    ])
  );

  if(selected.size!==input.tasks.length){

    throw fail(
      400,"Duplicate task selection"
    );
  }

  const context=await loadContext(
    crm,id,actor,now
  );

  const {
    row,engagement,contact,tasks,policy,
    coordinationOptions
  }=context;

  if(row.version!==input.expectedVersion){

    throw fail(
      409,"Prospect changed; refresh workload records"
    );
  }

  if(!policy.canDefer){

    throw fail(
      409,
      policy.restrictions.map(
        item=>item.message
      ).join("; ")
    );
  }

  if(tasks.length!==selected.size){

    throw fail(
      409,"Review all outstanding work before deferral"
    );
  }

  const timestamp=now.toISOString();

  const reason=input.reason.trim();

  const writes=[];

  for(const task of tasks){

    if(
      !routineWorkResolutionEligible(
        task.value,engagement
      ) ||
      selected.get(task.value.id)!==task.version
    ){

      throw fail(
        409,"Task changed; refresh workload records"
      );
    }

    writes.push({
      operation:"replace",
      collection:"tasks",
      id:task.value.id,
      expectedVersion:task.version,
      value:{
        ...task.value,
        status:"cancelled",
        resolutionDisposition:
          "superseded-by-deferral",
        resolutionReason:reason,
        resolvedBy:actor,
        resolvedAt:timestamp,
        updatedAt:timestamp
      }
    });
  }

  const outcome={
    action:"defer",
    actor,
    at:timestamp,
    reason,
    stage:engagement.stage,
    deferredUntil,
    previousDeferredUntil:
      engagement.deferredUntil || null,
    taskIds:[...selected.keys()]
  };

  writes.push(
    {
      operation:"replace",
      collection:"engagements",
      id,
      expectedVersion:row.version,
      value:{
        ...engagement,
        deferredUntil,
        nextAction:"Review deferred inquiry",
        nextActionOwner:"staff",
        nextActionAt:deferredUntil,
        updatedAt:timestamp,
        workloadHistory:[
          ...(engagement.workloadHistory || []),
          outcome
        ]
      }
    },
    auditWrite(
      crm,id,actor,
      "prospect-deferred",
      outcome,timestamp
    )
  );

  await commit(
    crm,writes,coordinationOptions
  );

  return {
    engagementId:id,
    stage:engagement.stage,
    deferredUntil,
    disposition:"deferred",
    resolvedTasks:tasks.length,
    deliveryEnabled:false
  };
}

async function returnFlexibleProspect(
  crm,id,input,
  {actor,now=new Date()}={}
){

  authorize(crm,actor);

  validate(input,"return",now);

  // Returning to active workload does not cancel
  // appointments, tasks or delivery dependencies.
  const row=await loadEngagement(crm,id);

  const engagement=row.value;

  if(
    row.version!==input.expectedVersion ||
    engagement.archivedAt ||
    engagement.supersededBy ||
    !isDeferred(engagement,now)
  ){

    throw fail(
      409,"Prospect is no longer eligible for early return"
    );
  }

  const contact=await crm.store.get(
    "contacts",engagement.contactId
  );

  if(!contact ||
     contact.value.archivedAt ||
     contact.value.id!==engagement.contactId ||
     (
       contact.value.scope &&
       contact.value.scope!==crm.scope
     )){

    throw fail(
      409,"Contact requires staff review"
    );
  }

  if(crm.scope==="rental-staging" &&
     (
       !/^Fictional\s+/i.test(contact.value.name || "") ||
       !/@example\.test$/i.test(contact.value.email || "") ||
       contact.value.phone
     )){

    throw fail(
      403,"Fictional staging prospect required"
    );
  }

  const timestamp=now.toISOString();

  const outcome={
    action:"return-now",
    at:timestamp,
    actor,
    reason:input.reason.trim(),
    stage:engagement.stage,
    previousDeferredUntil:
      engagement.deferredUntil
  };

  await commit(crm,[
    {
      operation:"replace",
      collection:"engagements",
      id,
      expectedVersion:row.version,
      value:{
        ...engagement,
        deferredUntil:null,
        nextAction:"Review returned inquiry",
        nextActionOwner:"staff",
        nextActionAt:timestamp,
        updatedAt:timestamp,
        workloadHistory:[
          ...(engagement.workloadHistory || []),
          outcome
        ]
      }
    },
    auditWrite(
      crm,id,actor,
      "deferred-prospect-returned",
      outcome,timestamp
    )
  ]);

  return {
    engagementId:id,
    stage:engagement.stage,
    disposition:"active",
    deferredUntil:null,
    deliveryEnabled:false
  };
}

module.exports={
  inspectFlexibleDisposition,
  deferProspect,
  returnFlexibleProspect
};
