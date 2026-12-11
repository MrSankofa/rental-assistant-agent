"use strict";

const {
  COLLECTION,
  readAuthenticationGeneration,
  authenticationGenerationMatches
}=require("./authenticationGeneration");

async function prepareAuthenticationGenerationGuard(
  store,writes,options,StoreConflict
){

  if(!Object.hasOwn(
    options,"authenticationGenerationGuard"
  )){

    return writes;
  }

  if(!store.authenticationGenerationCoordination){

    throw Error(
      "Authentication generation coordination is disabled"
    );
  }

  const guard=
    options.authenticationGenerationGuard;

  if(!guard ||
     typeof guard.email!=="string" ||
     !guard.expected){

    throw new StoreConflict(
      "Invalid authentication generation precondition"
    );
  }

  const current=
    await readAuthenticationGeneration(
      {
        scope:store.scope,
        store
      },
      guard.email
    );

  if(!authenticationGenerationMatches(
    guard.expected,current
  )){

    throw new StoreConflict(
      "Authentication generation changed"
    );
  }

  if(writes.some(write=>
    write.collection===COLLECTION &&
    write.id===current.id
  )){

    throw Error(
      "Authentication generation mutation conflicts with precondition"
    );
  }

  if(current.version===null){

    return [
      ...writes,
      {
        operation:"assertAbsent",
        collection:COLLECTION,
        id:current.id
      }
    ];
  }

  return [
    ...writes,
    {
      operation:"assertVersion",
      collection:COLLECTION,
      id:current.id,
      expectedVersion:current.version
    }
  ];
}

module.exports={
  prepareAuthenticationGenerationGuard
};
