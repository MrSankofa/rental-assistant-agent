"use strict";

const {
  parseCalendarDate
}=require("./rentalProration");

const DEFAULT_DEARBORN=Object.freeze({
  schemaVersion:1,
  depositCents:150000,
  monthlyPetRentCents:10000,
  applicationFeeCents:4000,
  leaseTermMonths:12,
  maximumPets:2,
  maximumPetWeightPounds:40,
  maximumOccupancy:4,
  earliestShowing:"2026-12-23"
});

const FIELDS=Object.freeze(
  Object.keys(DEFAULT_DEARBORN)
);

function fail(message){
  throw Object.assign(
    Error(message),{status:400}
  );
}

function integer(value,min,max,field){
  if(
    !Number.isSafeInteger(value) ||
    value<min ||
    value>max
  ){
    fail("Invalid "+field);
  }

  return value;
}

function defaultDearbornFinancialConfiguration(){
  return {...DEFAULT_DEARBORN};
}

function validateDearbornFinancialConfiguration(
  input,rentCents
){
  if(
    !input ||
    typeof input!=="object" ||
    Array.isArray(input)
  ){
    fail("Financial configuration required");
  }

  const keys=Object.keys(input);

  if(
    keys.length!==FIELDS.length ||
    keys.some(key=>!FIELDS.includes(key)) ||
    FIELDS.some(key=>!Object.hasOwn(input,key))
  ){
    fail("Unexpected or missing financial fields");
  }

  if(input.schemaVersion!==1){
    fail("Unsupported financial configuration version");
  }

  integer(
    rentCents,1,100000000,"base rent"
  );

  const depositCents=integer(
    input.depositCents,
    0,100000000,
    "security deposit"
  );

  // Conservative Michigan residential deposit ceiling.
  // Other legally classified deposit amounts must be
  // considered before lease approval.

  if(depositCents*2>rentCents*3){
    fail("Security deposit exceeds configured limit");
  }

  try{
    parseCalendarDate(input.earliestShowing);
  }catch{
    fail("Invalid earliest showing date");
  }

  return Object.freeze({
    schemaVersion:1,

    depositCents,

    monthlyPetRentCents:integer(
      input.monthlyPetRentCents,
      0,100000000,
      "monthly pet rent"
    ),

    applicationFeeCents:integer(
      input.applicationFeeCents,
      0,100000000,
      "application fee"
    ),

    leaseTermMonths:integer(
      input.leaseTermMonths,
      1,120,
      "lease duration"
    ),

    maximumPets:integer(
      input.maximumPets,
      0,20,
      "maximum pets"
    ),

    maximumPetWeightPounds:integer(
      input.maximumPetWeightPounds,
      1,1000,
      "maximum pet weight"
    ),

    maximumOccupancy:integer(
      input.maximumOccupancy,
      1,100,
      "configured occupancy"
    ),

    earliestShowing:input.earliestShowing
  });
}

module.exports={
  defaultDearbornFinancialConfiguration,
  validateDearbornFinancialConfiguration
};
