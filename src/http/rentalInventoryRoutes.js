"use strict";

const {
  ownerProspectsEnabled
}=require("./ownerProspectRoutes");

const {
  listOfferings,
  getOffering,
  updateOffering
}=require("../crm/rentalInventory");

function enabled(env,crm){
  if(env.PHASE26_DYNAMIC_INVENTORY_ENABLED!=="true" ||
     !ownerProspectsEnabled(env) ||
     !crm?.store){
    return false;
  }

  const live=
    env.K_SERVICE==="rental-assistant-staff-live";

  return live
    ?crm.scope==="rental-live" &&
      crm.store.databaseId==="rental-leads-prod"
    :crm.scope==="rental-staging" &&
      crm.store.databaseId==="rental-email-staging";
}

function reply(res,status,body){
  res.writeHead(status,{
    "Content-Type":"application/json; charset=utf-8",
    "Cache-Control":"private, no-store",
    "X-Content-Type-Options":"nosniff"
  });

  res.end(JSON.stringify(body));
}

async function readBody(req){
  const chunks=[];
  let size=0;

  for await(const chunk of req){
    const buffer=Buffer.from(chunk);
    size+=buffer.length;

    if(size>8192){
      throw Object.assign(
        Error("Request too large"),{status:413}
      );
    }

    chunks.push(buffer);
  }

  try{
    return JSON.parse(
      Buffer.concat(chunks).toString("utf8")
    );
  }catch{
    throw Object.assign(
      Error("Invalid JSON"),{status:400}
    );
  }
}

async function handleRentalInventoryRoute({
  req,res,pathname,crm,
  env={},verifyActor
}){
  const base="/api/staff/rental-inventory";

  const match=pathname.match(
    /^\/api\/staff\/rental-inventory\/(ziegler-home|virginia-2a|virginia-2b)$/
  );

  if(pathname!==base && !match){
    return false;
  }

  if(!enabled(env,crm) ||
     typeof verifyActor!=="function"){
    reply(res,404,{error:"Not found"});
    return true;
  }

  const reading=req.method==="GET";
  const writing=req.method==="POST" && Boolean(match);

  if(!reading && !writing){
    reply(res,405,{error:"Method not allowed"});
    return true;
  }

  if(writing){
    if(!env.PUBLIC_ORIGIN ||
       req.headers.origin!==env.PUBLIC_ORIGIN ||
       req.headers["sec-fetch-site"]==="cross-site"){
      reply(res,403,{error:"Origin not allowed"});
      return true;
    }

    if(!/^application\/json(?:\s*;\s*charset=utf-8)?\s*$/i
      .test(req.headers["content-type"]||"")){
      reply(res,415,{error:"JSON required"});
      return true;
    }
  }

  let actor;

  try{
    const assertion=
      req.headers["x-goog-iap-jwt-assertion"];

    if(typeof assertion!=="string" ||
       !assertion ||
       assertion.length>8192){
      throw Error("Missing assertion");
    }

    actor=await verifyActor(assertion);

    if(!/^staff:accounts\.google\.com:[0-9]{6,30}$/
      .test(actor)){
      throw Error("Invalid actor");
    }
  }catch{
    reply(res,403,{
      error:"Verified staff identity required"
    });

    return true;
  }

  try{
    if(writing){
      const input=await readBody(req);

      reply(res,200,await updateOffering(
        crm,match[1],input,{actor}
      ));
    }else if(match){
      reply(res,200,await getOffering(
        crm,match[1]
      ));
    }else{
      reply(res,200,{
        offerings:await listOfferings(crm)
      });
    }
  }catch(error){
    const status=[
      400,403,404,409,413,503
    ].includes(error.status)?error.status:500;

    reply(res,status,{
      error:status===500
        ?"Inventory operation unavailable"
        :error.message
    });
  }

  return true;
}

module.exports={
  enabled,
  handleRentalInventoryRoute
};
