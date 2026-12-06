"use strict";

const crypto=require("crypto");

const {
  assessCalendlyReconciliation
}=require("./calendlyReconciliation");

const {
  recoverVerifiedBooking
}=require("./calendlyVerifiedRecovery");

const {
  observeException
}=require("./calendlyExceptions");

const DATABASES={
  "rental-staging":"rental-email-staging",
  "rental-live":"rental-leads-prod"
};

function authorize(crm,env,applyRecovery){
  if(!crm?.store ||
     !DATABASES[crm.scope] ||
     crm.store.databaseId!==DATABASES[crm.scope] ||
     env.CRM_SCOPE!==crm.scope ||
     env.CRM_DATABASE!==DATABASES[crm.scope] ||
     env.GOOGLE_CLOUD_PROJECT!=="altruistic-platform" ||
     env.CRM_BACKEND!=="firestore" ||
     env.CRM_DELIVERY_MODE!=="disabled" ||
     env.CRM_PRODUCTION_EMAIL_ENABLED!=="false" ||
     env.PHASE27_CALENDLY_RECONCILIATION_ENABLED!=="true" ||
     env.FIRESTORE_EMULATOR_HOST){
    throw Object.assign(
      Error("Reconciliation runner not authorized"),
      {status:403}
    );
  }

  if(crm.scope==="rental-live" &&
     env.PHASE27_CALENDLY_RECONCILIATION_LIVE_ENABLED!=="true"){
    throw Object.assign(
      Error("Live reconciliation not authorized"),
      {status:403}
    );
  }

  if(applyRecovery &&
     (
       env.PHASE27_CALENDLY_RECOVERY_ENABLED!=="true" ||
       (
         crm.scope==="rental-live" &&
         env.PHASE27_CALENDLY_RECOVERY_LIVE_ENABLED!=="true"
       )
     )){
    throw Object.assign(
      Error("Automatic recovery not authorized"),
      {status:403}
    );
  }
}

async function inventory(crm,collection,limit){
  const records=await crm.store.list(
    collection,limit+1
  );

  if(records.length>limit){
    throw Error(
      "Incomplete reconciliation inventory: "+collection
    );
  }

  return records;
}

async function runCalendlyReconciliation(
  crm,{
    env={},
    now=new Date(),
    runId=crypto.randomUUID(),
    fetchProviderResources,
    applyRecovery=false,
    persistExceptions=false,
    limit=1000
  }={}
){
  authorize(crm,env,applyRecovery);

  if(!Number.isInteger(limit) ||
     limit<1 || limit>1000 ||
     typeof applyRecovery!=="boolean" ||
     typeof persistExceptions!=="boolean" ||
     !(now instanceof Date) ||
     !Number.isFinite(now.getTime()) ||
     !/^[A-Za-z0-9_-]{12,100}$/.test(runId) ||
     (
       applyRecovery &&
       typeof fetchProviderResources!=="function"
     )){
    throw Error("Invalid reconciliation runner configuration");
  }

  if(persistExceptions &&
     env.PHASE27_CALENDLY_EXCEPTIONS_ENABLED!=="true"){
    throw Object.assign(
      Error("Exception persistence not authorized"),
      {status:403}
    );
  }

  async function assess(){
    const [bookings,engagements,contacts]=
      await Promise.all([
        inventory(crm,"bookings",limit),
        inventory(crm,"engagements",limit),
        inventory(crm,"contacts",limit)
      ]);

    return assessCalendlyReconciliation({
      bookings,
      engagements,
      contacts,
      scope:crm.scope,
      now,
      complete:true
    });
  }

  const initial=await assess();

  const result={
    runId,
    scope:crm.scope,
    inspected:initial.inspected,
    recoveryCandidates:initial.recoveryCandidates,
    recovered:0,
    recoveryUnchanged:0,
    recoveryNeedsReview:0,
    retryRequired:0,
    failures:0,
    exceptionsObserved:0,
    exceptionsCreated:0,
    exceptionsReopened:0,
    automaticResolution:false,
    deliveryEnabled:false
  };

  const recoveryIssues=[];

  if(applyRecovery){
    for(const record of initial.records){

      if(record.action!==
         "verify-provider-before-recovery"){
        continue;
      }

      try{
        const recovery=await recoverVerifiedBooking(
          crm,record.bookingId,{
            env,
            now,
            fetchProviderResources
          }
        );

        if(recovery.status==="recovered"){
          result.recovered++;

        }else if(recovery.status==="unchanged"){
          result.recoveryUnchanged++;

        }else{
          const retry=recovery.status==="retry-required";

          if(retry){
            result.retryRequired++;
          }else{
            result.recoveryNeedsReview++;
          }

          recoveryIssues.push({
            bookingId:record.bookingId,
            engagementId:record.engagementId,
            propertyId:record.propertyId,
            classification:recovery.reason ||
              "provider-recovery-incomplete",
            action:retry
              ?"verify-provider-before-recovery"
              :"staff-review"
          });
        }
      }catch(_){
        result.failures++;

        recoveryIssues.push({
          bookingId:record.bookingId,
          engagementId:record.engagementId,
          propertyId:record.propertyId,
          classification:"recovery-worker-failure",
          action:"staff-review"
        });
      }
    }
  }

  // Reassess after recovery so successful repairs do not
  // generate unnecessary new exceptions.
  const final=applyRecovery
    ?await assess()
    :initial;

  const recoveryIssueBookings=new Set(
    recoveryIssues.map(i=>i.bookingId)
  );

  const issues=[
    ...final.records.filter(
      r=>r.action!=="none" &&
        !(
          r.action==="verify-provider-before-recovery" &&
          recoveryIssueBookings.has(r.bookingId)
        )
    ),
    ...final.engagementIssues,
    ...recoveryIssues
  ];

  result.counts=final.counts;
  result.issues=issues;

  if(persistExceptions){
    for(const issue of issues){
      const observed=await observeException(
        crm,issue,{runId,now}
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

  return result;
}

module.exports={
  runCalendlyReconciliation
};
