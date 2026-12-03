"use strict";

const {listOfferings}=require("./rentalInventory");
const {getPropertyEvent}=require("./calendlyEventRegistry");

function detroitSchedulingEnabled(env){
  return env.PHASE26_DETROIT_SCHEDULING_ENABLED==="true" &&
    env.K_SERVICE==="rental-assistant-live-candidate" &&
    env.GOOGLE_CLOUD_PROJECT==="altruistic-platform" &&
    env.CRM_BACKEND==="firestore" &&
    env.CRM_SCOPE==="rental-live" &&
    env.CRM_DATABASE==="rental-leads-prod" &&
    env.PHASE26_DYNAMIC_INVENTORY_ENABLED==="true" &&
    env.CRM_REAL_INTAKE_ENABLED==="true" &&
    env.CRM_PUBLIC_INTAKE_ENABLED==="true" &&
    env.CRM_STAFF_ENABLED!=="true" &&
    env.CRM_REAL_STAFF_ENABLED!=="true" &&
    env.CRM_STAGING_TEST_MODE!=="true" &&
    !env.FIRESTORE_EMULATOR_HOST;
}

async function detroitTourHandoff({env,crm,validated}){
  if(!detroitSchedulingEnabled(env) ||
     crm?.scope!=="rental-live" ||
     validated?.targetId!=="virginia" ||
     validated?.interest!=="Tour inquiry" ||
     validated?.consent?.recording!==true){
    return null;
  }

  const inventory=await listOfferings(crm);

  const accepting=inventory.some(row=>
    row.propertyId==="virginia" &&
    row.configured===true &&
    row.acceptingInquiries===true &&
    row.acceptingTourRequests===true
  );

  if(!accepting)return null;

  const event=getPropertyEvent("virginia");

  if(!event || event.purpose!=="tour")return null;

  return {
    propertyId:"virginia",
    showingAvailable:true,
    showingUrl:event.schedulingUrl,
    bookingRecorded:false,
    requiresStaffReconciliation:true
  };
}

module.exports={
  detroitSchedulingEnabled,
  detroitTourHandoff
};
