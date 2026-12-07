"use strict";

const {
  makeStore
}=require("../src/crm/storage");

const {
  EXPIRING_COLLECTIONS,
  migrateRetentionPage,
  cleanupExpiredAuthRequests
}=require("../src/crm/prospectRetentionMaintenance");

const env=process.env;

async function main(){

  const scope=env.CRM_SCOPE;

  const staging=
    scope==="rental-staging" &&
    env.CRM_DATABASE==="rental-email-staging";

  const live=
    scope==="rental-live" &&
    env.CRM_DATABASE==="rental-leads-prod";

  const mode=
    env.PHASE28_RETENTION_MODE || "inventory";

  const apply=
    env.PHASE28_RETENTION_APPLY==="true";

  if((!staging && !live) ||
     env.GOOGLE_CLOUD_PROJECT!=="altruistic-platform" ||
     env.CRM_BACKEND!=="firestore" ||
     env.FIRESTORE_EMULATOR_HOST ||
     env.CRM_DELIVERY_MODE!=="disabled" ||
     env.CRM_PRODUCTION_EMAIL_ENABLED!=="false" ||
     env.RESEND_API_KEY ||
     env.PROSPECT_AUTH_RESEND_API_KEY ||
     env.CRM_REAL_INTAKE_ENABLED==="true" ||
     env.CRM_PUBLIC_INTAKE_ENABLED==="true" ||
     env.CRM_STAFF_ENABLED==="true" ||
     env.CRM_REAL_STAFF_ENABLED==="true"){

    throw Error("Retention execution environment unavailable");

  }

  if(!["inventory","migrate","cleanup"].includes(mode)){

    throw Error("Unknown retention maintenance mode");

  }

  if(live &&
     env.PHASE28_RETENTION_LIVE_ENABLED!=="true"){

    throw Error("Live retention maintenance disabled");

  }

  if(mode==="inventory" && apply){

    throw Error("Inventory mode cannot apply changes");

  }

  if(apply &&
     env.PHASE28_RETENTION_CONFIRMED!==
       "APPROVED_RETENTION_MAINTENANCE"){

    throw Error("Retention mutation requires confirmation");

  }

  const store=makeStore(env);

  if(!store){
    throw Error("Retention storage unavailable");
  }

  if(mode==="cleanup"){

    const result=await cleanupExpiredAuthRequests(
      store,scope,{apply,limit:100}
    );

    console.log(
      "PROSPECT_RETENTION_CLEANUP",
      JSON.stringify(result)
    );

    if(result.invalid ||
       result.conflicts ||
       result.limitReached){

      process.exitCode=2;

    }

    return;

  }

  // Bound each invocation to 1000 records per
  // collection. Larger inventories require an
  // explicitly reviewed continuation procedure.
  for(const collection of EXPIRING_COLLECTIONS){

    let pageToken="";

    let complete=false;

    for(let page=0;page<10;page++){

      const result=await migrateRetentionPage(
        store,scope,{
          collection,
          pageToken,
          pageSize:100,
          apply
        }
      );

      const {
        nextPageToken,
        ...safeReport
      }=result;

      console.log(
        "PROSPECT_RETENTION_MIGRATION",
        JSON.stringify(safeReport)
      );

      if(result.invalid || result.conflicts){

        process.exitCode=2;

      }

      if(result.complete){

        complete=true;
        break;

      }

      pageToken=nextPageToken;

    }

    if(!complete){

      console.log(
        "RETENTION_INVENTORY_LIMIT_REACHED",
        collection
      );

      process.exitCode=2;

    }

  }

}

main().catch(()=>{

  // Never log raw documents, email addresses,
  // tokens, response bodies or provider errors.
  console.error(
    "PROSPECT_RETENTION_MAINTENANCE_FAILED"
  );

  process.exitCode=1;

});
