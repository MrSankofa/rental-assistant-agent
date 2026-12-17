"use strict";

const {
  MemoryStore
}=require("./storage");

const {
  isolatedCorrectionAvailable,
  applicationCorrectionAvailable,
  serviceCorrectionAvailable
}=require("./identityCorrectionExecution");

const {
  inspectIdentityDependencyRecords
}=require("./identityCorrectionDependencies");

const {
  inspectCoordinatedIdentityEvidence
}=require("./coordinatedIdentityEvidence");

function dependenciesClear(evidence){

  return Boolean(
    evidence.ownershipConflict===false &&
    evidence.activeAuthentication===false &&
    evidence.unresolvedDelivery===false &&
    evidence.activeAppointmentDependency===false &&
    evidence.historicalUsage===false &&

    evidence.observations.every(
      item=>item.code===
        "EXECUTION_COVERAGE_NOT_ESTABLISHED"
    )
  );
}

async function correctionTransactionEvidence(
  crm,contactId,identity,{now=new Date(),actor,env=process.env}={}
){

  const application=
    applicationCorrectionAvailable(crm,{actor,env});

  if(!serviceCorrectionAvailable(crm,{actor,env})){

    return {
      allowed:false,
      coordinationOptions:{}
    };
  }

  const dependency=
    crm.store.dependencyCoordination===true;

  const authentication=
    crm.store.authenticationGenerationCoordination===true;

  if(dependency && authentication){

    const evidence=
      await inspectCoordinatedIdentityEvidence(
        crm,contactId,identity,{now}
      );

    const allowed=Boolean(
      evidence.coordination.stable &&
      evidence.coordination.localInventoryComplete &&
      evidence.coordination.expectedDependencyRevision &&
      dependenciesClear(evidence) &&
      (
        !application ||
        applicationCorrectionAvailable(crm,{actor,env})
      )
    );

    return {
      allowed,

      coordinationOptions:allowed
        ?{
          expectedDependencyRevision:
            evidence.coordination
              .expectedDependencyRevision
        }
        :{}
    };
  }

  // Preserve only the existing isolated
  // uncoordinated memory-test boundary.

  if(!dependency &&
     !authentication &&
     crm.store instanceof MemoryStore){

    const evidence=
      await inspectIdentityDependencyRecords(
        crm,contactId,identity,{now}
      );

    return {
      allowed:dependenciesClear(evidence),
      coordinationOptions:{}
    };
  }

  return {
    allowed:false,
    coordinationOptions:{}
  };
}

module.exports={
  correctionTransactionEvidence
};
