"use strict";

const crypto=require("node:crypto");

const {StoreConflict}=require("./storage");

const {
  defaultDearbornFinancialConfiguration,
  validateDearbornFinancialConfiguration
}=require("./rentalFinancialConfiguration");

const COLLECTION="rentalinventory";

const fail=(status,message)=>
  Object.assign(new Error(message),{status});

const DEFINITIONS=Object.freeze({
  "ziegler-home":Object.freeze({
    propertyId:"ziegler",
    label:"Dearborn Heights",
    rentalType:"entire-residence",
    sharedResidence:false
  }),

  "virginia-2a":Object.freeze({
    propertyId:"virginia",
    label:"Detroit Room 2A",
    rentalType:"private-bedroom",
    sharedResidence:true
  }),

  "virginia-2b":Object.freeze({
    propertyId:"virginia",
    label:"Detroit Room 2B",
    rentalType:"private-bedroom",
    sharedResidence:true
  })
});

const FIELDS=[
  "rentCents",
  "acceptingInquiries",
  "moveInStatus",
  "availableFrom",
  "acceptingTourRequests",
  "acceptingApplications",
  "listingUrl"
];

const INPUT_FIELDS=new Set([
  ...FIELDS,
  "financialConfiguration",
  "confirmed",
  "expectedVersion"
]);

const STATUSES=new Set([
  "unknown",
  "available",
  "future",
  "reserved",
  "occupied",
  "unavailable"
]);

function requireStore(crm) {
  if(!crm?.store ||
     !["rental-staging","rental-live"].includes(
       crm.scope
     )){
    throw fail(503,"Rental inventory unavailable");
  }
}

function definition(id) {
  if(typeof id!=="string" ||
     !Object.hasOwn(DEFINITIONS,id)){
    throw fail(400,"Unknown rental offering");
  }

  return DEFINITIONS[id];
}

function defaults(id) {
  const existingHome=id==="ziegler-home";

  return {
    rentCents:existingHome?155000:null,
    acceptingInquiries:true,
    moveInStatus:existingHome?"available":"unknown",
    availableFrom:null,
    acceptingTourRequests:existingHome,
    acceptingApplications:false,
    listingUrl:null
  };
}

function validDate(value) {
  if(typeof value!=="string" ||
     !/^\d{4}-\d{2}-\d{2}$/.test(value)){
    return false;
  }

  const date=new Date(value+"T00:00:00Z");

  return Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0,10)===value;
}

function normalizeListing(value) {
  if(value===null)return null;

  if(typeof value!=="string" ||
     !value.trim() ||
     value.length>500){
    throw fail(400,"Invalid Zillow listing URL");
  }

  let url;

  try {
    url=new URL(value);
  }catch{
    throw fail(400,"Invalid Zillow listing URL");
  }

  if(url.protocol!=="https:" ||
     !["www.zillow.com","zillow.com"]
       .includes(url.hostname) ||
     url.username ||
     url.password ||
     url.port ||
     !url.pathname.startsWith("/homedetails/") ||
     url.pathname==="/homedetails/"){
    throw fail(400,"Verified Zillow listing required");
  }

  url.hash="";

  return url.href;
}

function validateConfiguration(input) {
  if(!input ||
     typeof input!=="object" ||
     Array.isArray(input)){
    throw fail(400,"Invalid rental configuration");
  }

  const config=Object.fromEntries(
    FIELDS.map(key=>[key,input[key]])
  );

  if(config.rentCents!==null &&
     (!Number.isSafeInteger(config.rentCents) ||
      config.rentCents<=0 ||
      config.rentCents>100000000)){
    throw fail(400,"Invalid monthly rent");
  }

  for(const key of [
    "acceptingInquiries",
    "acceptingTourRequests",
    "acceptingApplications"
  ]){
    if(typeof config[key]!=="boolean"){
      throw fail(400,"Invalid availability setting");
    }
  }

  if(!STATUSES.has(config.moveInStatus)){
    throw fail(400,"Invalid move-in status");
  }

  if(config.availableFrom!==null &&
     !validDate(config.availableFrom)){
    throw fail(400,"Invalid move-in availability date");
  }

  if(config.moveInStatus==="future" &&
     !config.availableFrom){
    throw fail(400,"Future availability requires a date");
  }

  config.listingUrl=normalizeListing(
    config.listingUrl
  );

  if(config.acceptingApplications &&
     !config.listingUrl){
    throw fail(400,"Approved listing URL required");
  }

  return config;
}

async function getOffering(crm,id) {
  requireStore(crm);

  const fixed=definition(id);
  const row=await crm.store.get(COLLECTION,id);

  if(row && (
    row.value.scope!==crm.scope ||
    row.value.offeringId!==id ||
    row.value.propertyId!==fixed.propertyId
  )){
    throw fail(503,"Invalid stored rental configuration");
  }

  const configuration=validateConfiguration(
    row?row.value:defaults(id)
  );

  const isDearborn=id==="ziegler-home";

  const published=isDearborn &&
    Boolean(row) &&
    Object.hasOwn(
      row.value,"financialConfiguration"
    );

  if(!isDearborn && row &&
     Object.hasOwn(row.value,"financialConfiguration")){
    throw fail(503,"Invalid stored financial configuration");
  }

  const financialConfiguration=isDearborn
    ?(
      published
        ?validateDearbornFinancialConfiguration(
          row.value.financialConfiguration,
          configuration.rentCents
        )
        :defaultDearbornFinancialConfiguration()
    )
    :null;

  return {
    offeringId:id,
    ...fixed,
    ...configuration,
    ...(isDearborn?{
      financialConfiguration,
      financialConfigurationPublished:published
    }:{}),
    configured:Boolean(row),
    version:row?.version||null,
    updatedAt:row?.value.updatedAt||null
  };
}

async function listOfferings(crm) {
  return Promise.all(
    Object.keys(DEFINITIONS).map(
      id=>getOffering(crm,id)
    )
  );
}

async function updateOffering(
  crm,id,input,{actor=""}={}
) {
  requireStore(crm);

  const fixed=definition(id);

  if(!/^staff:accounts\.google\.com:[0-9]{6,30}$/
    .test(actor)){
    throw fail(403,"Verified staff required");
  }

  if(!input ||
     typeof input!=="object" ||
     Array.isArray(input) ||
     input.confirmed!==true ||
     !Object.hasOwn(input,"expectedVersion") ||
     Object.keys(input).some(
       key=>!INPUT_FIELDS.has(key)
     )){
    throw fail(400,"Invalid inventory update");
  }

  const next=validateConfiguration(input);

  const current=await getOffering(crm,id);

  if(current.version!==input.expectedVersion){
    throw fail(
      409,"Inventory changed; reload before saving"
    );
  }

  const previous=Object.fromEntries(
    FIELDS.map(key=>[key,current[key]])
  );

  const isDearborn=id==="ziegler-home";

  const supplied=Object.hasOwn(
    input,"financialConfiguration"
  );

  if(supplied && !isDearborn){
    throw fail(400,"Unsupported property financial configuration");
  }

  if(isDearborn && (
    supplied ||
    current.financialConfigurationPublished
  )){
    next.financialConfiguration=
      validateDearbornFinancialConfiguration(
        supplied
          ?input.financialConfiguration
          :current.financialConfiguration,
        next.rentCents
      );
  }

  if(isDearborn &&
     current.financialConfigurationPublished){
    previous.financialConfiguration=
      current.financialConfiguration;
  }

  const now=new Date().toISOString();

  const value={
    id,
    offeringId:id,
    propertyId:fixed.propertyId,
    scope:crm.scope,
    ...next,
    updatedAt:now,
    updatedBy:actor
  };

  const auditId=crypto.randomBytes(16)
    .toString("hex");

  try{
    await crm.store.commit([
      {
        operation:current.version
          ?"replace":"create",
        collection:COLLECTION,
        id,
        value,
        ...(current.version?{
          expectedVersion:current.version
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
          type:"rental-inventory-updated",
          entityId:id,
          at:now,
          details:{
            offeringId:id,
            propertyId:fixed.propertyId,
            previous,
            next
          }
        }
      }
    ]);
  }catch(error){
    if(error instanceof StoreConflict){
      throw fail(
        409,"Inventory changed; reload before saving"
      );
    }

    throw error;
  }

  return getOffering(crm,id);
}

// Explicit public projection. Never return arbitrary
// stored fields, staff identity or internal versions.
function publicOffering(row) {
  return {
    offeringId:row.offeringId,
    propertyId:row.propertyId,
    label:row.label,
    rentalType:row.rentalType,
    sharedResidence:row.sharedResidence,
    monthlyRent:row.rentCents===null
      ?null:row.rentCents/100,
    acceptingInquiries:row.acceptingInquiries,
    moveInStatus:row.moveInStatus,
    availableFrom:row.availableFrom,
    acceptingTourRequests:row.acceptingTourRequests,
    acceptingApplications:row.acceptingApplications,
    ...(row.propertyId==="ziegler"?{
      financialConfigurationPublished:
        row.financialConfigurationPublished===true,
      ...(row.financialConfigurationPublished===true?{
        financialConfiguration:
          row.financialConfiguration
      }:{})
    }:{}),
    listingUrl:row.acceptingApplications
      ?row.listingUrl:null
  };
}

module.exports={
  listOfferings,
  getOffering,
  updateOffering,
  publicOffering
};
