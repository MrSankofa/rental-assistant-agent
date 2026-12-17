"use strict";

const {
  MemoryStore
}=require("./storage");

const {
  serviceCorrectionAvailable,
  applicationCorrectionAvailable
}=require("./identityCorrectionExecution");

const {
  authorize,
  loadContact,
  recordsFor
}=require("./alternateContactIdentities");

const {
  assessIdentityCorrection,
  validateCorrectionOperation
}=require("./identityCorrectionPolicy");

const {
  inspectIdentityDependencyRecords
}=require("./identityCorrectionDependencies");

const {
  identitySuspended
}=require("./contactIdentitySuspension");

const {
  correctPrimaryIdentity
}=require("./primaryIdentityCorrection");

const {
  correctUnusedAlternateIdentity
}=require("./alternateIdentityCorrection");

const {
  correctionTransactionEvidence
}=require("./correctionTransactionEvidence");

const fail=(status,message)=>
  Object.assign(Error(message),{status});

function isolatedExecutionAvailable(crm){
  return (
    crm?.scope==="rental-staging" &&
    crm.store instanceof MemoryStore
  );
}

async function selectedIdentity(
  crm,contactId,identityId
){
  const row=await loadContact(
    crm,contactId
  );

  const identity=recordsFor(
    crm,row.value
  ).find(record=>
    record.id===identityId
  );

  if(!identity){
    throw fail(
      404,
      "Contact identity not found"
    );
  }

  return {row,identity};
}

async function inspectIdentityCorrection(
  crm,contactId,input,
  {actor,now=new Date(),env=process.env}={}
){
  authorize(crm,actor);

  if(!input ||
     typeof input!=="object" ||
     Array.isArray(input) ||
     !["correct","delete-incorrect"]
       .includes(input.action) ||
     !/^ci_[a-f0-9]{40}$/
       .test(input.identityId || "") ||
     Object.keys(input).some(
       key=>!["action","identityId"].includes(key)
     )){
    throw fail(
      400,
      "Valid identity correction inspection required"
    );
  }

  const {row,identity}=
    await selectedIdentity(
      crm,contactId,input.identityId
    );

  const evidence=
    await inspectIdentityDependencyRecords(
      crm,contactId,identity,{now}
    );

  const application=
    applicationCorrectionAvailable(crm,{actor,env});

  if(application){

    const current=await correctionTransactionEvidence(
      crm,contactId,identity,{now,actor,env}
    );

    // Application authorization is independently required.
    // Local inventory alone never establishes coverage.
    evidence.coverageComplete=current.allowed===true;

    if(current.allowed){
      evidence.observations=evidence.observations.filter(
        item=>item.code!=="EXECUTION_COVERAGE_NOT_ESTABLISHED"
      );
    }
  }

  const assessment=assessIdentityCorrection({
    identity,
    action:input.action,
    evidence
  });

  return {
    contactId,
    version:row.version,
    action:input.action,

    identity:{
      id:identity.id,
      type:identity.type,
      value:identity.value,
      primary:identity.primary,
      purpose:identity.purpose,
      retiredAt:identity.retiredAt || null,
      suspended:
        identity.primary===true &&
        identitySuspended(
          row.value,identity.type
        )
    },

    dependencies:{
      coverageComplete:
        evidence.coverageComplete===true,

      ownershipConflict:
        evidence.ownershipConflict===true,

      activeAuthentication:
        evidence.activeAuthentication===true,

      unresolvedDelivery:
        evidence.unresolvedDelivery===true,

      activeAppointmentDependency:
        evidence.activeAppointmentDependency===true,

      historicalUsage:
        evidence.historicalUsage===true
    },

    blockers:assessment.blockers,

    observations:evidence.observations.map(
      observation=>({
        code:observation.code,
        collection:observation.collection || null,
        recordId:observation.recordId || null,
        resolutionAction:
          observation.resolutionAction ||
          "refresh-dependency-review"
      })
    ),

    execution:{
      isolatedTestEnabled:
        isolatedExecutionAvailable(crm),
      firestoreEnabled:application,
      productionEnabled:
        application && crm.scope==="rental-live"
    }
  };
}

async function executeIdentityCorrection(
  crm,contactId,input,
  {actor,now=new Date(),env=process.env}={}
){
  authorize(crm,actor);

  const operation=
    validateCorrectionOperation(input);

  // Do not expose destructive execution against
  // Firestore until its writer coordination and
  // dependency coverage are established.

  if(!serviceCorrectionAvailable(crm,{actor,env})){
    throw fail(
      409,
      "Coordinated identity correction is not released for this database"
    );
  }

  const {row,identity}=
    await selectedIdentity(
      crm,contactId,operation.identityId
    );

  if(row.version!==operation.expectedVersion){
    throw fail(
      409,
      "Contact changed; refresh identity inspection"
    );
  }

  if(identity.primary){
    if(operation.action!=="correct"){
      throw fail(
        409,
        "Correct primary identity with a replacement"
      );
    }

    return correctPrimaryIdentity(
      crm,contactId,input,{actor,now,env}
    );
  }

  return correctUnusedAlternateIdentity(
    crm,contactId,input,{actor,now,env}
  );
}

module.exports={
  inspectIdentityCorrection,
  executeIdentityCorrection,
  isolatedExecutionAvailable
};
