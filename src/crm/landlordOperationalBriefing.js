"use strict";

const {
  workspaceEnabled
}=require("./appointmentWorkspace");

const TIME_ZONE="America/Detroit";

const ASSOCIATION_WARNING_MS=
  75*60*1000;

const ASSOCIATION_URGENT_MS=
  120*60*1000;


const TERMINAL_STAGES=new Set([
  "DENIED",
  "WITHDRAWN",
  "MOVE_IN_COMPLETED"
]);

const LANDLORD_STAGES=Object.freeze({
  INQUIRY_NEW:"Review new rental inquiry",
  CONTACT_CAPTURED:"Review new rental inquiry",
  APPLICATION_RECEIVED:"Review received application",
  UNDER_LANDLORD_REVIEW:"Review rental application",
  MORE_INFO_REQUESTED:"Review outstanding application information",
  APPROVED:"Review next onboarding step",
  LEASE_SIGNING_SCHEDULED:"Review lease-signing readiness",
  LEASE_SIGNED:"Review remaining move-in requirements",
  MOVE_IN_FUNDS_VERIFIED:"Review possession readiness",
  MOVE_IN_CHECKLIST_PENDING:"Review move-in checklist"
});

const TASK_STATES=new Set([
  "pending-approval",
  "awaiting-application-link"
]);

function operationalBriefingEnabled(crm,env){
  return Boolean(
    workspaceEnabled(crm,env) &&
    env.PHASE28_OPERATIONAL_BRIEFING_ENABLED==="true" &&
    (
      crm.scope!=="rental-live" ||
      env.PHASE28_OPERATIONAL_BRIEFING_LIVE_ENABLED==="true"
    )
  );
}

function localDay(value){
  const date=value instanceof Date
    ?value
    :new Date(value);

  if(!Number.isFinite(date.getTime())){
    return null;
  }

  const parts=new Intl.DateTimeFormat(
    "en-US",{
      timeZone:TIME_ZONE,
      year:"numeric",
      month:"2-digit",
      day:"2-digit"
    }
  ).formatToParts(date);

  const get=type=>
    parts.find(p=>p.type===type)?.value;

  return [
    get("year"),get("month"),get("day")
  ].join("-");
}

function safeText(value,fallback,max=160){
  return typeof value==="string"
    ?value
      .replace(/[\u0000-\u001f\u007f]/g," ")
      .trim().slice(0,max) || fallback
    :fallback;
}

function validEngagement(id){
  return /^e_[a-f0-9]{40}$/.test(id || "");
}

function propertyId(value){
  return ["virginia","ziegler"].includes(value)
    ?value
    :null;
}

function duePriority(value,now){
  const due=Date.parse(value);

  if(!Number.isFinite(due)){
    return "normal";
  }

  if(due<now.getTime()){
    return "overdue";
  }

  if(localDay(value)===localDay(now)){
    return "today";
  }

  return "normal";
}

function buildOperationalBriefing(
  dashboard,{now=new Date()}={}
){
  if(!dashboard ||
     !Array.isArray(dashboard.pipeline) ||
     !Array.isArray(dashboard.tasks) ||
     !(now instanceof Date) ||
     !Number.isFinite(now.getTime())){
    throw Error("Operational briefing unavailable");
  }

  const today=localDay(now);

  const prospects=new Map();

  for(const prospect of dashboard.pipeline){

    if(!validEngagement(prospect.id) ||
       !propertyId(prospect.property) ||
       TERMINAL_STAGES.has(prospect.stage)){
      continue;
    }

    if(prospects.has(prospect.id)){
      throw Error("Duplicate prospect in operational briefing");
    }

    prospects.set(prospect.id,prospect);
  }

  const workspace=dashboard.appointmentWorkspace;

  const coverage=[
    "complete","stale","unavailable"
  ].includes(workspace?.coverage)
    ?workspace.coverage
    :"unavailable";

  const appointments=Array.isArray(
    workspace?.appointments
  )?workspace.appointments:[];

  const actions=[];

  const processing=[];

  const alerts=[];

  if(coverage!=="complete"){
    alerts.push({
      id:"provider-coverage",
      severity:"warning",
      title:"Calendly information requires verification",
      description:coverage==="stale"
        ?"Provider inventory is stale."
        :"Provider inventory is unavailable.",
      bookingId:null,
      propertyId:null
    });
  }

  const seen=new Set();

  function add(item){
    if(seen.has(item.id)){
      return;
    }

    seen.add(item.id);
    actions.push(item);
  }

  function prospectDetails(id){
    const prospect=prospects.get(id);

    return {
      engagementId:prospect?.id || null,
      propertyId:propertyId(prospect?.property),
      prospectName:prospect
        ?safeText(
          prospect.contact?.name,
          "Rental prospect",120
        )
        :null
    };
  }

  // First collect actual outstanding staff tasks.
  for(const task of dashboard.tasks){

    if(!TASK_STATES.has(task.status) ||
       !prospects.has(task.engagementId) ||
       typeof task.id!=="string" ||
       !task.id){
      continue;
    }

    add({
      id:"task:"+task.id,
      kind:"staff-task",
      ...prospectDetails(task.engagementId),
      title:safeText(
        task.summary,"Review outstanding staff task"
      ),
      priority:duePriority(task.dueAt,now),
      dueAt:Number.isFinite(Date.parse(task.dueAt))
        ?task.dueAt:null,
      bookingId:null,
      source:"crm-task"
    });
  }

  const prospectWithTask=new Set(
    actions.map(a=>a.engagementId)
  );

  // Stage-derived guidance is not an invented task.
  // Avoid duplicating a known outstanding task.
  for(const prospect of prospects.values()){

    if(!Object.hasOwn(
      LANDLORD_STAGES,prospect.stage
    ) ||
       prospectWithTask.has(prospect.id)){
      continue;
    }

    add({
      id:"stage:"+prospect.id,
      kind:"prospect-review",
      ...prospectDetails(prospect.id),
      title:LANDLORD_STAGES[prospect.stage],
      priority:duePriority(
        prospect.staffMilestoneDueAt,now
      ),
      dueAt:Number.isFinite(
        Date.parse(prospect.staffMilestoneDueAt)
      )
        ?prospect.staffMilestoneDueAt
        :null,
      bookingId:null,
      source:"crm-stage"
    });
  }

  let todayAppointments=0;
  let manualToday=0;

  for(const a of appointments){

    if(!/^(b_[a-f0-9]{40}|mb_[a-f0-9]{32})$/
      .test(a.bookingId || "") ||
       !propertyId(a.propertyId)){
      continue;
    }

    const futureOrCurrent=[
      "upcoming","in-progress"
    ].includes(a.status);

    const verifiedSource=
      a.source==="manual" ||
      (
        a.source==="calendly-provider" &&
        a.providerFresh===true &&
        coverage==="complete"
      );

    if(futureOrCurrent &&
       verifiedSource &&
       localDay(a.startsAt)===today){

      todayAppointments++;

      if(a.source==="manual"){
        manualToday++;
      }
    }

    const details={
      engagementId:prospects.has(a.engagementId)
        ?a.engagementId
        :null,
      propertyId:a.propertyId,
      prospectName:safeText(
        a.prospectName || a.displayName,
        "Appointment",120
      ),
      bookingId:a.bookingId
    };

    if(a.associationCommandStatus==="pending"){

      const requested=Date.parse(
        a.associationRequestedAt
      );

      const age=Number.isFinite(requested) &&
        requested<=now.getTime()
        ?now.getTime()-requested
        :null;

      if(age===null ||
         age>=ASSOCIATION_WARNING_MS){

        const urgent=
          age!==null &&
          age>=ASSOCIATION_URGENT_MS;

        alerts.push({
          id:"association-delay:"+a.bookingId,
          severity:urgent?"urgent":"warning",
          title:urgent
            ?"Association processing requires attention"
            :"Association verification is delayed",
          description:age===null
            ?"Request time could not be verified."
            :"The approved request has not completed. Check the current appointment and worker status.",
          bookingId:a.bookingId,
          propertyId:a.propertyId
        });
      }

      processing.push({
        id:"association:"+a.bookingId,
        kind:"association-verification",
        ...details,
        title:"Appointment association awaiting verification",
        requestedAt:a.associationRequestedAt || null,
        waitingMinutes:age===null
          ?null
          :Math.floor(age/60000)
      });
    }

    const reasons=Array.isArray(a.reviewReasons)
      ?a.reviewReasons.filter(
        reason=>reason!=="association-pending"
      )
      :[];

    if(!reasons.length){
      continue;
    }

    let title="Review appointment";
    let kind="appointment-review";
    let priority="normal";

    if(!verifiedSource){
      title="Verify appointment information";
    }else if(reasons.includes("record-tour-outcome")){
      title="Record actual tour outcome";
      kind="tour-outcome";
      priority="today";
    }else if(reasons.includes(
      "review-association-command"
    )){
      title="Review unsuccessful association request";
    }else if(reasons.includes(
      "confirm-appointment-purpose"
    )){
      title="Confirm appointment purpose";
    }else if(reasons.includes(
      "associate-prospect"
    )){
      title="Review appointment prospect association";
    }

    if(priority==="normal" &&
       futureOrCurrent &&
       localDay(a.startsAt)===today){
      priority="today";
    }

    add({
      id:"appointment:"+a.bookingId,
      kind,
      ...details,
      title,
      priority,
      dueAt:a.startsAt || null,
      source:"appointment-workspace"
    });
  }

  const rank={
    overdue:0,
    today:1,
    normal:2
  };

  actions.sort((a,b)=>
    rank[a.priority]-rank[b.priority] ||
    String(a.dueAt || "9999")
      .localeCompare(String(b.dueAt || "9999")) ||
    a.id.localeCompare(b.id)
  );

  processing.sort((a,b)=>
    String(a.requestedAt || "")
      .localeCompare(String(b.requestedAt || "")) ||
    a.id.localeCompare(b.id)
  );

  alerts.sort((a,b)=>
    Number(b.severity==="urgent")-
      Number(a.severity==="urgent") ||
    a.id.localeCompare(b.id)
  );

  return {
    asOf:now.toISOString(),
    localDate:today,
    timeZone:TIME_ZONE,
    appointmentCoverage:coverage,
    appointmentObservedAt:workspace?.observedAt || null,
    counts:{
      activeProspects:prospects.size,
      appointmentsToday:coverage==="complete"
        ?todayAppointments
        :null,
      manualAppointmentsToday:manualToday,
      actionItems:actions.length,
      overdue:actions.filter(a=>
        a.priority==="overdue"
      ).length,
      today:actions.filter(a=>
        a.priority==="today"
      ).length,
      processing:processing.length,
      alerts:alerts.length
    },
    actions,
    processing,
    alerts,
    automatedDelivery:false
  };
}

module.exports={
  operationalBriefingEnabled,
  buildOperationalBriefing,
  localDay,
  duePriority
};
