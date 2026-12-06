"use strict";

const {inspectPlanning}=
  require("./staffProspectPlanning");

function validTime(value){
  return typeof value==="string" &&
    Number.isFinite(Date.parse(value));
}

async function inspectProspectHistory(
  crm,id,{actor}
){
  // Reuse active engagement and staff actor validation.
  await inspectPlanning(crm,id,{actor});

  const row=await crm.store.get("engagements",id);

  if(!row || row.value.archivedAt ||
     row.value.domain!=="rental" ||
     (row.value.scope &&
      row.value.scope!==crm.scope)){
    throw Object.assign(
      Error("Inquiry unavailable"),{status:404}
    );
  }

  const engagement=row.value;

  const LIMIT=200;

  const [tasks,bookings,audits,interactions]=
    await Promise.all([
      crm.store.list("tasks",LIMIT),
      crm.store.list("bookings",LIMIT),
      crm.store.list("audits",LIMIT),
      crm.store.list("interactions",LIMIT)
    ]);

  const belongs=record=>
    record.engagementId===id &&
    (!record.scope || record.scope===crm.scope);

  const activity=[];

  function event(type,label,at){
    if(validTime(at)){
      activity.push({type,label,at});
    }
  }

  event(
    "inquiry",
    "Inquiry created",
    engagement.createdAt
  );

  event(
    "application",
    "Application invitation recorded",
    engagement.application?.invitedAt
  );

  event(
    "application",
    "Application received",
    engagement.application?.receivedAt
  );

  event(
    "application",
    "Landlord review recorded",
    engagement.application?.underReviewAt
  );

  event(
    "planning",
    "Staff planning details updated",
    engagement.staffPlanningUpdatedAt
  );

  event(
    "record",
    "Record last updated",
    engagement.updatedAt
  );

  const appointments=bookings
    .filter(belongs)
    .map(b=>({
      id:b.id,
      provider:b.provider||"",
      status:b.status||"",
      startsAt:b.startsAt||null,
      endsAt:b.endsAt||null
    }));

  // Appointment time is not necessarily the time at
  // which the appointment was created or modified.
  // Do not fabricate audit events from scheduled times.

  const communications=tasks
    .filter(belongs)
    .map(t=>({
      id:t.id,
      type:t.type||"",
      summary:t.summary||"",
      status:t.status||"",
      dueAt:t.dueAt||null,
      deliveryStatus:t.delivery?.status||"not-sent"
    }));

  // Expose only approved audit labels and timestamps.
  // Never return raw audit details, actors, access tokens,
  // conversation bodies or unrelated contact history.
  const auditLabels=Object.freeze({
    "intake":"Rental inquiry recorded",
    "intake-updated":"Rental inquiry updated",
    "stage-transition":"Rental stage changed",
    "task-created":"Follow-up task created",
    "task-approved":"Follow-up task approved",
    "task-cancelled":"Follow-up task cancelled"
  });

  for(const audit of audits){
    if(audit.entityId!==id ||
       (audit.scope && audit.scope!==crm.scope) ||
       !Object.hasOwn(auditLabels,audit.type)){
      continue;
    }

    event(
      "audit",
      auditLabels[audit.type],
      audit.at
    );
  }

  for(const interaction of interactions.filter(belongs)){
    event(
      "interaction",
      "Prospect interaction recorded",
      interaction.at || interaction.createdAt
    );
  }

  // Deduplicate identical projected events.
  const unique=new Map();

  for(const item of activity){
    unique.set(
      JSON.stringify([item.type,item.label,item.at]),
      item
    );
  }

  activity.splice(0,activity.length,...unique.values());

  activity.sort(
    (a,b)=>Date.parse(b.at)-Date.parse(a.at)
  );

  communications.sort(
    (a,b)=>String(b.dueAt||"")
      .localeCompare(String(a.dueAt||""))
  );

  return {
    engagementId:id,

    coverage:
      tasks.length>=LIMIT ||
      bookings.length>=LIMIT ||
      audits.length>=LIMIT ||
      interactions.length>=LIMIT
        ?"partial"
        :"bounded",

    activity,
    appointments,
    communications
  };
}

module.exports={inspectProspectHistory};
