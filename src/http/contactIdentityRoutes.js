"use strict";

const {
  inspectContactIdentities,
  manageContactIdentity
}=require("../crm/alternateContactIdentities");

const {
  validateIdentityOperation
}=require("../crm/alternateIdentityPolicy");

const {
  applicationCorrectionAvailable
}=require("../crm/identityCorrectionExecution");

const fail=(status,message)=>
  Object.assign(Error(message),{status});

function identityActionsEnabled(env){
  return env?.PHASE29_CONTACT_IDENTITIES_ENABLED==="true" &&
    env.PHASE26_ANGULAR_STAFF_ENABLED==="true";
}

function correctionActionsEnabled(env){
  return identityActionsEnabled(env) &&
    env.PHASE29_IDENTITY_CORRECTION_ENABLED==="true";
}

function persistentSuspensionAvailable(crm,env){
  const {FirestoreStore}=require("../crm/storage");

  return Boolean(
    identityActionsEnabled(env) &&
    env.PHASE29_IDENTITY_SUSPENSION_ENABLED==="true" &&
    env.K_SERVICE==="rental-assistant-staff-staging" &&
    env.GOOGLE_CLOUD_PROJECT==="altruistic-platform" &&
    env.CRM_SCOPE==="rental-staging" &&
    env.CRM_DATABASE==="rental-email-staging" &&
    env.CRM_BACKEND==="firestore" &&
    env.CRM_DELIVERY_MODE==="disabled" &&
    env.CRM_PRODUCTION_EMAIL_ENABLED==="false" &&
    !env.FIRESTORE_EMULATOR_HOST &&
    crm?.scope==="rental-staging" &&
    crm.store instanceof FirestoreStore &&
    crm.store.emulator===false &&
    crm.store.databaseId==="rental-email-staging" &&
    crm.store.base===
      "https://firestore.googleapis.com/v1/projects/altruistic-platform/databases/rental-email-staging/documents/scopes/rental-staging"
  );
}

function suspensionActionsEnabled(env){
  return identityActionsEnabled(env) &&
    env.PHASE29_IDENTITY_SUSPENSION_ENABLED==="true";
}

function fictionalCorrectionIdentity(identity){
  if(!identity || identity.retiredAt){
    return false;
  }

  if(identity.type==="email"){
    return /@example\.test$/i.test(identity.value);
  }

  if(identity.type==="phone"){
    return /^\+120255501[0-9]{2}$/.test(identity.value);
  }

  return false;
}

function fictionalSuspensionIdentity(identity){
  if(!identity || identity.primary!==true ||
     identity.retiredAt){
    return false;
  }

  if(identity.type==="email"){
    return /@example\.test$/i.test(identity.value);
  }

  if(identity.type==="phone"){
    return /^\+120255501[0-9]{2}$/.test(identity.value);
  }

  return false;
}

const CORRECTION_ACTIONS=new Set([
  "inspect-correction",
  "correct",
  "delete-incorrect",
  "suspend",
  "restore"
]);

async function executeCorrectionAction({
  crm,env,contactId,actor,body
}){
  const suspensionAction=
    body.action==="suspend" || body.action==="restore";

  // Preserve legacy isolated correction acceptance.
  // Persistent suspension has its own independent flag.
  if(
    !correctionActionsEnabled(env) &&
    !(suspensionAction && suspensionActionsEnabled(env))
  ){
    throw fail(404,"Not found");
  }

  const {
    inspectIdentityCorrection,
    executeIdentityCorrection,
    isolatedExecutionAvailable
  }=require("../crm/identityCorrectionService");

  if(body.action==="inspect-correction"){
    const fields=new Set([
      "action",
      "identityId",
      "correctionAction"
    ]);

    if(Object.keys(body).some(
      key=>!fields.has(key)
    )){
      throw fail(
        400,
        "Invalid correction inspection fields"
      );
    }

    return inspectIdentityCorrection(
      crm,contactId,{
        action:body.correctionAction,
        identityId:body.identityId
      },{actor,env}
    );
  }

  // Reversible suspension has its own release boundary.
  // Permanent correction and deletion remain isolated.
  const application=
    applicationCorrectionAvailable(crm,{actor,env});

  if(!isolatedExecutionAvailable(crm) &&
     !(suspensionAction &&
       persistentSuspensionAvailable(crm,env)) &&
     !(!suspensionAction && application)){
    throw fail(
      409,
      "Coordinated identity correction is not released for this database"
    );
  }

  const {
    validateCorrectionOperation
  }=require("../crm/identityCorrectionPolicy");

  const {
    normalizeAlternateIdentity
  }=require("../crm/alternateIdentityPolicy");

  if(body.action==="correct" ||
     body.action==="delete-incorrect"){
    validateCorrectionOperation(body);

    const inspection=await inspectContactIdentities(
      crm,contactId,{actor}
    );

    if(inspection.version!==body.expectedVersion){
      throw fail(
        409,
        "Contact changed; refresh identity inspection"
      );
    }

    const selected=inspection.identities.find(
      identity=>identity.id===body.identityId
    );

    if(!selected){
      throw fail(404,"Contact identity unavailable");
    }

    if(crm.scope==="rental-staging" &&
       !fictionalCorrectionIdentity(selected)){
      throw fail(
        400,
        "Select a supported fictional staging identity"
      );
    }

    if(body.action==="correct"){
      const replacement=normalizeAlternateIdentity({
        type:selected.type,
        value:body.value
      });

      if(crm.scope==="rental-staging" &&
         !fictionalCorrectionIdentity(replacement)){
        throw fail(
          400,
          "Use a supported fictional replacement identity"
        );
      }
    }

    return executeIdentityCorrection(
      crm,contactId,body,{actor,env}
    );
  }

  const fields=new Set([
    "action",
    "identityId",
    "expectedVersion",
    "reason",
    "confirmed"
  ]);

  if(Object.keys(body).some(
       key=>!fields.has(key)
     ) ||
     body.confirmed!==true ||
     typeof body.reason!=="string" ||
     body.reason.trim().length<3 ||
     body.reason.length>300 ||
     typeof body.expectedVersion!=="string" ||
     !body.expectedVersion ||
     !/^ci_[a-f0-9]{40}$/.test(
       body.identityId || ""
     )){
    throw fail(
      400,
      "Confirmed versioned identity operation required"
    );
  }

  const inspection=await inspectContactIdentities(
    crm,contactId,{actor}
  );

  if(inspection.version!==body.expectedVersion){
    throw fail(
      409,
      "Contact changed; refresh identity inspection"
    );
  }

  const selected=inspection.identities.find(
    identity=>identity.id===body.identityId
  );

  if(!fictionalSuspensionIdentity(selected)){
    throw fail(
      409,
      "Select a supported fictional primary staging identity"
    );
  }

  const {
    suspendPrimaryIdentity,
    restorePrimaryIdentity
  }=require("../crm/contactIdentitySuspension");

  const operation={
    type:selected.type,
    expectedVersion:body.expectedVersion,
    reason:body.reason,
    confirmed:body.confirmed
  };

  const execute=body.action==="suspend"
    ?suspendPrimaryIdentity
    :restorePrimaryIdentity;

  return execute(
    crm,contactId,operation,{actor}
  );
}

function matchIdentityPath(pathname){
  const match=pathname.match(
    /^\/api\/staff\/prospects\/by-engagement\/(e_[a-f0-9]{40})\/identities$/
  );

  return match
    ?{engagementId:match[1]}
    :null;
}

async function executeIdentityAction({
  crm,
  env,
  contactId,
  method,
  actor,
  readBody
}){
  if(!identityActionsEnabled(env)){
    throw fail(404,"Not found");
  }

  if(!crm?.store ||
     !["rental-live","rental-staging"]
       .includes(crm.scope)){
    throw fail(403,"Invalid identity workspace");
  }

  if(typeof actor!=="string" ||
     !/^staff:accounts\.google\.com:[0-9]{6,30}$/
       .test(actor)){
    throw fail(403,"Verified staff identity required");
  }

  if(!/^c_[a-f0-9]{40}$/.test(contactId || "")){
    throw fail(404,"Contact unavailable");
  }

  if(method==="GET"){
    const result=await inspectContactIdentities(
      crm,contactId,{actor}
    );

    if(!correctionActionsEnabled(env) &&
       !suspensionActionsEnabled(env)){
      return result;
    }

    const {
      isolatedExecutionAvailable
    }=require("../crm/identityCorrectionService");

    const {
      loadContact
    }=require("../crm/alternateContactIdentities");

    const {
      identitySuspended
    }=require("../crm/contactIdentitySuspension");

    const row=await loadContact(
      crm,contactId
    );

    if(row.version!==result.version){
      throw fail(
        409,
        "Contact changed; refresh identity records"
      );
    }

    return {
      ...result,

      identities:result.identities.map(identity=>({
        ...identity,
        suspended:identity.primary===true &&
          identitySuspended(
            row.value,identity.type
          )
      })),

      correctionControls:{
        inspectionEnabled:correctionActionsEnabled(env),
        isolatedExecutionEnabled:
          correctionActionsEnabled(env) &&
          isolatedExecutionAvailable(crm),
        firestoreExecutionEnabled:
          applicationCorrectionAvailable(crm,{actor,env}),
        suspensionExecutionEnabled:
          persistentSuspensionAvailable(crm,env)
      }
    };
  }

  if(method!=="POST"){
    throw fail(405,"Method not allowed");
  }

  const body=await readBody();

  if(body &&
     typeof body==="object" &&
     !Array.isArray(body) &&
     CORRECTION_ACTIONS.has(body.action)){
    return executeCorrectionAction({
      crm,env,contactId,actor,body
    });
  }

  const operation=validateIdentityOperation(body);

  // Staging continues to use fictional contact data.
  // Phone additions remain disabled in staging until
  // their dedicated isolation policy is verified.

  if(crm.scope==="rental-staging" &&
     operation.action==="add"){
    if(operation.identity.type==="phone"){
      throw fail(
        400,
        "Phone additions are restricted in staging"
      );
    }

    if(!/@example\.test$/i.test(
      operation.identity.value
    )){
      throw fail(
        400,
        "Use a fictional example.test email"
      );
    }
  }

  if(crm.scope==="rental-staging" &&
     operation.action==="make-primary"){
    const inspection=await inspectContactIdentities(
      crm,contactId,{actor}
    );

    const selected=inspection.identities.find(
      identity=>identity.id===operation.identityId
    );

    if(!selected ||
       selected.type!=="email" ||
       !/@example\.test$/i.test(selected.value)){
      throw fail(
        400,
        "Select a fictional staging email"
      );
    }
  }

  return manageContactIdentity(
    crm,contactId,body,{actor}
  );
}

module.exports={
  identityActionsEnabled,
  matchIdentityPath,
  executeIdentityAction
};
