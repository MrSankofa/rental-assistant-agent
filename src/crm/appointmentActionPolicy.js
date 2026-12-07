"use strict";

const {
  workspaceEnabled
}=require("./appointmentWorkspace");

function appointmentActionsEnabled(crm,env){
  return Boolean(
    workspaceEnabled(crm,env) &&
    env.PHASE28_APPOINTMENT_ACTIONS_ENABLED==="true" &&
    (
      crm.scope!=="rental-live" ||
      env.PHASE28_APPOINTMENT_ACTIONS_LIVE_ENABLED==="true"
    )
  );
}

function associationActionsEnabled(crm,env){
  return Boolean(
    appointmentActionsEnabled(crm,env) &&
    env.PHASE28_ASSOCIATION_ACTIONS_ENABLED==="true" &&
    (
      crm.scope!=="rental-live" ||
      env.PHASE28_ASSOCIATION_ACTIONS_LIVE_ENABLED==="true"
    )
  );
}

module.exports={
  appointmentActionsEnabled,
  associationActionsEnabled
};
