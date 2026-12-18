"use strict";

const {
  parseCalendarDate,
  calendarMonthDetails,
  prorateMonthlyCents
}=require("../crm/rentalProration");

const APPROVED_PRICING=Object.freeze({
  propertyId:"ziegler",
  offeringId:"ziegler-home",
  leaseTermMonths:12,

  monthlyRentCents:155000,
  depositCents:150000,
  applicationFeeCents:4000,

  monthlyPetRentCents:10000,
  maximumPets:2,
  maximumPetWeightPounds:40,
  maximumOccupancy:4,

  earliestMoveIn:"2026-12-26",
  earliestShowing:"2026-12-23",

  holdingDepositCents:null,

  source:"owner-confirmed-2026-12-18"
});

function getDearbornRentalPricing(propertyId){
  if(propertyId!=="ziegler"){
    return {
      found:false,
      message:"Property pricing unavailable"
    };
  }

  return Object.freeze({
    found:true,
    ...APPROVED_PRICING
  });
}

function validateCalculationPricing(pricing){

  if(
    !pricing ||
    typeof pricing!=="object" ||
    Array.isArray(pricing) ||
    pricing.propertyId!=="ziegler" ||
    pricing.offeringId!=="ziegler-home"
  ){
    throw Error("Invalid Dearborn pricing authority");
  }

  const fields=[
    ["monthlyRentCents",1,100000000],
    ["depositCents",0,100000000],
    ["monthlyPetRentCents",0,100000000],
    ["applicationFeeCents",0,100000000],
    ["leaseTermMonths",1,120],
    ["maximumPets",0,20],
    ["maximumPetWeightPounds",1,1000],
    ["maximumOccupancy",1,100]
  ];

  for(const [key,min,max] of fields){

    const value=pricing[key];

    if(
      !Number.isSafeInteger(value) ||
      value<min ||
      value>max
    ){
      throw Error("Invalid pricing field: "+key);
    }
  }

  if(
    pricing.depositCents*2>
    pricing.monthlyRentCents*3
  ){
    throw Error("Invalid security deposit");
  }

  parseCalendarDate(pricing.earliestMoveIn);
  parseCalendarDate(pricing.earliestShowing);

  if(pricing.holdingDepositCents!==null){
    throw Error(
      "Holding deposit configuration is not confirmed"
    );
  }

  return true;
}

function calculateDearbornMoveIn({
  commencementDate,
  signingDate=commencementDate,
  approvedPetCount=0,
  pricing=APPROVED_PRICING
}={}){

  validateCalculationPricing(pricing);


  const commencement=
    parseCalendarDate(commencementDate);

  const signing=
    parseCalendarDate(signingDate);

  if(commencementDate<pricing.earliestMoveIn){
    throw new Error(
      "Commencement precedes approved availability"
    );
  }

  if(signing.getTime()>commencement.getTime()){
    throw new Error(
      "Signing cannot follow lease commencement"
    );
  }

  if(
    !Number.isInteger(approvedPetCount) ||
    approvedPetCount<0 ||
    approvedPetCount>pricing.maximumPets
  ){
    throw new Error("Invalid approved pet count");
  }

  const monthlyPetRentCents=
    pricing.monthlyPetRentCents*approvedPetCount;

  const firstMonthBaseRentCents=
    prorateMonthlyCents(
      pricing.monthlyRentCents,
      commencementDate
    );

  const firstMonthPetRentCents=
    prorateMonthlyCents(
      monthlyPetRentCents,
      commencementDate
    );

  const signingCostCents=
    firstMonthBaseRentCents+
    firstMonthPetRentCents+
    pricing.depositCents;

  return Object.freeze({
    propertyId:pricing.propertyId,
    offeringId:pricing.offeringId,

    signingDate,
    commencementDate,
    approvedPetCount,

    ...calendarMonthDetails(commencementDate),

    monthlyBaseRentCents:
      pricing.monthlyRentCents,

    monthlyPetRentCents,

    regularMonthlyPaymentCents:
      pricing.monthlyRentCents+
      monthlyPetRentCents,

    firstMonthBaseRentCents,
    firstMonthPetRentCents,

    securityDepositCents:
      pricing.depositCents,

    applicationFeeCents:
      pricing.applicationFeeCents,

    signingCostCents,

    initialExpenditureCents:
      signingCostCents+
      pricing.applicationFeeCents,

    holdingDepositCreditCents:0,

    subsequentMonthRentIncluded:false,

    paymentInitiated:false,
    requiresOwnerApproval:true
  });
}

module.exports={
  getDearbornRentalPricing,
  calculateDearbornMoveIn
};
