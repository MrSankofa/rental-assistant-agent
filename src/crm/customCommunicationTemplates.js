"use strict";

const crypto=require("crypto");
const {StoreConflict}=require("./storage");

const collection="communicationtemplates";

const fail=(status,message)=>
  Object.assign(Error(message),{status});

const platforms=new Set([
  "Zillow",
  "Facebook Marketplace",
  "Furnished Finder",
  "Craigslist",
  "Airbnb",
  "Email",
  "SMS",
  "Other"
]);

function authorize(crm,actor){
  if(!["rental-staging","rental-live"]
       .includes(crm?.scope) ||
     !/^staff:accounts\.google\.com:[0-9]{6,30}$/
       .test(actor || "")){
    throw fail(403,"Verified staff required");
  }
}

function validate(input){
  if(!input ||
     typeof input!=="object" ||
     Array.isArray(input) ||
     input.confirmed!==true ||
     !platforms.has(input.platform) ||
     typeof input.title!=="string" ||
     !input.title.trim() ||
     input.title.trim().length>100 ||
     typeof input.message!=="string" ||
     !input.message.trim() ||
     input.message.length>6000){
    throw fail(400,"Invalid template");
  }

  if(/#resume=/i.test(input.message) ||
     /#resume=/i.test(input.title)){
    throw fail(
      400,
      "Private prospect links cannot be saved in reusable templates"
    );
  }

  if(input.platform==="Airbnb" &&
     /https?:\/\/|www\.|@[a-z0-9.-]+\.[a-z]{2,}|\{\{prospectLink\}\}/i
       .test(input.message)){
    throw fail(
      400,
      "Keep Airbnb booking communication on Airbnb"
    );
  }

  return {
    platform:input.platform,
    title:input.title.trim(),
    message:input.message.trim()
  };
}

async function listCustomTemplates(
  crm,{actor}={}
){
  authorize(crm,actor);

  const rows=await crm.store.list(
    collection,501
  );

  if(rows.length>500){
    throw fail(409,"Template inventory exceeds limit");
  }

  const results=[];

  for(const value of rows){
    if(value.scope!==crm.scope ||
       value.deletedAt)continue;

    const row=await crm.store.get(
      collection,value.id
    );

    if(!row ||
       row.value.scope!==crm.scope ||
       row.value.deletedAt)continue;

    results.push({
      id:row.value.id,
      platform:row.value.platform,
      title:row.value.title,
      message:row.value.message,
      version:row.version
    });
  }

  return results.sort((a,b)=>
    a.title.localeCompare(b.title)
  );
}

async function saveCustomTemplate(
  crm,input,{actor}={}
){
  authorize(crm,actor);

  const patch=validate(input);

  const allowed=new Set([
    "action","id","platform","title","message",
    "expectedVersion","confirmed"
  ]);

  if(Object.keys(input).some(
    key=>!allowed.has(key)
  )){
    throw fail(400,"Unexpected template field");
  }

  if(!["create","update"].includes(input.action)){
    throw fail(400,"Invalid template action");
  }

  const creating=input.action==="create";

  if(creating && (input.id || input.expectedVersion)){
    throw fail(400,"Unexpected template identity");
  }

  const id=creating
    ?"ct_"+crypto.randomBytes(20).toString("hex")
    :input.id;

  if(!/^ct_[a-f0-9]{40}$/.test(id || "")){
    throw fail(400,"Invalid template identity");
  }

  const row=creating
    ?null
    :await crm.store.get(collection,id);

  if(!creating &&
     (!row ||
      row.value.scope!==crm.scope ||
      row.value.deletedAt)){
    throw fail(404,"Template not found");
  }

  if(row && row.version!==input.expectedVersion){
    throw fail(409,"Template changed; reload first");
  }

  const now=new Date().toISOString();

  const value={
    ...row?.value,
    ...patch,
    id,
    scope:crm.scope,
    createdAt:row?.value.createdAt || now,
    createdBy:row?.value.createdBy || actor,
    updatedAt:now,
    updatedBy:actor
  };

  const auditId=crypto.randomBytes(16)
    .toString("hex");

  try{
    await crm.store.commit([
      {
        operation:creating?"create":"replace",
        collection,id,value,
        ...(row?{
          expectedVersion:row.version
        }:{})
      },
      {
        operation:"create",
        collection:"audits",
        id:auditId,
        value:{
          id:auditId,
          scope:crm.scope,
          actor,
          type:creating
            ?"communication-template-created"
            :"communication-template-updated",
          entityId:id,
          details:{platform:patch.platform},
          at:now
        }
      }
    ]);
  }catch(error){
    if(error instanceof StoreConflict){
      throw fail(409,"Template changed; reload first");
    }

    throw error;
  }

  return {id,saved:true};
}

async function deleteCustomTemplate(
  crm,input,{actor}={}
){
  authorize(crm,actor);

  if(input?.confirmed!==true ||
     !/^ct_[a-f0-9]{40}$/.test(input.id || "") ||
     typeof input.expectedVersion!=="string"){
    throw fail(400,"Confirm template deletion");
  }

  const row=await crm.store.get(
    collection,input.id
  );

  if(!row ||
     row.value.scope!==crm.scope ||
     row.value.deletedAt){
    throw fail(404,"Template not found");
  }

  if(row.version!==input.expectedVersion){
    throw fail(409,"Template changed; reload first");
  }

  const now=new Date().toISOString();

  const auditId=crypto.randomBytes(16)
    .toString("hex");

  try{
    await crm.store.commit([
      {
        operation:"replace",
        collection,
        id:input.id,
        expectedVersion:row.version,
        value:{
          ...row.value,
          deletedAt:now,
          deletedBy:actor
        }
      },
      {
        operation:"create",
        collection:"audits",
        id:auditId,
        value:{
          id:auditId,
          scope:crm.scope,
          actor,
          type:"communication-template-deleted",
          entityId:input.id,
          details:{},
          at:now
        }
      }
    ]);
  }catch(error){
    if(error instanceof StoreConflict){
      throw fail(409,"Template changed; reload first");
    }

    throw error;
  }

  return {deleted:true,id:input.id};
}

module.exports={
  listCustomTemplates,
  saveCustomTemplate,
  deleteCustomTemplate
};
