"use strict";

const {
  readDependencyRevision
}=require("./dependencyRevision");

const {
  inspectIdentityDependencyRecords
}=require("./identityCorrectionDependencies");

const INCOMPLETE_CODES=new Set([
  "COLLECTION_UNAVAILABLE",
  "COLLECTION_COVERAGE_INCOMPLETE"
]);

function observation(code){

  return {
    code,
    resolutionAction:"refresh-dependency-review"
  };
}

function sameRevision(before,after){

  return Boolean(
    before &&
    after &&
    before.version===after.version &&
    before.value.revision===after.value.revision
  );
}

async function inspectCoordinatedIdentityEvidence(
  crm,
  contactId,
  identity,
  {now=new Date()}={}
){

  const enabled=Boolean(
    crm?.store?.dependencyCoordination===true &&
    crm?.store?.authenticationGenerationCoordination===true
  );

  const observations=[];

  let before=null;
  let after=null;
  let revisionAvailable=false;

  if(enabled){

    try{

      before=await readDependencyRevision(
        crm.store
      );

      revisionAvailable=true;

    }catch(_){

      observations.push(observation(
        "DEPENDENCY_REVISION_UNAVAILABLE"
      ));
    }

  }else{

    observations.push(observation(
      "COORDINATION_UNAVAILABLE"
    ));
  }

  const evidence=
    await inspectIdentityDependencyRecords(
      crm,contactId,identity,{now}
    );

  if(enabled && revisionAvailable){

    try{

      after=await readDependencyRevision(
        crm.store
      );

    }catch(_){

      revisionAvailable=false;

      observations.push(observation(
        "DEPENDENCY_REVISION_UNAVAILABLE"
      ));
    }
  }

  const stable=Boolean(
    enabled &&
    revisionAvailable &&
    sameRevision(before,after)
  );

  if(enabled && revisionAvailable && !stable){

    observations.push(observation(
      !before && !after
        ?"DEPENDENCY_REVISION_UNINITIALIZED"
        :"DEPENDENCY_REVISION_CHANGED"
    ));
  }

  const localInventoryComplete=
    !evidence.observations.some(item=>
      INCOMPLETE_CODES.has(item.code)
    );

  return {
    ...evidence,

    // Local evidence alone cannot certify
    // external operational coverage.
    coverageComplete:false,

    observations:[
      ...evidence.observations,
      ...observations
    ],

    coordination:{
      enabled,
      stable,
      localInventoryComplete,

      expectedDependencyRevision:
        stable && localInventoryComplete
          ?before
          :null
    }
  };
}

module.exports={
  inspectCoordinatedIdentityEvidence
};
