"use strict";

const RETENTION_FIELD="retentionExpiresAt";

const PENDING_AUTH_FIELD="pendingAuthExpiresAt";

const DAY_MS=24*60*60*1000;

const EXPIRING_COLLECTIONS=Object.freeze([
  "prospect-auth-requests",
  "prospect-auth-limits",
  "returnlinks",
  "prospectsessions",
  "prospectconversations",
  "prospect-memory"
]);

const COLLECTION_SET=new Set(
  EXPIRING_COLLECTIONS
);

function retentionManaged(collection){
  return COLLECTION_SET.has(collection);
}

function canonicalTimestamp(value){
  if(typeof value!=="string" ||
     !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
       .test(value)){
    throw Error("Invalid retention timestamp");
  }

  const time=Date.parse(value);

  if(!Number.isFinite(time) ||
     new Date(time).toISOString()!==value){
    throw Error("Invalid retention timestamp");
  }

  return value;
}

function retentionTimestamp(collection,value){

  if(!retentionManaged(collection)){
    return null;
  }

  if(!value ||
     typeof value!=="object" ||
     Array.isArray(value)){
    throw Error("Invalid retention record");
  }

  if(collection==="prospect-auth-requests"){

    const created=canonicalTimestamp(
      value.createdAt
    );

    const expires=canonicalTimestamp(
      value.expiresAt
    );

    const deletion=canonicalTimestamp(
      value.deleteAfter
    );

    const createdMs=Date.parse(created);

    if(Date.parse(expires)!==
         createdMs+10*60*1000 ||
       Date.parse(deletion)!==
         createdMs+DAY_MS){
      throw Error(
        "Invalid authentication request lifetime"
      );
    }

    if(value.status==="pending"){
      return expires;
    }

    if(![
      "processing",
      "processed",
      "expired",
      "delivery-uncertain"
    ].includes(value.status)){
      throw Error(
        "Invalid authentication request status"
      );
    }

    if(Object.hasOwn(value,"email") ||
       Object.hasOwn(value,"propertyId")){
      throw Error(
        "Authentication request identity not scrubbed"
      );
    }

    return deletion;
  }

  if(collection==="prospect-auth-limits"){

    if(!Number.isSafeInteger(value.startedAt) ||
       value.startedAt<0){
      throw Error("Invalid authentication limiter lifetime");
    }

    return canonicalTimestamp(
      new Date(
        value.startedAt+DAY_MS
      ).toISOString()
    );
  }

  return canonicalTimestamp(
    value.expiresAt
  );
}

function retentionFields(collection,value){

  const timestamp=retentionTimestamp(
    collection,value
  );

  if(timestamp===null){
    return {};
  }

  const fields={
    [RETENTION_FIELD]:{
      timestampValue:timestamp
    }
  };

  if(collection==="prospect-auth-requests" &&
     value.status==="pending"){

    fields[PENDING_AUTH_FIELD]={
      timestampValue:value.expiresAt
    };

  }

  return fields;
}

function retentionMetadataMask(collection){

  if(!retentionManaged(collection)){
    return [];
  }

  return collection==="prospect-auth-requests"
    ?[RETENTION_FIELD,PENDING_AUTH_FIELD]
    :[RETENTION_FIELD];

}

function retentionUpdateMask(collection){

  return [
    "payload",
    ...retentionMetadataMask(collection)
  ];

}

module.exports={
  RETENTION_FIELD,
  PENDING_AUTH_FIELD,
  EXPIRING_COLLECTIONS,
  retentionManaged,
  retentionTimestamp,
  retentionFields,
  retentionUpdateMask,
  retentionMetadataMask
};
