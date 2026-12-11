"use strict";

const crypto=require("crypto");

const COLLECTION="coordination";
const ID="identity-dependency-revision";

const PROTECTED_COLLECTIONS=new Set([
  "contacts",
  "contactidentities",
  "engagements",
  "bookings",
  "tasks",
  "prospect-auth-requests",
  "returnlinks",
  "prospectsessions",
  "appointment-association-commands"
]);

function touchesProtectedDependencies(writes){

  return writes.some(write=>
    PROTECTED_COLLECTIONS.has(
      write.collection
    ) &&
    ["create","replace","delete"].includes(write.operation)
  );
}

function revisionWrite(snapshot){

  const value={
    id:ID,
    schemaVersion:1,
    revision:crypto
      .randomBytes(20)
      .toString("hex"),
    updatedAt:new Date().toISOString()
  };

  return snapshot
    ?{
      operation:"replace",
      collection:COLLECTION,
      id:ID,
      expectedVersion:snapshot.version,
      value
    }
    :{
      operation:"create",
      collection:COLLECTION,
      id:ID,
      value
    };
}

async function readDependencyRevision(store){

  const row=await store.get(
    COLLECTION,ID
  );

  if(row===null){
    return null;
  }

  const value=row.value;

  if(!value ||
     value.id!==ID ||
     value.schemaVersion!==1 ||
     !/^[a-f0-9]{40}$/.test(
       value.revision || ""
     ) ||
     !Number.isFinite(
       Date.parse(value.updatedAt)
     ) ||
     typeof row.version!=="string" ||
     !row.version){

    throw Error(
      "Invalid dependency revision record"
    );
  }

  return row;
}

function sameRevision(left,right){

  if(left===null || right===null){
    return left===right;
  }

  return (
    left.version===right.version &&
    left.value.revision===
      right.value.revision
  );
}

async function prepareCoordinatedWrites(
  store,writes,options,
  StoreConflict
){

  if(writes.some(write=>
    write.collection===COLLECTION &&
    write.id===ID
  )){
    throw Error(
      "Dependency revision is storage-managed"
    );
  }

  const explicit=
    Object.hasOwn(
      options,"expectedDependencyRevision"
    );

  const protectedMutation=
    touchesProtectedDependencies(writes);

  if(!store.dependencyCoordination){

    if(explicit){
      throw Error(
        "Dependency coordination is disabled"
      );
    }

    return writes;
  }

  if(!protectedMutation){

    if(explicit){
      throw Error(
        "Dependency precondition requires protected mutation"
      );
    }

    return writes;
  }

  if(writes.length>=100){
    throw Error(
      "Coordinated batch exceeds atomic write capacity"
    );
  }

  const current=
    await readDependencyRevision(store);

  if(explicit &&
     !sameRevision(
       current,
       options.expectedDependencyRevision
     )){

    throw new StoreConflict(
      "Dependency inventory changed"
    );
  }

  return [
    ...writes,
    revisionWrite(current)
  ];
}

module.exports={
  COLLECTION,
  ID,
  touchesProtectedDependencies,
  readDependencyRevision,
  prepareCoordinatedWrites
};
