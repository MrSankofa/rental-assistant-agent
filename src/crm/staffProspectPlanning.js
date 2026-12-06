"use strict";

const { StoreConflict } = require("./storage");

const fail = (status,message) =>
  Object.assign(new Error(message),{status});

function requireActor(actor) {
  if(typeof actor!=="string" ||
     !/^staff:accounts\.google\.com:[0-9]{6,30}$/
       .test(actor)){
    throw fail(403,"Verified staff identity required");
  }
}

function validateDate(value) {
  if(value===null)return null;

  if(typeof value!=="string" ||
     !/^\d{4}-\d{2}-\d{2}$/.test(value)){
    throw fail(400,"Invalid preferred move-in date");
  }

  const parsed=new Date(value+"T00:00:00Z");

  if(!Number.isFinite(parsed.getTime()) ||
     parsed.toISOString().slice(0,10)!==value ||
     value<"1900-01-01" ||
     value>"2200-12-31"){
    throw fail(400,"Invalid preferred move-in date");
  }

  return value;
}

function validateDeadline(value) {
  if(value===null)return null;

  if(typeof value!=="string" ||
     !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
       .test(value)){
    throw fail(400,"Invalid milestone deadline");
  }

  const parsed=new Date(value);

  if(!Number.isFinite(parsed.getTime()) ||
     parsed.toISOString()!==value ||
     value<"1900-01-01T00:00:00.000Z" ||
     value>"2200-12-31T23:59:59.999Z"){
    throw fail(400,"Invalid milestone deadline");
  }

  return value;
}

async function loadEngagement(crm,id,actor) {
  requireActor(actor);

  if(typeof id!=="string" ||
     !/^e_[a-f0-9]{40}$/.test(id)){
    throw fail(400,"Invalid engagement");
  }

  const row=await crm.store.get("engagements",id);

  if(!row ||
     row.value.id!==id ||
     row.value.domain!=="rental" ||
     row.value.archivedAt ||
     (row.value.scope &&
      row.value.scope!==crm.scope)){
    throw fail(404,"Inquiry unavailable");
  }

  return row;
}

function projectPlanning(row) {
  const e=row.value;

  return {
    engagementId:e.id,
    staffNotes:e.staffNotes||"",
    preferredMoveInDate:e.preferredMoveInDate||null,
    staffMilestoneDueAt:e.staffMilestoneDueAt||null,
    stage:e.stage,
    version:row.version
  };
}

async function inspectPlanning(crm,id,{actor}) {
  return projectPlanning(
    await loadEngagement(crm,id,actor)
  );
}

async function savePlanning(
  crm,id,body,{actor,now=new Date()}
) {
  requireActor(actor);

  const allowed=new Set([
    "preferredMoveInDate",
    "staffMilestoneDueAt",
    "staffNotes",
    "expectedVersion",
    "confirmed"
  ]);

  if(!body ||
     typeof body!=="object" ||
     Array.isArray(body) ||
     Object.keys(body).some(
       key=>!allowed.has(key)
     ) ||
     body.confirmed!==true ||
     typeof body.expectedVersion!=="string" ||
     !Object.hasOwn(body,"preferredMoveInDate") ||
     !Object.hasOwn(body,"staffMilestoneDueAt")){
    throw fail(400,"Confirmed planning fields required");
  }

  const preferredMoveInDate=validateDate(
    body.preferredMoveInDate
  );

  const staffMilestoneDueAt=validateDeadline(
    body.staffMilestoneDueAt
  );

  if(Object.hasOwn(body,"staffNotes") &&
     (
       typeof body.staffNotes!=="string" ||
       body.staffNotes.trim().length>2000
     )){
    throw fail(400,"Invalid staff notes");
  }

  const row=await loadEngagement(crm,id,actor);

  if(row.version!==body.expectedVersion){
    throw fail(409,"Inquiry changed. Reload planning details.");
  }

  const updated={
    ...row.value,
    preferredMoveInDate,
    staffMilestoneDueAt,
    ...(Object.hasOwn(body,"staffNotes")
      ? {staffNotes:body.staffNotes.trim()}
      : {}),
    staffPlanningUpdatedAt:now.toISOString(),
    staffPlanningUpdatedBy:actor
  };

  try {
    await crm.store.replace(
      "engagements",id,updated,row.version
    );
  } catch(error) {
    if(error instanceof StoreConflict){
      throw fail(409,"Inquiry changed. Reload planning details.");
    }

    throw error;
  }

  return inspectPlanning(crm,id,{actor});
}

module.exports={
  inspectPlanning,
  savePlanning,
  validateDate,
  validateDeadline
};
