"use strict";

const crypto=require("crypto");
const {StoreConflict}=require("./storage");

const COLLECTION="prospect-auth-limits";

const WINDOW_MS=60*60*1000;

const EMAIL_LIMIT=3;
const GLOBAL_LIMIT=60;

function bucketId(scope,key){
  return "pal_"+crypto
    .createHash("sha256")
    .update(JSON.stringify([scope,key]))
    .digest("hex");
}

function authorize(crm){
  if(!crm?.store ||
     !["rental-staging","rental-live"].includes(
       crm.scope
     ) ||
     typeof crm.store.commit!=="function"){
    throw Error("Authentication limiter unavailable");
  }
}

async function reserveAuthRequest(
  crm,email,{
    now=Date.now()
  }={}
){
  authorize(crm);

  if(!Number.isFinite(now) ||
     now<0 ||
     typeof email!=="string" ||
     email!==email.trim().toLowerCase() ||
     email.length>254 ||
     !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/
       .test(email)){
    throw Error("Invalid authentication request");
  }

  const buckets=[
    {
      id:bucketId(crm.scope,"global"),
      limit:GLOBAL_LIMIT
    },
    {
      id:bucketId(crm.scope,"email:"+email),
      limit:EMAIL_LIMIT
    }
  ];

  for(let attempt=0;attempt<5;attempt++){

    const rows=await Promise.all(
      buckets.map(b=>
        crm.store.get(COLLECTION,b.id)
      )
    );

    const writes=[];

    for(let i=0;i<buckets.length;i++){
      const bucket=buckets[i];
      const row=rows[i];

      let startedAt=now;
      let count=0;

      if(row){
        const current=row.value;

        if(current.id!==bucket.id ||
           current.scope!==crm.scope ||
           !Number.isFinite(current.startedAt) ||
           !Number.isInteger(current.count) ||
           current.count<0 ||
           current.startedAt>now){
          throw Error(
            "Authentication limiter state unavailable"
          );
        }

        if(now-current.startedAt<WINDOW_MS){
          startedAt=current.startedAt;
          count=current.count;
        }
      }

      if(count>=bucket.limit){
        return {allowed:false};
      }

      const value={
        id:bucket.id,
        scope:crm.scope,
        startedAt,
        count:count+1,
        updatedAt:new Date(now).toISOString()
      };

      writes.push({
        operation:row?"replace":"create",
        collection:COLLECTION,
        id:bucket.id,
        value,
        ...(row?{
          expectedVersion:row.version
        }:{})
      });
    }

    try{
      await crm.store.commit(writes);

      return {allowed:true};

    }catch(error){
      if(!(error instanceof StoreConflict)){
        throw error;
      }
    }
  }

  // Fail closed rather than bypassing a contested limit.
  return {allowed:false};
}

module.exports={
  reserveAuthRequest,
  WINDOW_MS,
  EMAIL_LIMIT,
  GLOBAL_LIMIT
};
