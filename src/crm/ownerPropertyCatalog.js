"use strict";

const crypto=require("crypto");
const {StoreConflict}=require("./storage");
const {listOfferings}=require("./rentalInventory");

const collection="ownerpropertycatalog";

const fail=(status,message)=>
  Object.assign(Error(message),{status});

function authorize(crm,actor){
  if(!["rental-live","rental-staging"]
       .includes(crm?.scope) ||
     !/^staff:accounts\.google\.com:[0-9]{6,30}$/
       .test(actor || "")){
    throw fail(403,"Verified staff required");
  }
}

function field(value,max,required=false){
  if(typeof value!=="string" ||
     value.trim().length>max ||
     (required && !value.trim())){
    throw fail(400,"Invalid property field");
  }

  return value.trim();
}

function catalogId(value){
  return /^pcat_[a-f0-9]{40}$/.test(value || "");
}

async function listCatalog(crm,{actor}={}){
  authorize(crm,actor);

  const records=await crm.store.list(collection,501);

  if(records.length>500){
    throw fail(409,"Catalog exceeds safe list limit");
  }

  const results=[];

  for(const record of records){
    if(record.scope!==crm.scope)continue;

    const row=await crm.store.get(
      collection,record.id
    );

    if(row?.value.scope===crm.scope){
      results.push({
        ...row.value,
        version:row.version
      });
    }
  }

  return {
    records:results,
    existingOfferings:await listOfferings(crm)
  };
}

async function saveCatalogRecord(
  crm,input,{actor}={}
){
  authorize(crm,actor);

  const allowed=new Set([
    "action","id","kind","parentId","label",
    "address","description","rentCents",
    "availableFrom","moveInStatus",
    "listingUrl","expectedVersion","confirmed"
  ]);

  if(!input ||
     input.confirmed!==true ||
     !["create","update"].includes(input.action) ||
     !["property","unit"].includes(input.kind) ||
     Object.keys(input).some(k=>!allowed.has(k))){
    throw fail(400,"Invalid catalog operation");
  }

  const creating=input.action==="create";

  const id=creating
    ?"pcat_"+crypto.randomBytes(20).toString("hex")
    :input.id;

  if(!catalogId(id)){
    throw fail(400,"Invalid catalog identity");
  }

  const previous=creating
    ?null
    :await crm.store.get(collection,id);

  if(!creating &&
     (!previous ||
      previous.value.scope!==crm.scope)){
    throw fail(404,"Catalog record not found");
  }

  if(previous &&
     previous.version!==input.expectedVersion){
    throw fail(409,"Catalog changed; reload first");
  }

  if(previous &&
     previous.value.kind!==input.kind){
    throw fail(409,"Cannot change record type");
  }

  const label=field(input.label,100,true);
  const address=field(input.address || "",250);
  const description=field(input.description || "",3000);

  let parentId=null;
  let parentRow=null;

  if(input.kind==="unit"){
    parentId=input.parentId;

    if(!["virginia","ziegler"].includes(parentId)){
      if(!catalogId(parentId)){
        throw fail(400,"Select a parent property");
      }

      parentRow=await crm.store.get(
        collection,parentId
      );

      if(!parentRow ||
         parentRow.value.kind!=="property" ||
         parentRow.value.scope!==crm.scope){
        throw fail(409,"Parent property unavailable");
      }
    }

    if(previous &&
       previous.value.parentId!==parentId){
      throw fail(409,"Unit parent cannot be reassigned");
    }
  }

  const rent=input.rentCents ?? null;

  if(rent!==null &&
     (!Number.isSafeInteger(rent) ||
      rent<=0 || rent>100000000)){
    throw fail(400,"Invalid monthly rent");
  }

  const status=input.moveInStatus || "unknown";

  if(![
    "unknown","available","future",
    "reserved","occupied","unavailable"
  ].includes(status)){
    throw fail(400,"Invalid availability");
  }

  const date=input.availableFrom || null;

  if(date!==null){
    if(typeof date!=="string" ||
       !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
       !Number.isFinite(Date.parse(date)) ||
       new Date(date).toISOString().slice(0,10)!==date){
      throw fail(400,"Invalid availability date");
    }
  }

  if(status==="future" && !date){
    throw fail(400,"Future availability requires a date");
  }

  let listingUrl=null;

  if(input.listingUrl){
    let url;

    try{
      url=new URL(input.listingUrl);
    }catch{
      throw fail(400,"Invalid listing URL");
    }

    if(url.protocol!=="https:" ||
       url.username || url.password || url.port ||
       !["zillow.com","www.zillow.com"]
         .includes(url.hostname) ||
       !url.pathname.startsWith("/homedetails/")){
      throw fail(400,"Approved Zillow listing required");
    }

    url.hash="";
    listingUrl=url.href;
  }

  const now=new Date().toISOString();

  const value={
    id,
    scope:crm.scope,
    kind:input.kind,
    parentId,
    label,address,description,
    rentCents:rent,
    availableFrom:date,
    moveInStatus:status,
    listingUrl,

    // New catalog entries are internal drafts until
    // their public routing is explicitly integrated.
    published:false,
    acceptingInquiries:false,
    acceptingTourRequests:false,
    acceptingApplications:false,

    createdAt:previous?.value.createdAt || now,
    updatedAt:now,
    updatedBy:actor
  };

  const auditId=crypto.randomBytes(16)
    .toString("hex");

  const writes=[
    {
      operation:creating?"create":"replace",
      collection,id,value,
      ...(previous?{
        expectedVersion:previous.version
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
        type:"property-catalog-saved",
        entityId:id,
        details:{kind:input.kind,parentId},
        at:now
      }
    }
  ];

  if(parentRow){
    writes.push({
      operation:"replace",
      collection,
      id:parentId,
      expectedVersion:parentRow.version,
      value:parentRow.value
    });
  }

  try{
    await crm.store.commit(writes);
  }catch(error){
    if(error instanceof StoreConflict){
      throw fail(409,"Catalog changed; reload first");
    }

    throw error;
  }

  return {id,saved:true,published:false};
}

async function assignProspectUnit(
  crm,engagementId,input,{actor}={}
){
  authorize(crm,actor);

  if(input?.confirmed!==true ||
     Object.keys(input).some(k=>
       !["offeringId","expectedVersion","confirmed"]
         .includes(k)
     )){
    throw fail(400,"Confirm unit assignment");
  }

  const row=await crm.store.get(
    "engagements",engagementId
  );

  if(!row ||
     row.value.archivedAt ||
     row.value.domain!=="rental" ||
     (row.value.scope &&
      row.value.scope!==crm.scope)){
    throw fail(409,"Inquiry unavailable");
  }

  if(row.version!==input.expectedVersion){
    throw fail(409,"Inquiry changed; reload first");
  }

  const e=row.value;

  if(![
    "CONTACT_CAPTURED",
    "TOUR_OFFERED",
    "TOUR_CANCELLED",
    "NO_SHOW"
  ].includes(e.stage) ||
     e.activeTourBookingId ||
     e.application ||
     e.handoff ||
     e.parallelMoveIn){
    throw fail(409,"Resolve active workflow before unit assignment");
  }

  const offerings=await listOfferings(crm);

  const offering=offerings.find(
    item=>item.offeringId===input.offeringId
  );

  if(input.offeringId!==null &&
     (!offering || offering.propertyId!==e.targetId)){
    throw fail(400,"Unit does not belong to selected property");
  }

  const now=new Date().toISOString();

  const auditId=crypto.randomBytes(16)
    .toString("hex");

  try{
    await crm.store.commit([
      {
        operation:"replace",
        collection:"engagements",
        id:engagementId,
        expectedVersion:row.version,
        value:{
          ...e,
          requestedOfferingId:input.offeringId,
          updatedAt:now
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
          type:"prospect-unit-assigned",
          entityId:engagementId,
          details:{
            previous:e.requestedOfferingId || null,
            offeringId:input.offeringId
          },
          at:now
        }
      }
    ]);
  }catch(error){
    if(error instanceof StoreConflict){
      throw fail(409,"Inquiry changed; reload first");
    }

    throw error;
  }

  return {
    saved:true,
    requestedOfferingId:input.offeringId
  };
}

module.exports={
  listCatalog,
  saveCatalogRecord,
  assignProspectUnit
};
