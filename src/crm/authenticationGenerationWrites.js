"use strict";

const {
  COLLECTION,
  prepareAuthenticationGenerationRotation
}=require("./authenticationGeneration");

function normalizedEmail(contact){

  const value=contact?.email;

  if(value===undefined ||
     value===null ||
     value===""){

    return null;
  }

  if(typeof value!=="string"){

    throw Error(
      "Invalid contact authentication identity"
    );
  }

  const normalized=value
    .trim()
    .toLowerCase();

  return normalized || null;
}

function affectedEmails(before,after){

  const previous=normalizedEmail(before);
  const next=normalizedEmail(after);

  const changed=
    !before ||
    !after ||
    previous!==next ||
    (before.identityEpoch || null)!==
      (after.identityEpoch || null) ||
    (before.authenticationNotBefore || null)!==
      (after.authenticationNotBefore || null) ||
    Boolean(before.archivedAt)!==
      Boolean(after.archivedAt);

  if(!changed){

    return [];
  }

  return [...new Set(
    [previous,next].filter(Boolean)
  )];
}

async function prepareAuthenticationWrites(
  store,writes,StoreConflict
){

  if(!store.authenticationGenerationCoordination){

    return writes;
  }

  if(![
    "rental-staging",
    "rental-live"
  ].includes(store.scope)){

    throw Error(
      "Invalid authentication coordination scope"
    );
  }

  if(writes.some(write=>
    write.collection===COLLECTION
  )){

    throw Error(
      "Authentication generations are storage-managed"
    );
  }

  const emails=new Set();

  for(const write of writes){

    if(write.collection!=="contacts" ||
       !["create","replace","delete"].includes(write.operation)){

      continue;
    }

    const current=await store.get(
      "contacts",write.id
    );

    if(write.operation==="create"){

      if(current){

        throw new StoreConflict();
      }

    }else if(
      !current ||
      current.version!==write.expectedVersion
    ){

      throw new StoreConflict();
    }

    const next=
      write.operation==="delete"
        ?null
        :write.value;

    for(const email of affectedEmails(
      current?.value || null,
      next
    )){

      emails.add(email);
    }
  }

  if(!emails.size){

    return writes;
  }

  const rotations=[];

  for(const email of emails){

    rotations.push(
      await prepareAuthenticationGenerationRotation(
        {
          scope:store.scope,
          store
        },
        email
      )
    );
  }

  if(writes.length+rotations.length>100){

    throw Error(
      "Authentication coordination exceeds atomic write capacity"
    );
  }

  return [
    ...writes,
    ...rotations
  ];
}

module.exports={
  affectedEmails,
  prepareAuthenticationWrites
};
