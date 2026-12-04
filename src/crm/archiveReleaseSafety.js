"use strict";

function archiveReleaseBlocker(crm,engagement){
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

module.exports={archiveReleaseBlocker};
