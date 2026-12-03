"use strict";

const crypto=require("crypto");

const {
  resolvePublicContactId
}=require("./publicIdentityCompatibility");

const {
  detroitSchedulingEnabled
}=require("./detroitTourHandoff");

function detroitReconciliationEnabled(env){
  return detroitSchedulingEnabled(env) &&
    env.PHASE26_DETROIT_RECONCILIATION_ENABLED==="true";
}

// Trusted internal boundary. Call only after verified,
// durable public intake and an eligible tour handoff.
async function markDetroitTourOffered({
  env,crm,validated
}){
  if(!detroitReconciliationEnabled(env) ||
     crm?.scope!=="rental-live" ||
     validated?.targetId!=="virginia" ||
     validated?.interest!=="Tour inquiry" ||
     validated?.consent?.recording!==true ||
     !validated.email){
    return false;
  }

  const contactId=await resolvePublicContactId(
    crm,validated
  );

  const engagementId="e_"+crypto
    .createHash("sha256")
    .update(contactId+"|rental|virginia")
    .digest("hex")
    .slice(0,40);

  const contact=await crm.store.get(
    "contacts",contactId
  );

  const engagement=await crm.store.get(
    "engagements",engagementId
  );

  if(!contact || !engagement ||
     contact.value.archivedAt ||
     engagement.value.archivedAt ||
     (contact.value.scope &&
      contact.value.scope!==crm.scope) ||
     (engagement.value.scope &&
      engagement.value.scope!==crm.scope) ||
     contact.value.email?.trim().toLowerCase()!==
       validated.email.trim().toLowerCase() ||
     contact.value.consent?.recording!==true ||
     engagement.value.contactId!==contactId ||
     engagement.value.domain!=="rental" ||
     engagement.value.targetId!=="virginia"){
    return false;
  }

  if(engagement.value.stage==="TOUR_OFFERED"){
    return true;
  }

  // Never rewind an existing booking or later stage.
  if(engagement.value.stage!=="CONTACT_CAPTURED"){
    return false;
  }

  try{
    await crm.transition(
      engagementId,
      {stage:"TOUR_OFFERED"},
      "verified-intake"
    );
  }catch(error){
    const current=await crm.history(engagementId);

    if(!["TOUR_OFFERED","TOUR_SCHEDULED"]
      .includes(current.stage)){
      throw error;
    }
  }

  const current=await crm.history(engagementId);

  return current.stage==="TOUR_OFFERED";
}

module.exports={
  detroitReconciliationEnabled,
  markDetroitTourOffered
};
