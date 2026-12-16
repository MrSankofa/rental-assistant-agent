"use strict";

// Owner-approved Detroit pricing, December 16, 2026.
// Currency amounts use integer cents.

const APPLICATION_FEE_CENTS=4000;

const ROOMS=new Set([
  "1A","1B","1C",
  "2A","2B","2C"
]);

const OPTIONS=Object.freeze([
  Object.freeze({
    leaseTerm:"12-month",
    months:12,
    monthlyRentCents:60000,
    depositCents:25000
  }),
  Object.freeze({
    leaseTerm:"6-month",
    months:6,
    monthlyRentCents:65000,
    depositCents:25000
  }),
  Object.freeze({
    leaseTerm:"month-to-month",
    months:1,
    monthlyRentCents:70000,
    depositCents:15000
  })
]);

function getDetroitRentalPricing(
  propertyId,options={}
){

  if(propertyId!=="virginia"){

    return {
      found:false,
      message:"Detroit pricing is property-specific"
    };
  }

  if(!options ||
     typeof options!=="object" ||
     Array.isArray(options)){

    return {
      found:false,
      message:"Invalid pricing request"
    };
  }

  const {
    room=null,
    leaseTerm=null
  }=options;

  if(room!==null && !ROOMS.has(room)){

    return {
      found:false,
      message:"Unknown Detroit room"
    };
  }

  const selected=leaseTerm===null
    ?OPTIONS
    :OPTIONS.filter(
      o=>o.leaseTerm===leaseTerm
    );

  if(!selected.length){

    return {
      found:false,
      message:"Unsupported lease option"
    };
  }

  return {
    found:true,
    propertyId,
    room,
    currency:"USD",
    policyVersion:"2026-12-16",
    pricingType:"owner-approved-standard-policy",
    availabilityConfirmed:false,
    applicationFeeCents:APPLICATION_FEE_CENTS,
    applicationFeeRecipient:"Zillow",

    options:selected.map(option=>({

      ...option,

      standardSigningCostCents:
        option.monthlyRentCents+
        option.depositCents,

      standardInitialExpenditureCents:
        option.monthlyRentCents+
        option.depositCents+
        APPLICATION_FEE_CENTS
    })),

    utilitiesIncluded:true,
    wifiIncluded:true,

    proration:{
      applicable:true,
      exactAmountConfirmed:false,
      message:
        "Partial-month rent is prorated. "+
        "Staff confirms the exact amount due."
    },

    actualSigningCostCents:null,

    paymentTiming:
      "Initial rent and deposit are due "+
      "after approval at lease signing.",

    paymentBeforeTourRequired:false
  };
}

module.exports={
  getDetroitRentalPricing
};
