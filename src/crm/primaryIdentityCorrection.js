"use strict";

const crypto=require("crypto");

const {
  StoreConflict
}=require("./storage");

const {
  serviceCorrectionAvailable
}=require("./identityCorrectionExecution");

const {
  readDependencyRevision
}=require("./dependencyRevision");

const {
  authorize,
  loadContact,
  recordsFor,
  inspectOwnership,
  registryWrites,
  legacyId
}=require("./alternateContactIdentities");

const {
  normalizeAlternateIdentity,
  identityFingerprint
}=require("./alternateIdentityPolicy");

const {
  buildLegacyReleaseMarker
}=require("./canonicalIdentityRelease");

const {
  validateCorrectionOperation
}=require("./identityCorrectionPolicy");

const {
  correctionTransactionEvidence
}=require("./correctionTransactionEvidence");

const fail=(status,message)=>
  Object.assign(Error(message),{status});

async function correctPrimaryIdentity(
  crm,
  contactId,
  input,
  {actor,now=new Date(),env=process.env}={}
){
  authorize(crm,actor);

  // Isolated transaction verification only.
  // MemoryStore and the dedicated managed integration
  // database are supported. Application databases
  // remain protected.

  if(!serviceCorrectionAvailable(crm,{actor,env})){
    throw fail(
      409,
      "Coordinated primary correction is not released"
    );
  }

  const operation=validateCorrectionOperation(
    input
  );

  if(operation.action!=="correct"){
    throw fail(
      409,
      "Primary identity requires a replacement"
    );
  }

  if(!(now instanceof Date) ||
     !Number.isFinite(now.getTime())){
    throw fail(
      400,
      "Invalid correction clock"
    );
  }

  // Capture the revision before inspecting dependencies.
  // The final atomic commit must use this same revision.
  const coordinationOptions=crm.store.dependencyCoordination
    ?{
      expectedDependencyRevision:
        await readDependencyRevision(crm.store)
    }
    :{};

  const row=await loadContact(
    crm,contactId
  );

  if(row.version!==operation.expectedVersion){
    throw fail(
      409,
      "Contact changed; refresh before correcting"
    );
  }

  const records=recordsFor(
    crm,row.value
  );

  const selected=records.find(
    record=>record.id===operation.identityId
  );

  if(!selected ||
     !selected.primary ||
     selected.retiredAt){
    throw fail(
      409,
      "Current primary identity required"
    );
  }

  if(["historical","listing-relay"]
    .includes(selected.purpose)){
    throw fail(
      409,
      "Historical primary identity requires review"
    );
  }

  const suspensionInventory=
    row.value.identitySuspensions;

  if(
    suspensionInventory!==undefined &&
    suspensionInventory!==null &&
    (
      typeof suspensionInventory!=="object" ||
      Array.isArray(suspensionInventory)
    )
  ){
    throw fail(
      409,
      "Identity suspension inventory requires review"
    );
  }

  const nextSuspensions={
    ...(suspensionInventory || {})
  };

  const suspensionCleared=
    Object.hasOwn(
      nextSuspensions,
      selected.type
    );

  if(suspensionCleared){
    const suspension=
      nextSuspensions[selected.type];

    if(!suspension ||
       suspension.identityId!==selected.id ||
       typeof suspension.suspendedAt!=="string" ||
       !Number.isFinite(
         Date.parse(suspension.suspendedAt)
       ) ||
       !/^staff:accounts\.google\.com:[0-9]{6,30}$/
         .test(suspension.suspendedBy || "")){
      throw fail(
        409,
        "Suspended identity requires reconciliation"
      );
    }

    delete nextSuspensions[selected.type];
  }

  const identity=normalizeAlternateIdentity({
    type:selected.type,
    value:operation.value
  });

  const replacementId=identityFingerprint(
    crm.scope,identity
  );

  if(records.some(
    record=>record.id===replacementId
  )){
    throw fail(
      409,
      "Replacement identity already recorded"
    );
  }

  const transactionEvidence=
    await correctionTransactionEvidence(
      crm,contactId,selected,{now,actor,env}
    );

  if(!transactionEvidence.allowed){

    throw fail(
      409,
      "Identity dependencies require reconciliation"
    );
  }

  if(crm.store.dependencyCoordination){

    const early=
      coordinationOptions.expectedDependencyRevision;

    const inspected=
      transactionEvidence.coordinationOptions
        .expectedDependencyRevision;

    if(!early ||
       !inspected ||
       early.version!==inspected.version ||
       early.value.revision!==inspected.value.revision){

      throw fail(
        409,
        "Concurrent identity change; refresh and retry"
      );
    }
  }

  // Incomplete global coverage is permitted only
  // inside the explicitly isolated test boundary.
  // Application database execution remains blocked.

  const timestamp=now.toISOString();

  const ownership=await inspectOwnership(
    crm,selected
  );

  if(ownership.owner!==contactId){
    throw fail(
      409,
      "Primary identity ownership requires review"
    );
  }

  const releases=[
    ...(row.value.releasedLegacyIdentities || [])
  ];

  if(releases.length>=30){
    throw fail(
      409,
      "Legacy release inventory requires review"
    );
  }

  const writes=[];

  const originalKeys=new Set();

  for(const entry of ownership.registry){
    originalKeys.add(entry.id);

    if(entry.row){
      const registered=entry.row.value;

      if(registered.contactId!==contactId ||
         registered.scope!==crm.scope ||
         registered.type!==selected.type ||
         registered.revokedAt ||
         registered.retiredAt ||
         registered.matchingOnly===true){
        throw fail(
          409,
          "Primary registry requires reconciliation"
        );
      }

      writes.push({
        operation:"delete",
        collection:"contactidentities",
        id:entry.id,
        expectedVersion:entry.row.version
      });

    }else{
      writes.push({
        operation:"assertAbsent",
        collection:"contactidentities",
        id:entry.id
      });
    }

    if(legacyId(
      crm.scope,
      entry.representation.value
    )===contactId){
      const marker=buildLegacyReleaseMarker({
        scope:crm.scope,
        contactId,
        identity:entry.representation,
        actor,
        at:timestamp
      });

      if(releases.some(
        existing=>
          existing.identityId===marker.identityId
      )){
        throw fail(
          409,
          "Existing release requires reconciliation"
        );
      }

      releases.push(marker);
    }
  }

  const replacement={
    id:replacementId,
    ...identity,
    purpose:"personal",
    primary:true,
    retiredAt:null,
    addedAt:timestamp,
    addedBy:actor
  };

  const replacementWrites=await registryWrites({
    crm,
    contactId,
    record:replacement,
    actor,
    timestamp,
    primary:true
  });

  if(replacementWrites.some(
    write=>
      write.collection==="contactidentities" &&
      originalKeys.has(write.id)
  )){
    throw fail(
      409,
      "Replacement overlaps original identity"
    );
  }

  writes.push(...replacementWrites);

  const channel=selected.type==="email"
    ?"email":"sms";

  const next={
    ...row.value,
    [selected.type]:replacement.value,
    alternateIdentities:[
      ...records.filter(
        record=>record.id!==selected.id
      ),
      replacement
    ],
    releasedLegacyIdentities:releases,
    identitySuspensions:nextSuspensions,
    identityEpoch:crypto
      .randomBytes(20).toString("hex"),
    consent:{
      ...row.value.consent,
      [channel]:false
    },
    preferredChannel:
      row.value.preferredChannel===channel
        ?"none"
        :row.value.preferredChannel,
    authenticationNotBefore:timestamp,
    updatedAt:timestamp,
    updatedBy:actor
  };

  const auditId=crypto.randomBytes(16)
    .toString("hex");

  writes.push(
    {
      operation:"replace",
      collection:"contacts",
      id:contactId,
      expectedVersion:row.version,
      value:next
    },
    {
      operation:"create",
      collection:"audits",
      id:auditId,
      value:{
        id:auditId,
        scope:crm.scope,
        actor,
        type:"incorrect-primary-identity-corrected",
        entityId:contactId,
        at:timestamp,
        details:{
          identityType:selected.type,
          replacementIdentityId:replacementId,
          ownershipReleased:true,
          identityEpochRotated:true,
          consentReset:true,
          suspensionCleared
        }
      }
    }
  );

  try{
    await crm.store.commit(
      writes,coordinationOptions
    );

  }catch(error){
    if(error instanceof StoreConflict){
      throw fail(
        409,
        "Concurrent identity change; refresh and retry"
      );
    }

    throw error;
  }

  return {
    contactId,
    replacementIdentityId:replacementId,
    ownershipReleased:true,
    identityEpochRotated:true,
    consentReset:true,
    suspensionCleared,
    deliveryEnabled:false
  };
}

module.exports={
  correctPrimaryIdentity
};
