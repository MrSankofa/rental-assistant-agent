"use strict";

const {
  getDearbornRentalPricing
}=require("./dearbornRentalPricing");

const {
  validateDearbornFinancialConfiguration
}=require("../crm/rentalFinancialConfiguration");

const {
  parseCalendarDate
}=require("../crm/rentalProration");

function resolveDearbornPricing(offering){

  const baseline=
    getDearbornRentalPricing("ziegler");

  if(
    !offering ||
    offering.propertyId!=="ziegler" ||
    offering.offeringId!=="ziegler-home" ||
    typeof offering.monthlyRent!=="number" ||
    !Number.isFinite(offering.monthlyRent)
  ){
    return null;
  }

  const rentCents=Math.round(
    offering.monthlyRent*100
  );

  if(
    !Number.isSafeInteger(rentCents) ||
    rentCents<=0 ||
    rentCents/100!==offering.monthlyRent
  ){
    return null;
  }

  if(
    offering.financialConfigurationPublished!==true
  ){

    return rentCents===baseline.monthlyRentCents
      ?baseline
      :null;

  }

  try{

    const configuration=
      validateDearbornFinancialConfiguration(
        offering.financialConfiguration,
        rentCents
      );

    let earliestMoveIn=
      baseline.earliestMoveIn;

    if(offering.availableFrom){
      parseCalendarDate(offering.availableFrom);

      earliestMoveIn=offering.availableFrom;
    }else if(offering.moveInStatus==="future"){
      return null;
    }

    return Object.freeze({
      ...baseline,
      ...configuration,
      monthlyRentCents:rentCents,
      earliestMoveIn,
      source:"published-managed-inventory"
    });

  }catch{

    return null;

  }
}

function findDearbornOffering(inventory){

  const rows=Array.isArray(inventory)
    ?inventory.filter(row=>
      row.propertyId==="ziegler" &&
      row.offeringId==="ziegler-home"
    )
    :[];

  return rows.length===1
    ?rows[0]
    :null;
}

function describePetPolicy(pricing){

  const formatter=new Intl.NumberFormat(
    "en-US",{
      style:"currency",
      currency:"USD",
      minimumFractionDigits:0,
      maximumFractionDigits:2
    }
  );

  const limit=pricing.maximumPets===2
    ?"two"
    :String(pricing.maximumPets);

  return (
    "The standard pet policy permits up to "+
    limit+" approved pets per household, "+
    "each weighing no more than "+
    pricing.maximumPetWeightPounds+
    " pounds. Monthly pet rent is "+
    formatter.format(
      pricing.monthlyPetRentCents/100
    )+
    " per approved pet. "+
    "The security deposit is unchanged "+
    "by pet ownership. "+
    "Assistance animals are handled separately "+
    "under applicable fair-housing requirements."
  );
}

module.exports={
  resolveDearbornPricing,
  findDearbornOffering,
  describePetPolicy
};
