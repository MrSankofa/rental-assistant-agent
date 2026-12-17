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
  legacyId,
  inspectOwnership,
  recordsFor,
  registryWrites
}=require("./alternateContactIdentities");

const {
  normalizeAlternateIdentity,
  identityFingerprint
}=require("./alternateIdentityPolicy");

const {
  validateCorrectionOperation
}=require("./identityCorrectionPolicy");

const {
  correctionTransactionEvidence
}=require("./correctionTransactionEvidence");

const fail=(status,message)=>
  Object.assign(Error(message),{status});

async function correctUnusedAlternateIdentity(
  crm,
  contactId,
  input,
  {actor,now=new Date(),env=process.env}={}
){
  authorize(crm,actor);

  // Only isolated fictional transaction verification.
  // The dedicated integration database is supported;
  // deployed staging and production remain blocked.

  if(!serviceCorrectionAvailable(crm,{actor,env})){
    throw fail(
      409,
      "Coordinated identity correction is not released"
    );
  }

  const operation=validateCorrectionOperation(
    input
  );

  if(!(now instanceof Date) ||
     !Number.isFinite(now.getTime())){
    throw fail(400,"Invalid correction clock");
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

  if(!selected || selected.retiredAt){
    throw fail(409,"Identity unavailable");
  }

  if(selected.primary){
    throw fail(
      409,
      "Use coordinated primary identity correction"
    );
  }

  if(!["personal","alternate"]
    .includes(selected.purpose)){
    throw fail(
      409,
      "Historical identity requires review"
    );
  }

  if(!selected.addedAt ||
     !/^staff:accounts\.google\.com:[0-9]{6,30}$/
       .test(selected.addedBy || "")){
    throw fail(
      409,
      "Identity creation history requires review"
    );
  }

  const ownership=await inspectOwnership(
    crm,selected
  );

  if(ownership.owner!==contactId){
    throw fail(
      409,
      "Identity ownership requires reconciliation"
    );
  }

  const oldKeys=new Set();

  const writes=[];

  for(const entry of ownership.registry){
    const registry=entry.row?.value;

    if(!registry ||
       registry.id!==entry.id ||
       registry.scope!==crm.scope ||
       registry.contactId!==contactId ||
       registry.type!==selected.type ||
       registry.revokedAt ||
       registry.retiredAt ||
       registry.matchingOnly!==true){
      throw fail(
        409,
        "Identity registry requires reconciliation"
      );
    }

    // A canonical legacy contact key cannot be released
    // as if it were an independent alternate identity.

    if(legacyId(
      crm.scope,
      entry.representation.value
    )===contactId){
      throw fail(
        409,
        "Canonical legacy identity requires review"
      );
    }

    oldKeys.add(entry.id);

    writes.push({
      operation:"delete",
      collection:"contactidentities",
      id:entry.id,
      expectedVersion:entry.row.version
    });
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

  // Global coverage is not bypassed for application
  // databases. This exception is limited to explicitly
  // isolated transaction verification.

  const timestamp=now.toISOString();

  const nextRecords=records.filter(
    record=>record.id!==selected.id
  );

  let replacement=null;

  if(operation.action==="correct"){
    const identity=normalizeAlternateIdentity({
      type:selected.type,
      value:operation.value
    });

    const id=identityFingerprint(
      crm.scope,identity
    );

    if(id===selected.id){
      throw fail(
        409,
        "Replacement identity is unchanged"
      );
    }

    if(nextRecords.some(
      record=>record.id===id
    )){
      throw fail(
        409,
        "Replacement identity already exists"
      );
    }

    replacement={
      id,
      ...identity,
      purpose:selected.purpose,
      primary:false,
      retiredAt:null,
      addedAt:timestamp,
      addedBy:actor
    };

    const replacementWrites=
      await registryWrites({
        crm,
        contactId,
        record:replacement,
        actor,
        timestamp,
        primary:false
      });

    if(replacementWrites.some(
      write=>
        write.collection==="contactidentities" &&
        oldKeys.has(write.id)
    )){
      throw fail(
        409,
        "Replacement identity overlaps original identity"
      );
    }

    writes.push(...replacementWrites);

    nextRecords.push(replacement);
  }

  const auditId=crypto.randomBytes(16)
    .toString("hex");

  writes.push({
    operation:"replace",
    collection:"contacts",
    id:contactId,
    expectedVersion:row.version,
    value:{
      ...row.value,
      alternateIdentities:nextRecords,
      updatedAt:timestamp,
      updatedBy:actor
    }
  });

  writes.push({
    operation:"create",
    collection:"audits",
    id:auditId,
    value:{
      id:auditId,
      scope:crm.scope,
      actor,
      entityId:contactId,
      type:replacement
        ?"incorrect-contact-identity-corrected"
        :"incorrect-contact-identity-removed",
      at:timestamp,
      details:{
        identityType:selected.type,
        replacementIdentityId:replacement?.id || null,
        ownershipReleased:true
      }
    }
  });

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
    action:operation.action,
    replacementIdentityId:replacement?.id || null,
    ownershipReleased:true,
    deliveryEnabled:false
  };
}

module.exports={
  correctUnusedAlternateIdentity
};
