"use strict";
const {archiveReleaseBlocker}=
  require("./archiveReleaseSafety");


const crypto=require("crypto");
const {StoreConflict}=require("./storage");

const {
  readDependencyRevision
}=require("./dependencyRevision");

const {
  inspectRoutineResolution,
  prepareRoutineResolution,
  hasUnresolvedWork
}=require("./atomicWorkloadResolution");

const fail=(status,message)=>
  Object.assign(Error(message),{status});

const ARCHIVABLE_STAGES=new Set([
  "CONTACT_CAPTURED",
  "TOUR_OFFERED",
  "TOUR_CANCELLED",
  "NO_SHOW",
  "TOUR_COMPLETED",
  "WITHDRAWN",
  "DENIED"
]);

const CLOSED_BOOKINGS=new Set([
  "completed",
  "cancelled",
  "no-show"
]);

function authorize(crm,actor){
  if(!crm?.store ||
     typeof crm.store.commit!=="function" ||
     !["rental-staging","rental-live"]
       .includes(crm.scope)){
    throw fail(503,"CRM unavailable");
  }

  if(typeof actor!=="string" ||
     !/^staff:accounts\.google\.com:[0-9]{6,30}$/
       .test(actor)){
    throw fail(403,"Verified staff identity required");
  }
}

async function completeList(crm,collection){
  const records=await crm.store.list(
    collection,1001
  );

  if(records.length>1000){
    throw fail(
      409,
      "Dependency inventory requires pagination"
    );
  }

  return records;
}

async function loadEngagement(crm,engagementId){
  if(!/^e_[a-f0-9]{40}$/.test(engagementId || "")){
    throw fail(400,"Invalid engagement identifier");
  }

  const row=await crm.store.get(
    "engagements",engagementId
  );

  if(!row){
    throw fail(404,"Prospect not found");
  }

  const e=row.value;

  if(e.id!==engagementId ||
     e.domain!=="rental" ||
     !["virginia","ziegler"].includes(e.targetId) ||
     (e.scope && e.scope!==crm.scope)){
    throw fail(409,"Engagement requires staff review");
  }

  const contact=await crm.store.get(
    "contacts",e.contactId
  );

  if(!contact ||
     contact.value.id!==e.contactId ||
     contact.value.archivedAt ||
     (contact.value.scope &&
      contact.value.scope!==crm.scope)){
    throw fail(409,"Contact requires staff review");
  }

  return row;
}

async function archiveBlockers(
  crm,engagement,{resolvedTasks=new Map()}={}
){
  const blockers=[];

  const releaseBlocker=archiveReleaseBlocker(
    crm,engagement
  );

  if(releaseBlocker){
    blockers.push(releaseBlocker);
  }

  if(!ARCHIVABLE_STAGES.has(engagement.stage)){
    blockers.push(
      "Resolve the current rental lifecycle first"
    );
  }

  if(engagement.activeTourBookingId){
    blockers.push(
      "Resolve the active tour appointment first"
    );
  }

  const bookings=await completeList(
    crm,"bookings"
  );

  if(bookings.some(b=>
    b.engagementId===engagement.id &&
    !CLOSED_BOOKINGS.has(b.status)
  )){
    blockers.push(
      "Resolve open or unreconciled bookings first"
    );
  }

  const tasks=(await completeList(crm,"tasks"))
    .map(task=>resolvedTasks.get(task.id) || task);

  if(tasks.some(t=>
    t.engagementId===engagement.id &&
    hasUnresolvedWork(t)
  )){
    blockers.push(
      "Resolve outstanding tasks and delivery first"
    );
  }

  // Withdrawal closes application pursuit, not its
  // historical records. Only recognized pre-approval
  // application history with withdrawal evidence is
  // eligible for this archive exception.
  const historicalWithdrawnApplication=Boolean(
    engagement.stage==="WITHDRAWN" &&
    engagement.application &&
    ["invited","received","under-review"].includes(
      engagement.application.status
    ) &&
    typeof engagement.withdrawnAt==="string" &&
    Number.isFinite(Date.parse(engagement.withdrawnAt)) &&
    typeof engagement.withdrawalReason==="string" &&
    engagement.withdrawalReason.trim().length>=3 &&
    Array.isArray(engagement.history) &&
    engagement.history.some(item=>
      item.stage==="WITHDRAWN" &&
      item.operation==="withdraw" &&
      item.at===engagement.withdrawnAt &&
      item.evidence===engagement.withdrawalReason
    )
  );

  if(
    (engagement.application &&
     !historicalWithdrawnApplication) ||
    engagement.handoff ||
    engagement.parallelMoveIn
  ){
    blockers.push(
      "Application or lease history requires review"
    );
  }

  for(const collection of [
    "lease-owner-drafts",
    "lease-owner-draft-approvals"
  ]){
    const records=await completeList(
      crm,collection
    );

    if(records.some(record=>
      record.engagementId===engagement.id
    )){
      blockers.push(
        "Lease document dependency requires review: "+
        collection
      );
    }
  }

  return blockers;
}

async function inspectArchive(
  crm,engagementId,{actor}={}
){
  authorize(crm,actor);

  const row=await loadEngagement(
    crm,engagementId
  );

  const e=row.value;

  const blockers=e.archivedAt
    ?[]
    :await archiveBlockers(crm,e);

  const work=e.archivedAt || e.supersededBy
    ?{
      resolvableTasks:[],
      protectedTasks:[]
    }
    :await inspectRoutineResolution(crm,e);

  let resolutionBlockers=blockers;

  if(!e.archivedAt &&
     !e.supersededBy &&
     !work.protectedTasks.length &&
     work.resolvableTasks.length<=90){

    const proposed=new Map();

    for(const task of work.resolvableTasks){

      const row=await crm.store.get(
        "tasks",task.id
      );

      if(!row ||
         row.version!==task.version ||
         row.value.engagementId!==e.id){

        throw fail(
          409,"Task changed; refresh archive inspection"
        );
      }

      proposed.set(task.id,{
        ...row.value,
        status:"cancelled"
      });
    }

    resolutionBlockers=await archiveBlockers(
      crm,e,{resolvedTasks:proposed}
    );
  }

  return {
    engagementId,
    propertyId:e.targetId,
    stage:e.stage,
    archivedAt:e.archivedAt || null,
    archiveReason:e.archiveReason || "",
    version:row.version,
    canArchive:!e.archivedAt &&
      blockers.length===0,
    canRestore:Boolean(e.archivedAt),
    canArchiveWithResolution:
      !e.archivedAt &&
      !e.supersededBy &&
      !work.protectedTasks.length &&
      work.resolvableTasks.length<=90 &&
      resolutionBlockers.length===0,
    resolutionBlockers,
    ...work,
    blockers
  };
}

async function listArchivedProspects(
  crm,{actor}={}
){
  authorize(crm,actor);

  const engagements=await completeList(
    crm,"engagements"
  );

  const results=[];

  for(const e of engagements){
    if(!e.archivedAt ||
       e.domain!=="rental" ||
       (e.scope && e.scope!==crm.scope)){
      continue;
    }

    const row=await crm.store.get(
      "engagements",e.id
    );

    if(!row?.value.archivedAt)continue;

    const contact=await crm.store.get(
      "contacts",row.value.contactId
    );

    if(!contact ||
       (contact.value.scope &&
        contact.value.scope!==crm.scope)){
      continue;
    }

    results.push({
      engagementId:e.id,
      name:contact.value.name,
      email:contact.value.email || null,
      phone:contact.value.phone || null,
      superseded:Boolean(row.value.supersededBy),
      propertyId:row.value.targetId,
      stage:row.value.stage,
      archivedAt:row.value.archivedAt,
      archiveReason:
        row.value.archiveReason || "",
      version:row.version
    });
  }

  return results.sort((a,b)=>
    String(b.archivedAt).localeCompare(
      String(a.archivedAt)
    )
  );
}

async function changeArchiveState(
  crm,engagementId,input,
  {actor,now=new Date()}={}
){
  authorize(crm,actor);

  if(!input ||
     typeof input!=="object" ||
     Array.isArray(input) ||
     !["archive","restore"].includes(input.action) ||
     input.confirmed!==true ||
     typeof input.expectedVersion!=="string" ||
     !input.expectedVersion ||
     typeof input.reason!=="string" ||
     input.reason.trim().length<3 ||
     input.reason.length>300){
    throw fail(
      400,
      "Confirmed operation, version and reason required"
    );
  }

  const allowed=new Set([
    "action","confirmed",
    "expectedVersion","reason","resolveTasks"
  ]);

  if(Object.keys(input).some(k=>!allowed.has(k))){
    throw fail(400,"Unexpected archive field");
  }

  if(!(now instanceof Date) ||
     !Number.isFinite(now.getTime())){
    throw fail(400,"Invalid operation time");
  }

  const coordinationOptions=
    crm.store.dependencyCoordination
      ?{
        expectedDependencyRevision:
          await readDependencyRevision(crm.store)
      }
      :{};

  const row=await loadEngagement(
    crm,engagementId
  );

  const e=row.value;

  if(row.version!==input.expectedVersion){
    throw fail(
      409,"Prospect changed; refresh and retry"
    );
  }

  const archiving=input.action==="archive";

  if(!archiving && e.supersededBy){
    throw fail(
      409,"Superseded property inquiry requires reconciliation"
    );
  }

  if(archiving===Boolean(e.archivedAt)){
    throw fail(
      409,
      archiving
        ?"Prospect is already archived"
        :"Prospect is already active"
    );
  }

  let resolution={
    writes:[],
    taskIds:[],
    resolvedTasks:new Map()
  };

  if(!archiving &&
     Object.hasOwn(input,"resolveTasks")){

    throw fail(
      400,"Restoration cannot cancel outstanding work"
    );
  }

  if(archiving && e.supersededBy){

    throw fail(
      409,"Superseded inquiry requires reconciliation"
    );
  }

  if(archiving){

    if(Object.hasOwn(input,"resolveTasks")){

      resolution=await prepareRoutineResolution(
        crm,e,{
          actor,
          reason:input.reason,
          disposition:"superseded-by-archive",
          tasks:input.resolveTasks,
          now
        }
      );
    }

    const blockers=await archiveBlockers(
      crm,e,{
        resolvedTasks:resolution.resolvedTasks
      }
    );

    if(blockers.length){
      throw fail(409,blockers.join("; "));
    }
  }

  const timestamp=now.toISOString();
  const reason=input.reason.trim();

  const updated={
    ...e,
    sessionEpoch:
      crypto.randomBytes(16).toString("hex"),
    deferredUntil:null,
    archivedAt:archiving?timestamp:null,
    archivedBy:archiving?actor:null,
    archiveReason:archiving?reason:"",
    ...(archiving
      ?{}
      :{
        restoredAt:timestamp,
        restoredBy:actor
      }),
    archiveHistory:[
      ...(e.archiveHistory || []),
      {
        action:input.action,
        at:timestamp,
        actor,
        reason,
        stage:e.stage
      }
    ],
    updatedAt:timestamp
  };

  const auditId=crypto.randomBytes(16)
    .toString("hex");

  try{
    await crm.store.commit([
      ...resolution.writes,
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
          type:archiving
            ?"prospect-archived"
            :"prospect-restored",
          entityId:engagementId,
          details:{
            reason,
            stage:e.stage,
            propertyId:e.targetId,
            resolvedTaskIds:resolution.taskIds
          },
          at:timestamp
        }
      }
    ],coordinationOptions);
  }catch(error){
    if(error instanceof StoreConflict){
      throw fail(
        409,"Concurrent modification; refresh and retry"
      );
    }

    throw error;
  }

  return {
    engagementId,
    stage:e.stage,
    archived:archiving,
    archivedAt:updated.archivedAt,
    resolvedTasks:resolution.taskIds.length,
    deliveryEnabled:false
  };
}

module.exports={
  authorize,
  loadEngagement,
  completeList,
  archiveBlockers,
  inspectArchive,
  listArchivedProspects,
  changeArchiveState
};
