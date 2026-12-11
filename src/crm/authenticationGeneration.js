"use strict";

const crypto=require("crypto");

const COLLECTION=
  "authentication-generations";

const SCOPES=new Set([
  "rental-staging",
  "rental-live"
]);

function authenticationGenerationId(
  scope,input
){

  if(!SCOPES.has(scope) ||
     typeof input!=="string"){

    throw Error(
      "Invalid authentication identity"
    );
  }

  const email=input
    .trim()
    .toLowerCase();

  if(email.length>254 ||
     !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/
       .test(email)){

    throw Error(
      "Invalid authentication identity"
    );
  }

  return "ag_"+crypto
    .createHash("sha256")
    .update(JSON.stringify([
      "authentication-generation-v1",
      scope,
      email
    ]))
    .digest("hex");
}

async function readAuthenticationGeneration(
  crm,email
){

  if(!crm?.store){

    throw Error(
      "Authentication storage unavailable"
    );
  }

  const id=
    authenticationGenerationId(
      crm.scope,email
    );

  const row=await crm.store.get(
    COLLECTION,id
  );

  if(row===null){

    return {
      id,
      generation:null,
      version:null
    };
  }

  const value=row.value;

  if(!value ||
     value.id!==id ||
     value.scope!==crm.scope ||
     value.schemaVersion!==1 ||
     !/^[a-f0-9]{40}$/
       .test(value.generation || "") ||
     typeof value.updatedAt!=="string" ||
     !Number.isFinite(
       Date.parse(value.updatedAt)
     ) ||
     typeof row.version!=="string" ||
     !row.version){

    throw Error(
      "Invalid authentication generation"
    );
  }

  return {
    id,
    generation:value.generation,
    version:row.version
  };
}

async function prepareAuthenticationGenerationRotation(
  crm,email
){

  const current=
    await readAuthenticationGeneration(
      crm,email
    );

  const value={
    id:current.id,
    scope:crm.scope,
    schemaVersion:1,
    generation:crypto
      .randomBytes(20)
      .toString("hex"),
    updatedAt:new Date().toISOString()
  };

  if(current.version===null){

    return {
      operation:"create",
      collection:COLLECTION,
      id:current.id,
      value
    };
  }

  return {
    operation:"replace",
    collection:COLLECTION,
    id:current.id,
    expectedVersion:current.version,
    value
  };
}

function validSnapshot(snapshot){

  if(!snapshot ||
     typeof snapshot!=="object" ||
     !/^ag_[a-f0-9]{64}$/
       .test(snapshot.id || "")){

    return false;
  }

  if(snapshot.generation===null){

    return snapshot.version===null;
  }

  return (
    typeof snapshot.generation==="string" &&
    /^[a-f0-9]{40}$/
      .test(snapshot.generation) &&
    typeof snapshot.version==="string" &&
    Boolean(snapshot.version)
  );
}

function authenticationGenerationMatches(
  expected,current
){

  return (
    validSnapshot(expected) &&
    validSnapshot(current) &&
    expected.id===current.id &&
    expected.generation===current.generation &&
    expected.version===current.version
  );
}

module.exports={
  COLLECTION,
  authenticationGenerationId,
  readAuthenticationGeneration,
  prepareAuthenticationGenerationRotation,
  authenticationGenerationMatches
};
