"use strict";

const crypto=require("crypto");

const {StoreConflict}=require("./storage");

const {
  readDependencyRevision
}=require("./dependencyRevision");

const {
  progressionRestrictions
}=require("./flexibleWorkloadPolicy");

const {
  inspectRoutineResolution,
  prepareRoutineResolution,
  hasUnresolvedWork
}=require("./atomicWorkloadResolution");

const {
  validateApplicationStep,
  recordApplication
}=require("./applicationTracking");

const fail=(status,message)=>
  Object.assign(Error(message),{status});

const EARLY_STAGES=new Set([
  "CONTACT_CAPTURED",
  "TOUR_OFFERED",
  "TOUR_CANCELLED",
  "NO_SHOW",
  "TOUR_COMPLETED"
]);

const WITHDRAWABLE_STAGES=new Set([
  ...EARLY_STAGES,
  "TOUR_SCHEDULED",
  "APPLICATION_INVITED",
  "APPLICATION_RECEIVED",
  "UNDER_LANDLORD_REVIEW",
  "MORE_INFO_REQUESTED"
]);

const CLOSED_BOOKINGS=new Set([
  "completed","cancelled","no-show"
]);

function authorize(crm,actor){
  if(!crm?.store ||
     typeof crm.store.commit!=="function" ||
     !["rental-staging","rental-live"].includes(crm.scope)){
    throw fail(503,"CRM unavailable");
  }

  if(typeof actor!=="string" ||
     !/^staff:accounts\.google\.com:[0-9]{6,30}$/
       .test(actor)){
    throw fail(403,"Verified staff identity required");
  }
}

async function completeList(crm,collection){
  const records=await crm.store.list(collection,1001);

  if(records.length>1000){
    throw fail(409,"Dependency inventory requires pagination");
  }

  return records;
}

async function loadContext(crm,id,actor){
  authorize(crm,actor);

  if(!/^e_[a-f0-9]{40}$/.test(id || "")){
    throw fail(400,"Invalid engagement");
  }

  const row=await crm.store.get("engagements",id);

  if(!row ||
     row.value.id!==id ||
     row.value.domain!=="rental" ||
     row.value.archivedAt ||
     row.value.supersededBy ||
     !["virginia","ziegler"].includes(row.value.targetId) ||
     (row.value.scope && row.value.scope!==crm.scope)){
    throw fail(409,"Inquiry requires staff review");
  }

  const e=row.value;

  const contact=await crm.store.get("contacts",e.contactId);

  if(!contact ||
     contact.value.archivedAt ||
     (contact.value.scope &&
      contact.value.scope!==crm.scope)){
    throw fail(409,"Contact requires staff review");
  }

  if(crm.scope==="rental-staging" &&
     (
       !/^Fictional\s+/i.test(contact.value.name || "") ||
       !/@example\.test$/i.test(contact.value.email || "") ||
       contact.value.phone
     )){
    throw fail(403,"Fictional staging prospect required");
  }

  const [bookings,tasks,drafts,approvals]=
    await Promise.all([
      completeList(crm,"bookings"),
      completeList(crm,"tasks"),
      completeList(crm,"lease-owner-drafts"),
      completeList(crm,"lease-owner-draft-approvals")
    ]);

  const relatedBookings=bookings.filter(
    b=>b.engagementId===id
  );

  const relatedTasks=tasks.filter(
    t=>t.engagementId===id
  );

  const activeBooking=Boolean(
    e.activeTourBookingId ||
    relatedBookings.some(
      b=>!CLOSED_BOOKINGS.has(b.status)
    )
  );

  const outstandingTask=relatedTasks.some(
    hasUnresolvedWork
  );

  const leaseDependency=Boolean(
    e.handoff ||
    e.parallelMoveIn ||
    drafts.some(d=>d.engagementId===id) ||
    approvals.some(d=>d.engagementId===id)
  );

  return {
    row,e,
    relatedBookings,
    activeBooking,
    outstandingTask,
    leaseDependency
  };
}

function policy(context){
  const {
    e,relatedBookings,activeBooking,
    outstandingTask,leaseDependency
  }=context;

  const actions=[];

  const restrictions=progressionRestrictions({
    activeBooking,
    outstandingTask,
    leaseDependency
  });

  // Retain the existing string response for older clients.
  const blockers=restrictions.map(
    item=>item.message
  );

  if(!activeBooking && !leaseDependency &&
     EARLY_STAGES.has(e.stage) && !e.application){

    actions.push("application-invited");
  }

  if(!activeBooking && !leaseDependency &&
     e.stage==="APPLICATION_INVITED" &&
     e.application?.status==="invited"){

    actions.push("application-received");
  }

  if(!activeBooking && !leaseDependency &&
     e.stage==="APPLICATION_RECEIVED" &&
     e.application?.status==="received"){

    actions.push("application-review");
  }

  if(!activeBooking && !outstandingTask &&
     !leaseDependency &&
     WITHDRAWABLE_STAGES.has(e.stage)){

    actions.push("withdraw");
  }

  // Corrections are intentionally narrow. Booking history,
  // applications and leasing records must not be rewound.
  if(!activeBooking && !outstandingTask &&
     !leaseDependency && !e.application &&
     relatedBookings.length===0 &&
     e.stage==="TOUR_OFFERED"){

    actions.push("correct-contact-captured");
  }

  return {actions,blockers,restrictions};
}

async function inspectProgress(crm,id,{actor}={}){
  const context=await loadContext(crm,id,actor);

  const work=await inspectRoutineResolution(
    crm,context.e
  );

  const currentPolicy=policy(context);

  const resolvedPolicy=work.protectedTasks.length ||
    work.resolvableTasks.length>90
      ?currentPolicy
      :policy({
        ...context,
        outstandingTask:false
      });

  return {
    engagementId:id,
    stage:context.e.stage,
    version:context.row.version,
    ...currentPolicy,
    actionsWithResolution:
      work.protectedTasks.length ||
      work.resolvableTasks.length>90
        ?[]
        :resolvedPolicy.actions,
    ...work
  };
}

async function updateProgress(
  crm,id,input,{actor,now=new Date()}={}
){
  authorize(crm,actor);

  const allowed=new Set([
    "action","expectedVersion","confirmed",
    "reason","applicationUrl",
    "externalDeliveryConfirmed",
    "submissionReference","resolveTasks"
  ]);

  if(!input ||
     typeof input!=="object" ||
     Array.isArray(input) ||
     Object.keys(input).some(k=>!allowed.has(k)) ||
     input.confirmed!==true ||
     typeof input.expectedVersion!=="string" ||
     typeof input.reason!=="string" ||
     input.reason.trim().length<3 ||
     input.reason.length>300){

    throw fail(400,"Confirmed progress update and reason required");
  }

  const coordinationOptions=
    crm.store.dependencyCoordination
      ?{
        expectedDependencyRevision:
          await readDependencyRevision(crm.store)
      }
      :{};

  const context=await loadContext(crm,id,actor);

  const {row,e}=context;

  if(row.version!==input.expectedVersion){
    throw fail(409,"Prospect changed. Reload before updating.");
  }

  let resolution={
    writes:[],
    taskIds:[]
  };

  let effectiveContext=context;

  if(Object.hasOwn(input,"resolveTasks")){

    resolution=await prepareRoutineResolution(
      crm,e,{
        actor,
        reason:input.reason,
        disposition:"superseded-by-progression",
        tasks:input.resolveTasks,
        now
      }
    );

    effectiveContext={
      ...context,
      outstandingTask:false
    };
  }

  if(!policy(effectiveContext).actions.includes(input.action)){
    throw fail(409,"Progress action is not currently eligible");
  }

  const targets={
    "application-invited":"APPLICATION_INVITED",
    "application-received":"APPLICATION_RECEIVED",
    "application-review":"UNDER_LANDLORD_REVIEW",
    "withdraw":"WITHDRAWN",
    "correct-contact-captured":"CONTACT_CAPTURED"
  };

  const stage=targets[input.action];

  const timestamp=now.toISOString();
  const reason=input.reason.trim();

  let application=e.application;

  if([
    "APPLICATION_INVITED",
    "APPLICATION_RECEIVED",
    "UNDER_LANDLORD_REVIEW"
  ].includes(stage)){

    const details=validateApplicationStep(stage,input);

    application=recordApplication(
      application,stage,details,timestamp
    );
  }

  const nextActions={
    APPLICATION_INVITED:"Await application submission",
    APPLICATION_RECEIVED:"Review received application",
    UNDER_LANDLORD_REVIEW:"Record independent landlord decision",
    WITHDRAWN:"",
    CONTACT_CAPTURED:"Review inquiry and next steps"
  };

  const nextAction=nextActions[stage];

  const updated={
    ...e,
    ...(application?{application}:{}),
    stage,
    deferredUntil:null,
    nextAction,
    nextActionOwner:nextAction?"staff":"",
    nextActionAt:nextAction?timestamp:null,
    updatedAt:timestamp,
    ...(stage==="WITHDRAWN"
      ?{
        sessionEpoch:
          crypto.randomBytes(16).toString("hex"),
        withdrawalReason:reason,
        withdrawnAt:timestamp
      }
      :{}),
    history:[
      ...(e.history || []),
      {
        from:e.stage,
        stage,
        actor,
        at:timestamp,
        evidence:reason,
        operation:input.action
      }
    ]
  };

  const auditId=crypto.randomUUID()
    .replace(/-/g,"");

  try{
    await crm.store.commit([
      ...resolution.writes,
      {
        operation:"replace",
        collection:"engagements",
        id,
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
          type:"stage-transition",
          entityId:id,
          at:timestamp,
          details:{
            operation:input.action,
            previousStage:e.stage,
            stage,
            reason,
            resolvedTaskIds:resolution.taskIds
          }
        }
      }
    ],coordinationOptions);
  }catch(error){
    if(error instanceof StoreConflict){
      throw fail(409,"Concurrent update. Reload before retrying.");
    }

    throw error;
  }

  return {
    engagementId:id,
    stage,
    updatedAt:timestamp,
    resolvedTasks:resolution.taskIds.length,
    deliveryEnabled:false
  };
}

module.exports={
  inspectProgress,
  updateProgress
};
