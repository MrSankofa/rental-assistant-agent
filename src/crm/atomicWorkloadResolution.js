"use strict";

const {
  unresolvedWork,
  routineWorkResolutionEligible
}=require("./flexibleWorkloadPolicy");

const fail=(status,message)=>
  Object.assign(Error(message),{status});

const SAFE_UNSENT=new Set([
  "not-sent",
  "cancelled",
  "disabled"
]);

const SAFE_TERMINAL=new Set([
  ...SAFE_UNSENT,
  "accepted",
  "delivered",
  "sent"
]);

function validTaskId(id){

  return typeof id==="string" &&
    /^[a-zA-Z0-9_-]{8,120}$/.test(id);
}

function hasUnresolvedWork(task){

  return unresolvedWork(task) ||
    (
      Object.hasOwn(task,"deliveryStatus") &&
      !SAFE_TERMINAL.has(task.deliveryStatus)
    );
}

function eligible(task,engagement,scope){

  return (
    (!task.scope || task.scope===scope) &&
    (
      !Object.hasOwn(task,"deliveryStatus") ||
      SAFE_UNSENT.has(task.deliveryStatus)
    ) &&
    routineWorkResolutionEligible(
      task,engagement
    )
  );
}

function projection(row){

  const task=row.value;

  return {
    id:task.id,
    version:row.version,
    status:task.status,
    summary:String(
      task.summary || "Outstanding work"
    ).slice(0,300),
    deliveryStatus:
      task.delivery?.status ||
      task.deliveryStatus ||
      null
  };
}

async function loadResolution(
  crm,engagement
){

  if(!crm?.store ||
     !["rental-staging","rental-live"]
       .includes(crm.scope)){

    throw fail(503,"CRM unavailable");
  }

  if(!engagement ||
     engagement.domain!=="rental" ||
     !/^e_[a-f0-9]{40}$/.test(
       engagement.id || ""
     ) ||
     engagement.archivedAt ||
     engagement.supersededBy ||
     (
       engagement.scope &&
       engagement.scope!==crm.scope
     )){

    throw fail(
      409,"Inquiry requires lifecycle review"
    );
  }

  const inventory=await crm.store.list(
    "tasks",1001
  );

  if(!Array.isArray(inventory) ||
     inventory.length>1000){

    throw fail(
      409,"Task inventory requires pagination"
    );
  }

  const resolvable=[];
  const protectedRows=[];
  const seen=new Set();

  for(const task of inventory){

    if(!task ||
       task.engagementId!==engagement.id ||
       !hasUnresolvedWork(task)){

      continue;
    }

    if(!validTaskId(task.id) ||
       seen.has(task.id)){

      throw fail(
        409,"Task identity requires reconciliation"
      );
    }

    seen.add(task.id);

    const row=await crm.store.get(
      "tasks",task.id
    );

    if(!row ||
       row.value?.id!==task.id ||
       row.value.engagementId!==engagement.id ||
       typeof row.version!=="string" ||
       !row.version){

      throw fail(
        409,"Task changed; refresh workload records"
      );
    }

    if(!hasUnresolvedWork(row.value)){
      continue;
    }

    if(eligible(
      row.value,engagement,crm.scope
    )){

      resolvable.push(row);

    }else{

      protectedRows.push(row);
    }
  }

  return {
    resolvable,
    protectedRows
  };
}

async function inspectRoutineResolution(
  crm,engagement
){

  const context=await loadResolution(
    crm,engagement
  );

  return {
    resolvableTasks:
      context.resolvable.map(projection),
    protectedTasks:
      context.protectedRows.map(projection)
  };
}

async function prepareRoutineResolution(
  crm,engagement,{
    actor,reason,disposition,tasks,
    now=new Date()
  }={}
){

  if(typeof actor!=="string" ||
     !/^staff:accounts\.google\.com:[0-9]{6,30}$/
       .test(actor)){

    throw fail(
      403,"Verified staff identity required"
    );
  }

  if(typeof reason!=="string" ||
     reason.trim().length<3 ||
     reason.length>300 ||
     ![
       "superseded-by-progression",
       "superseded-by-archive"
     ].includes(disposition) ||
     !(now instanceof Date) ||
     !Number.isFinite(now.getTime()) ||
     !Array.isArray(tasks) ||
     tasks.length>90 ||
     tasks.some(task=>
       !task ||
       typeof task!=="object" ||
       Array.isArray(task) ||
       Object.keys(task).some(
         key=>!["id","expectedVersion"].includes(key)
       ) ||
       !validTaskId(task.id) ||
       typeof task.expectedVersion!=="string" ||
       !task.expectedVersion
     )){

    throw fail(
      400,"Explicit versioned task resolution required"
    );
  }

  const selected=new Map(
    tasks.map(task=>[
      task.id,task.expectedVersion
    ])
  );

  if(selected.size!==tasks.length){

    throw fail(
      400,"Duplicate task selection"
    );
  }

  const context=await loadResolution(
    crm,engagement
  );

  if(context.protectedRows.length){

    throw fail(
      409,"Protected work or delivery requires review"
    );
  }

  if(context.resolvable.length!==selected.size){

    throw fail(
      409,"Review all outstanding routine work"
    );
  }

  const timestamp=now.toISOString();

  const writes=[];
  const resolvedTasks=new Map();

  for(const row of context.resolvable){

    if(selected.get(row.value.id)!==row.version){

      throw fail(
        409,"Task changed; refresh workload records"
      );
    }

    const value={
      ...row.value,
      status:"cancelled",
      resolutionDisposition:disposition,
      resolutionReason:reason.trim(),
      resolvedBy:actor,
      resolvedAt:timestamp,
      updatedAt:timestamp
    };

    writes.push({
      operation:"replace",
      collection:"tasks",
      id:value.id,
      expectedVersion:row.version,
      value
    });

    resolvedTasks.set(
      value.id,value
    );
  }

  return {
    writes,
    resolvedTasks,
    taskIds:[...resolvedTasks.keys()]
  };
}

module.exports={
  inspectRoutineResolution,
  prepareRoutineResolution,
  hasUnresolvedWork
};
