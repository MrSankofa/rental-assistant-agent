"use strict";

const {
  listOfferings,
  publicOffering
}=require("../crm/rentalInventory");

const {
  getPropertyInformation
}=require("../../dist/agent/tools");

function enabled(env,crm){
  if(env.PHASE26_DYNAMIC_INVENTORY_ENABLED!=="true"){
    return false;
  }

  const scopes={
    "rental-staging":"rental-email-staging",
    "rental-live":"rental-leads-prod"
  };

  if(!crm?.store ||
     !Object.hasOwn(scopes,crm.scope) ||
     crm.store.databaseId!==scopes[crm.scope] ||
     env.CRM_SCOPE!==crm.scope ||
     env.CRM_DATABASE!==scopes[crm.scope] ||
     env.CRM_BACKEND!=="firestore" ||
     env.GOOGLE_CLOUD_PROJECT!=="altruistic-platform" ||
     env.FIRESTORE_EMULATOR_HOST){
    throw Error("Rental inventory environment mismatch");
  }

  return true;
}

async function readAgentInventory(crm){
  const rows=await listOfferings(crm);

  return rows.map(publicOffering);
}

function projectProperty(propertyId,inventory){
  const base=getPropertyInformation(propertyId);

  if(!base.found)return base;

  if(!Array.isArray(inventory)){
    throw Error("Current inventory unavailable");
  }

  const offerings=inventory.filter(
    row=>row.propertyId===propertyId
  );

  if(!offerings.length){
    return {
      found:false,
      message:"Current rental inventory unavailable"
    };
  }

  // Detroit's legacy whole-property vacancy,
  // bedroom count, rent and tour link must not
  // override independently configured rooms.
  if(propertyId==="virginia"){
    return {
      found:true,
      propertyId,
      property:{
        name:"Detroit Rental",
        address:"Virginia Park St",
        city:"Detroit",
        state:"MI",
        rentalType:"private-bedroom",
        sharedResidence:true,
        offerings
      }
    };
  }

  const home=offerings[0];

  const {
    available,
    anticipatedAvailableFrom,
    rent,
    applicationUrl,
    applicationAvailableFrom,
    showingUrl,
    ...facts
  }=base.property;

  return {
    found:true,
    propertyId,
    property:{
      ...facts,
      rentalType:"entire-residence",
      sharedResidence:false,
      rent:home.monthlyRent,
      moveInStatus:home.moveInStatus,
      availableFrom:home.availableFrom,
      acceptingInquiries:home.acceptingInquiries,
      acceptingTourRequests:home.acceptingTourRequests,
      acceptingApplications:home.acceptingApplications,
      listingUrl:home.listingUrl,
      showingUrl:home.acceptingTourRequests
        ?showingUrl:"",
      offerings
    }
  };
}

module.exports={
  enabled,
  readAgentInventory,
  projectProperty
};
