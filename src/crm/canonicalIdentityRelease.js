"use strict";

const crypto=require("crypto");

const {
  normalizeIdentity,
  identityId
}=require("./contactIdentityRegistry");

const {
  normalizeAlternateIdentity
}=require("./alternateIdentityPolicy");

const SCOPES=new Set([
  "rental-live",
  "rental-staging"
]);

const fail=(status,message)=>
  Object.assign(Error(message),{status});

const hash=value=>crypto
  .createHash("sha256")
  .update(value)
  .digest("hex")
  .slice(0,40);

function normalized(scope,input){
  if(!SCOPES.has(scope) ||
     !["email","phone"].includes(
       input?.type
     )){
    throw fail(
      400,
      "Invalid canonical identity reference"
    );
  }

  return normalizeIdentity(input);
}

function legacyContactId(scope,input){
  const identity=normalized(
    scope,input
  );

  return "c_"+hash(
    scope+"|"+identity.value
  );
}

function releasedIdentityContactId(scope,input){
  const identity=normalized(
    scope,input
  );

  return "c_"+hash(JSON.stringify([
    "released-legacy-identity-v1",
    scope,
    identity.type,
    normalizeAlternateIdentity(identity).value
  ]));
}

function validTimestamp(value){
  const time=Date.parse(value);

  return typeof value==="string" &&
    Number.isFinite(time) &&
    new Date(time).toISOString()===value;
}

function buildLegacyReleaseMarker({
  scope,
  contactId,
  identity:input,
  actor,
  at
}={}){
  const identity=normalized(
    scope,input
  );

  if(
    contactId!==legacyContactId(
      scope,identity
    ) ||
    !/^staff:accounts\.google\.com:[0-9]{6,30}$/
      .test(actor || "") ||
    !validTimestamp(at)
  ){
    throw fail(
      400,
      "Invalid legacy identity release"
    );
  }

  return {
    schemaVersion:1,
    identityId:identityId(
      scope,identity
    ),
    identityType:identity.type,
    releasedAt:at,
    releasedBy:actor
  };
}

function matches(type,value,expected){
  if(typeof value!=="string" ||
     !value.trim()){
    return false;
  }

  try{
    return normalizeAlternateIdentity({
      type,value
    }).value===
      normalizeAlternateIdentity({
        type,value:expected
      }).value;
  }catch(_){
    return false;
  }
}

async function inspectLegacyReleaseEvidence(
  crm,input
){
  const identity=normalized(
    crm?.scope,input
  );

  if(!crm.store){
    throw fail(
      400,
      "Identity storage unavailable"
    );
  }

  const previousContactId=legacyContactId(
    crm.scope,identity
  );

  const row=await crm.store.get(
    "contacts",previousContactId
  );

  if(!row){
    return {released:false};
  }

  const contact=row.value;

  if(contact.id!==previousContactId ||
     contact.archivedAt ||
     (contact.scope &&
      contact.scope!==crm.scope)){
    throw fail(
      409,
      "Legacy contact requires reconciliation"
    );
  }

  const releases=
    contact.releasedLegacyIdentities ?? [];

  if(!Array.isArray(releases) ||
     releases.length>30){
    throw fail(
      409,
      "Legacy release inventory requires review"
    );
  }

  const id=identityId(
    crm.scope,identity
  );

  const matchingMarkers=releases.filter(
    marker=>marker.identityId===id
  );

  const currentMatches=matches(
    identity.type,
    contact[identity.type],
    identity.value
  );

  if(!matchingMarkers.length){
    if(currentMatches){
      return {released:false};
    }

    throw fail(
      409,
      "Legacy identity requires review"
    );
  }

  if(matchingMarkers.length!==1 ||
     currentMatches){
    throw fail(
      409,
      "Conflicting legacy release state"
    );
  }

  const marker=matchingMarkers[0];

  if(marker.schemaVersion!==1 ||
     marker.identityType!==identity.type ||
     !validTimestamp(marker.releasedAt) ||
     !/^staff:accounts\.google\.com:[0-9]{6,30}$/
       .test(marker.releasedBy || "")){
    throw fail(
      409,
      "Legacy release marker requires review"
    );
  }

  const alternatives=
    contact.alternateIdentities ?? [];

  if(!Array.isArray(alternatives) ||
     alternatives.some(record=>
       record.type===identity.type &&
       matches(
         identity.type,
         record.value,
         identity.value
       )
     )){
    throw fail(
      409,
      "Alternate identity ownership requires review"
    );
  }

  return {
    released:true,
    previousContactId,
    allocationId:releasedIdentityContactId(
      crm.scope,identity
    )
  };
}

// Allocation still requires an unclaimed registry key.
// Historical release evidence alone cannot authorize it.
async function inspectLegacyIdentityRelease(crm,input){
  const evidence=await inspectLegacyReleaseEvidence(
    crm,input
  );

  if(!evidence.released){
    return evidence;
  }

  const registered=await crm.store.get(
    "contactidentities",
    identityId(crm.scope,input)
  );

  if(registered){
    throw fail(
      409,
      "Registry ownership requires reconciliation"
    );
  }

  return evidence;
}

module.exports={
  legacyContactId,
  releasedIdentityContactId,
  buildLegacyReleaseMarker,
  inspectLegacyIdentityRelease,
  inspectLegacyReleaseEvidence
};
