"use strict";

const {
  workloadState,
  isRoutineContactTask
}=require("./prospectWorkloadPolicy");

const DEFERRABLE_STAGES=new Set([
  "CONTACT_CAPTURED",
  "TOUR_OFFERED",
  "TOUR_CANCELLED",
  "NO_SHOW",
  "TOUR_COMPLETED"
]);

const CLOSED_BOOKINGS=new Set([
  "completed","cancelled","no-show"
]);

const CLOSED_TASKS=new Set([
  "completed","cancelled"
]);

const SAFE_UNSENT=new Set([
  "not-sent","cancelled","disabled"
]);

const SAFE_CLOSED_DELIVERY=new Set([
  ...SAFE_UNSENT,
  "accepted","delivered","sent"
]);

const OPEN_ROUTINE_STATES=new Set([
  "pending-approval",
  "ready-for-automatic-delivery"
]);

function unresolvedWork(task){

  if(!task || typeof task!=="object"){
    return true;
  }

  return (
    !CLOSED_TASKS.has(task.status) ||
    Boolean(
      task.delivery &&
      !SAFE_CLOSED_DELIVERY.has(
        task.delivery.status
      )
    )
  );
}

function routineWorkResolutionEligible(
  task,engagement
){

  return Boolean(
    task &&
    engagement &&
    typeof task.id==="string" &&
    /^[a-zA-Z0-9_-]{8,120}$/.test(task.id) &&
    task.engagementId===engagement.id &&
    task.owner==="staff" &&
    task.approved!==true &&
    task.engagementStage===engagement.stage &&
    DEFERRABLE_STAGES.has(engagement.stage) &&
    isRoutineContactTask(task) &&
    OPEN_ROUTINE_STATES.has(task.status) &&
    (
      !task.delivery ||
      SAFE_UNSENT.has(task.delivery.status)
    )
  );
}

function restriction(
  code,message,resolutionAction
){

  return {
    code,message,resolutionAction
  };
}

function progressionRestrictions({
  activeBooking=false,
  outstandingTask=false,
  leaseDependency=false
}={}){

  const result=[];

  if(activeBooking){

    result.push(restriction(
      "ACTIVE_APPOINTMENT",
      "Resolve the existing appointment before changing rental progress.",
      "review-appointment"
    ));
  }

  if(outstandingTask){

    result.push(restriction(
      "OUTSTANDING_WORK",
      "Review outstanding tasks before withdrawing or correcting progress.",
      "review-outstanding-work"
    ));
  }

  if(leaseDependency){

    result.push(restriction(
      "LEASING_DEPENDENCY",
      "Existing leasing dependencies require separate review.",
      "review-leasing"
    ));
  }

  return result;
}

function inspectFlexibleWorkload({
  engagement,
  bookings=[],
  tasks=[],
  leaseDependency=false
},now=new Date()){

  const state=workloadState(engagement,now);

  const restrictions=[];
  const resolvableTaskIds=[];

  const eligible=Boolean(
    engagement &&
    typeof engagement.id==="string" &&
    engagement.domain==="rental" &&
    !engagement.archivedAt &&
    !engagement.supersededBy &&
    DEFERRABLE_STAGES.has(
      engagement.stage
    )
  );

  if(!eligible){

    restrictions.push(restriction(
      "WORKLOAD_STAGE_RESTRICTED",
      "This inquiry requires lifecycle review before deferral.",
      "review-progress"
    ));
  }

  if(
    engagement?.activeTourBookingId ||
    bookings.some(booking=>
      booking.engagementId===engagement?.id &&
      !CLOSED_BOOKINGS.has(booking.status)
    )
  ){

    restrictions.push(restriction(
      "ACTIVE_APPOINTMENT",
      "Review the existing appointment before deferring this inquiry.",
      "review-appointment"
    ));
  }

  if(engagement?.application){

    restrictions.push(restriction(
      "APPLICATION_DEPENDENCY",
      "Review existing application activity before deferral.",
      "review-application"
    ));
  }

  if(
    leaseDependency ||
    engagement?.handoff ||
    engagement?.parallelMoveIn
  ){

    restrictions.push(restriction(
      "LEASING_DEPENDENCY",
      "Existing leasing activity requires separate review.",
      "review-leasing"
    ));
  }

  const protectedTasks=[];

  for(const task of tasks){

    if(task.engagementId!==engagement?.id ||
       !unresolvedWork(task)){

      continue;
    }

    if(routineWorkResolutionEligible(
      task,engagement
    )){

      resolvableTaskIds.push(task.id);

    }else{

      protectedTasks.push(task.id);
    }
  }

  if(protectedTasks.length){

    restrictions.push({
      ...restriction(
        "PROTECTED_WORK",
        "Review protected tasks or uncertain delivery before deferral.",
        "review-outstanding-work"
      ),
      taskIds:protectedTasks
    });
  }

  return {
    state,
    canDefer:
      eligible && restrictions.length===0,
    canReturn:Boolean(
      engagement &&
      engagement.domain==="rental" &&
      !engagement.archivedAt &&
      !engagement.supersededBy &&
      state==="deferred"
    ),
    restrictions,
    resolvableTaskIds
  };
}

module.exports={
  inspectFlexibleWorkload,
  routineWorkResolutionEligible,
  unresolvedWork,
  progressionRestrictions
};
