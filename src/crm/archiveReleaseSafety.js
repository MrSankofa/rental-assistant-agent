"use strict";

function coordinatedCleanupEnabled(){
  return process.env.PHASE26_COORDINATED_CLEANUP_ENABLED
    ==="true";
}

function archiveReleaseBlocker(crm,engagement){
  if(coordinatedCleanupEnabled()){
    // Actual appointment, task and lease dependencies
    // remain subject to the normal archive inspection.
    return null;
  }

  if(crm.scope!=="rental-live"){
    return null;
  }

  // Existing external booking writers do not yet
  // coordinate their initial write with archival.
  if(
    engagement.stage==="TOUR_OFFERED" ||
    (engagement.history || []).some(
      item=>item.stage==="TOUR_OFFERED" ||
            item.from==="TOUR_OFFERED"
    )
  ){
    return "External tour workflow requires reconciliation before archive or deletion";
  }

  return null;
}

module.exports={
  archiveReleaseBlocker,
  coordinatedCleanupEnabled
};
