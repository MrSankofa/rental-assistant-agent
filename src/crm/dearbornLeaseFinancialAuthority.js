"use strict";

const {
  getOffering,
  publicOffering
}=require("./rentalInventory");

const {
  resolveDearbornPricing
}=require("../agent/dearbornPricingAuthority");

const {
  calculateDearbornMoveIn
}=require("../agent/dearbornRentalPricing");

const FIELDS=new Set([
  "propertyId",
  "offeringId",
  "commencementDate",
  "signingDate",
  "approvedPetCount",
  "expectedInventoryVersion"
]);

function fail(status,message){

  throw Object.assign(
    Error(message),{status}
  );

}

/**
 * Read-only financial preparation boundary.
 *
 * This service does not authorize lease preparation,
 * approve an applicant, publish a template,
 * record a payment or generate a document.
 *
 * Callers must enforce the existing owner workflow.
 */
async function prepareDearbornLeaseFinancials(
  crm,input
){

  if(
    !input ||
    typeof input!=="object" ||
    Array.isArray(input) ||
    Object.keys(input).some(
      key=>!FIELDS.has(key)
    )
  ){
    fail(400,"Invalid lease financial request");
  }

  if(
    input.propertyId!=="ziegler" ||
    input.offeringId!=="ziegler-home"
  ){
    fail(400,"Invalid Dearborn lease offering");
  }

  if(
    !Number.isSafeInteger(
      input.approvedPetCount
    ) ||
    input.approvedPetCount<0
  ){
    fail(400,"Explicit approved pet count required");
  }

  if(
    typeof input.commencementDate!=="string" ||
    typeof input.signingDate!=="string"
  ){
    fail(400,"Explicit lease dates required");
  }

  const offering=await getOffering(
    crm,"ziegler-home"
  );

  if(
    offering.financialConfigurationPublished!==true ||
    typeof offering.version!=="string" ||
    !offering.version
  ){
    fail(409,"Published financial configuration required");
  }

  if(
    Object.hasOwn(
      input,"expectedInventoryVersion"
    ) &&
    input.expectedInventoryVersion!==offering.version
  ){
    fail(409,"Rental configuration has changed");
  }

  const pricing=resolveDearbornPricing(
    publicOffering(offering)
  );

  if(!pricing){
    fail(409,"Verified rental pricing unavailable");
  }

  let estimate;

  try{

    estimate=calculateDearbornMoveIn({
      commencementDate:input.commencementDate,
      signingDate:input.signingDate,
      approvedPetCount:input.approvedPetCount,
      pricing
    });

  }catch{

    fail(
      400,
      "Lease commencement or financial terms are invalid"
    );

  }

  return Object.freeze({

    snapshotSchemaVersion:1,

    propertyId:"ziegler",

    offeringId:"ziegler-home",

    inventoryVersion:offering.version,

    leaseTermMonths:pricing.leaseTermMonths,

    ...estimate,

    applicationFeeIncludedInSigning:false,

    financialAuthority:
      "published-managed-inventory",

    requiresOwnerApproval:true,

    paymentInitiated:false

  });

}

module.exports={
  prepareDearbornLeaseFinancials
};
