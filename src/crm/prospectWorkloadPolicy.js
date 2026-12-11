"use strict";

const fail=(message)=>
  Object.assign(Error(message),{status:400});

function clock(now){
  if(!(now instanceof Date) ||
     !Number.isFinite(now.getTime())){
    throw fail("Invalid workload clock");
  }

  return now.getTime();
}

function workloadState(prospect,now=new Date()){
  const timestamp=clock(now);

  if(prospect?.archivedAt){
    return "archived";
  }

  const due=Date.parse(prospect?.deferredUntil);

  return Number.isFinite(due) && due>timestamp
    ? "deferred"
    : "active";
}

function isDeferred(prospect,now=new Date()){
  return workloadState(prospect,now)==="deferred";
}

function validateDeferredUntil(value,now=new Date()){
  const timestamp=clock(now);

  if(typeof value!=="string"){
    throw fail("Explicit restoration time required");
  }

  const match=value.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/
  );

  if(!match){
    throw fail("Explicit timezone required");
  }

  const [,year,month,day,hour,minute,second]=match;

  const calendar=new Date(0);

  calendar.setUTCFullYear(
    Number(year),
    Number(month)-1,
    Number(day)
  );

  calendar.setUTCHours(
    Number(hour),
    Number(minute),
    Number(second),
    0
  );

  if(calendar.getUTCFullYear()!==Number(year) ||
     calendar.getUTCMonth()!==Number(month)-1 ||
     calendar.getUTCDate()!==Number(day) ||
     calendar.getUTCHours()!==Number(hour) ||
     calendar.getUTCMinutes()!==Number(minute) ||
     calendar.getUTCSeconds()!==Number(second)){
    throw fail("Invalid calendar date or time");
  }

  const parsed=Date.parse(value);

  if(!Number.isFinite(parsed) || parsed<=timestamp){
    throw fail("Restoration time must be in the future");
  }

  return new Date(parsed).toISOString();
}

function validateContactResolution(input,now=new Date()){
  clock(now);

  const allowed=new Set([
    "action",
    "disposition",
    "reason",
    "deferredUntil",
    "confirmed"
  ]);

  if(!input ||
     typeof input!=="object" ||
     Array.isArray(input) ||
     Object.keys(input).some(key=>!allowed.has(key)) ||
     !["complete","cancel"].includes(input.action) ||
     !["defer","archive"].includes(input.disposition) ||
     input.confirmed!==true ||
     typeof input.reason!=="string" ||
     input.reason.trim().length<3 ||
     input.reason.length>300){
    throw fail("Confirmed contact resolution and reason required");
  }

  if(input.action==="cancel" &&
     input.disposition!=="archive"){
    throw fail("Cancelled contact work requires archival");
  }

  if(input.disposition==="defer"){
    validateDeferredUntil(input.deferredUntil,now);
  }else if(Object.hasOwn(input,"deferredUntil")){
    throw fail("Archived prospect cannot have restoration time");
  }

  return {
    action:input.action,
    disposition:input.disposition,
    reason:input.reason.trim(),
    ...(input.disposition==="defer"
      ?{deferredUntil:input.deferredUntil}
      :{}),
    confirmed:true
  };
}

function isRoutineContactTask(task){
  return task?.source==="scheduler" &&
    task.policyVersion==="rental-followup-v1" &&
    task.messagePurpose==="routine-rental-followup";
}

function isContactDeferred(prospect,now=new Date()){
  return prospect?.stage==="CONTACT_CAPTURED" &&
    isDeferred(prospect,now);
}


function isDashboardDeferred(prospect,now=new Date()){
  return Boolean(
    prospect &&
    prospect.domain==="rental" &&
    !prospect.supersededBy &&
    [
      "CONTACT_CAPTURED",
      "TOUR_OFFERED",
      "TOUR_COMPLETED",
      "TOUR_CANCELLED",
      "NO_SHOW"
    ].includes(prospect.stage) &&
    isDeferred(prospect,now)
  );
}

function protectedDeferredTask(task){
  const safeDelivery=[
    "not-sent","cancelled","disabled",
    "accepted","delivered","sent"
  ];

  if(task.delivery &&
     !safeDelivery.includes(task.delivery.status)){
    return true;
  }

  if(["completed","cancelled"].includes(task.status)){
    return false;
  }

  return task.approved===true ||
    !isRoutineContactTask(task) ||
    !["pending-approval",
      "ready-for-automatic-delivery"].includes(task.status);
}

module.exports={
  isRoutineContactTask,
  isContactDeferred,
  protectedDeferredTask,
  isDashboardDeferred,
  workloadState,
  isDeferred,
  validateContactResolution,
  validateDeferredUntil
};
