"use strict";

const crypto=require("crypto");

const {CRM}=require("../src/crm/workflows");

const {
  makeStore
}=require("../src/crm/storage");

const {
  makeCalendlyApi
}=require("../src/crm/calendlyApi");

const {
  runCalendlyReconciliation
}=require("../src/crm/calendlyReconciliationRunner");

const {
  makeCalendlyProviderInventory
}=require("../src/crm/calendlyProviderInventory");

const {
  assessMissedAppointments
}=require("../src/crm/calendlyMissedAppointments");

const {
  observeException
}=require("../src/crm/calendlyExceptions");

const {
  publishAppointmentSnapshot
}=require("../src/crm/calendlyAppointmentSnapshot");

const {
  publishAssociationCandidates
}=require("../src/crm/appointmentAssociationCandidates");

const {
  processAssociationCommands
}=require("../src/crm/appointmentAssociationCommands");




const DEPLOYMENTS=Object.freeze({
  "rental-calendly-reconciliation-staging":{
    scope:"rental-staging",
    database:"rental-email-staging"
  },
  "rental-calendly-reconciliation-live":{
    scope:"rental-live",
    database:"rental-leads-prod"
  }
});

function validate(env){
  const target=DEPLOYMENTS[env.CLOUD_RUN_JOB];

  if(!target ||
     env.GOOGLE_CLOUD_PROJECT!=="altruistic-platform" ||
     env.CRM_BACKEND!=="firestore" ||
     env.CRM_SCOPE!==target.scope ||
     env.CRM_DATABASE!==target.database ||
     env.CRM_DELIVERY_MODE!=="disabled" ||
     env.CRM_PRODUCTION_EMAIL_ENABLED!=="false" ||
     env.PHASE27_CALENDLY_RECONCILIATION_ENABLED!=="true" ||
     env.RESEND_API_KEY ||
     env.FIRESTORE_EMULATOR_HOST){
    throw Error("Reconciliation job not authorized");
  }

  const live=target.scope==="rental-live";

  if(live &&
     env.PHASE27_CALENDLY_RECONCILIATION_LIVE_ENABLED!=="true"){
    throw Error("Live reconciliation not authorized");
  }

  const mode=env.PHASE27_CALENDLY_JOB_MODE || "report";

  if(!["report","observe","recover"].includes(mode)){
    throw Error("Invalid reconciliation job mode");
  }

  if(mode!=="report" &&
     env.PHASE27_CALENDLY_EXCEPTIONS_ENABLED!=="true"){
    throw Error("Exception persistence not authorized");
  }

  if(mode==="recover"){
    if(
      env.PHASE27_CALENDLY_RECOVERY_ENABLED!=="true" ||
      (
        live &&
        env.PHASE27_CALENDLY_RECOVERY_LIVE_ENABLED!=="true"
      ) ||
      typeof env.CALENDLY_API_TOKEN!=="string" ||
      env.CALENDLY_API_TOKEN.length<16
    ){
      throw Error("Provider recovery not authorized");
    }
  }

  const discoveryEnabled=
    env.PHASE27_CALENDLY_DISCOVERY_ENABLED==="true";

  if(discoveryEnabled &&
     (
       typeof env.CALENDLY_API_TOKEN!=="string" ||
       env.CALENDLY_API_TOKEN.length<16 ||
       (
         live &&
         env.PHASE27_CALENDLY_DISCOVERY_LIVE_ENABLED!=="true"
       )
     )){
    throw Error("Provider discovery not authorized");
  }

  const snapshotEnabled=
    env.PHASE28_CALENDLY_SNAPSHOT_ENABLED==="true";

  if(snapshotEnabled &&
     (
       !discoveryEnabled ||
       mode!=="observe" ||
       env.PHASE27_CALENDLY_RECOVERY_ENABLED==="true" ||
       env.PHASE27_CALENDLY_RECOVERY_LIVE_ENABLED==="true" ||
       (
         live &&
         env.PHASE28_CALENDLY_SNAPSHOT_LIVE_ENABLED!=="true"
       )
     )){
    throw Error("Appointment snapshot not authorized");
  }

  const associationCandidatesEnabled=
    env.PHASE28_ASSOCIATION_CANDIDATES_ENABLED==="true";

  if(associationCandidatesEnabled &&
     (
       !snapshotEnabled ||
       mode!=="observe" ||
       (
         live &&
         env.PHASE28_ASSOCIATION_CANDIDATES_LIVE_ENABLED!=="true"
       )
     )){
    throw Error("Association candidate discovery not authorized");
  }

  const associationExecutionEnabled=
    env.PHASE28_ASSOCIATION_EXECUTION_ENABLED==="true";

  if(associationExecutionEnabled &&
     (
       !associationCandidatesEnabled ||
       mode!=="observe" ||
       (
         live &&
         env.PHASE28_ASSOCIATION_EXECUTION_LIVE_ENABLED!=="true"
       )
     )){
    throw Error("Association execution not authorized");
  }

  const landlordReviewsEnabled=
    env.PHASE28_RECONCILIATION_REVIEWS_ENABLED==="true";

  if(landlordReviewsEnabled &&
     (
       !snapshotEnabled ||
       mode!=="observe" ||
       (
         live &&
         env.PHASE28_RECONCILIATION_REVIEWS_LIVE_ENABLED!=="true"
       )
     )){
    throw Error("Landlord review reconciliation not authorized");
  }

  return {
    ...target,
    landlordReviewsEnabled,
    associationExecutionEnabled,
    associationCandidatesEnabled,
    snapshotEnabled,
    discoveryEnabled,
    mode,
    applyRecovery:mode==="recover",
    persistExceptions:mode!=="report"
  };
}

function executionId(env){
  if(env.CLOUD_RUN_EXECUTION){
    return "run_"+crypto.createHash("sha256")
      .update(env.CLOUD_RUN_EXECUTION)
      .digest("hex").slice(0,40);
  }

  return crypto.randomUUID();
}

async function run({
  env=process.env,
  now=new Date(),
  makeCrm=scope=>new CRM(makeStore(env),scope),
  makeApi=makeCalendlyApi,
  makeInventory=makeCalendlyProviderInventory,
  assessDiscovery=assessMissedAppointments,
  reconcile=runCalendlyReconciliation,
  log=console.log
}={}){
  const config=validate(env);
  const crm=makeCrm(config.scope);

  const api=(
    config.applyRecovery ||
    config.associationExecutionEnabled
  )
    ?makeApi({token:env.CALENDLY_API_TOKEN})
    :null;

  let associationExecution=null;

  if(config.associationExecutionEnabled){
    associationExecution=
      await processAssociationCommands(
        crm,{
          fetchProviderResources:
            api.fetchProviderResources
        }
      );
  }

  const result=await reconcile(crm,{
    env,
    now,
    runId:executionId(env),
    applyRecovery:config.applyRecovery,
    persistExceptions:config.persistExceptions,
    fetchProviderResources:
      api?.fetchProviderResources
  });

  let discovery=null;
  let snapshot=null;
  let associationCandidates=null;

  if(config.discoveryEnabled){
    const provider=makeInventory({
      token:env.CALENDLY_API_TOKEN
    });

    const inventory=await provider.discover({now});

    discovery=await assessDiscovery(
      crm,inventory,{
        now,
        runId:result.runId,
        useLandlordReviews:
          config.landlordReviewsEnabled
      }
    );

    if(config.snapshotEnabled){
      snapshot=await publishAppointmentSnapshot(
        crm,inventory,{
          now,
          runId:result.runId
        }
      );
    }


    if(config.associationCandidatesEnabled){
      associationCandidates=
        await publishAssociationCandidates(
          crm,inventory,{
            now,
            runId:result.runId
          }
        );
    }

    if(config.persistExceptions){
      for(const issue of discovery.issues){
        const observed=await observeException(
          crm,issue,{
            runId:result.runId,
            now
          }
        );

        if(observed.changed){
          result.exceptionsObserved++;
        }

        if(observed.created){
          result.exceptionsCreated++;
        }

        if(observed.reopened){
          result.exceptionsReopened++;
        }
      }
    }
  }

  // Only aggregate operational information enters logs.
  // Never log contact details, provider payloads or tokens.
  const summary={
    mode:config.mode,
    scope:config.scope,
    runId:result.runId,
    inspected:result.inspected,
    recoveryCandidates:result.recoveryCandidates,
    recovered:result.recovered,
    recoveryNeedsReview:result.recoveryNeedsReview,
    retryRequired:result.retryRequired,
    failures:result.failures,
    exceptionsObserved:result.exceptionsObserved,
    exceptionsCreated:result.exceptionsCreated,
    exceptionsReopened:result.exceptionsReopened,
    counts:result.counts,
    discovery:discovery?{
      inspected:discovery.inspected,
      excluded:discovery.excluded,
      issueCount:discovery.issues.length,
      landlordReviewsApplied:
        discovery.landlordReviewsApplied || 0,
      from:discovery.from,
      through:discovery.through,
      automaticImport:false
    }:null,
    ...(config.snapshotEnabled?{
      snapshot
    }:{}),
    ...(config.associationCandidatesEnabled?{
      associationCandidates
    }:{}),
    ...(config.associationExecutionEnabled?{
      associationExecution
    }:{}),
    deliveryEnabled:false
  };

  log(
    "PHASE27_CALENDLY_RECONCILIATION",
    JSON.stringify(summary)
  );

  if(result.failures>0 || result.retryRequired>0){
    throw Error("Reconciliation requires retry");
  }

  return summary;
}

if(require.main===module){
  run().catch(()=>{
    console.error(
      "PHASE27_CALENDLY_RECONCILIATION_FAILED"
    );

    process.exitCode=1;
  });
}

module.exports={
  validate,
  executionId,
  run
};
