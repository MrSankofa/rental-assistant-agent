"use strict";

// This policy evaluates trusted server-derived evidence.
// It must never consume authorization booleans supplied
// directly by a prospect or staff HTTP request.

const DATABASES=Object.freeze({
  "rental-staging":"rental-email-staging",
  "rental-live":"rental-leads-prod"
});

const REQUIREMENTS=Object.freeze([
  ["managedFirestore","MANAGED_STORAGE_REQUIRED"],
  ["dependencyCoordination","DEPENDENCY_COORDINATION_REQUIRED"],
  ["authenticationGenerationCoordination","AUTH_COORDINATION_REQUIRED"],
  ["correctionEnabled","CORRECTION_DISABLED"],
  ["storageAcceptanceVerified","STORAGE_ACCEPTANCE_REQUIRED"],
  ["writerCoverageVerified","WRITER_COVERAGE_REQUIRED"],
  ["dependencyCoverageVerified","DEPENDENCY_COVERAGE_REQUIRED"],
  ["providerCoverageVerified","PROVIDER_COVERAGE_REQUIRED"],
  ["deliveryCoverageVerified","DELIVERY_COVERAGE_REQUIRED"],
  ["actorVerified","VERIFIED_ACTOR_REQUIRED"]
]);

function evaluateCorrectionAuthorization(context){

  if(!context ||
     typeof context!=="object" ||
     Array.isArray(context)){

    return {
      allowed:false,
      blockers:["AUTHORIZATION_CONTEXT_REQUIRED"]
    };
  }

  const blockers=[];

  if(context.projectId!=="altruistic-platform"){
    blockers.push("PROJECT_MISMATCH");
  }

  if(!Object.hasOwn(DATABASES,context.scope)){
    blockers.push("UNSUPPORTED_SCOPE");

  }else if(
    context.databaseId!==DATABASES[context.scope]
  ){
    blockers.push("DATABASE_SCOPE_MISMATCH");
  }

  for(const [field,code] of REQUIREMENTS){
    if(context[field]!==true){
      blockers.push(code);
    }
  }

  if(context.scope==="rental-live" &&
     context.liveCorrectionEnabled!==true){

    blockers.push("LIVE_CORRECTION_DISABLED");
  }

  return {
    allowed:blockers.length===0,
    blockers
  };
}

module.exports={
  evaluateCorrectionAuthorization
};
