"use strict";

const {
  parseCalendarDate
}=require("./rentalProration");

const APPLICANT_FIELDS=[
  "tenantName",
  "tenantPrevAddress",
  "tenantPhone",
  "tenantEmail"
];

const ALLOWED=new Set([
  ...APPLICANT_FIELDS,
  "managedFinancials",
  "startDate",
  "signingDate",
  "approvedPetCount"
]);

function fail(message){

  throw Object.assign(
    Error(message),{status:400}
  );

}

function parseManagedLeaseRequest(fields){

  if(
    !fields ||
    typeof fields!=="object" ||
    Array.isArray(fields) ||
    fields.managedFinancials!==true ||
    Object.keys(fields).some(
      key=>!ALLOWED.has(key)
    )
  ){
    fail("Invalid managed lease request");
  }

  let approvedPetCount=fields.approvedPetCount;

  if(typeof approvedPetCount==="string"){

    if(!/^(?:0|[1-9]\d?)$/.test(
      approvedPetCount
    )){
      fail("Explicit approved pet count required");
    }

    approvedPetCount=Number(approvedPetCount);
  }

  if(
    !Number.isSafeInteger(approvedPetCount) ||
    approvedPetCount<0 ||
    approvedPetCount>20
  ){
    fail("Invalid approved pet count");
  }

  try{

    parseCalendarDate(fields.startDate);
    parseCalendarDate(fields.signingDate);

  }catch{

    fail("Valid lease dates are required");

  }

  if(fields.signingDate>fields.startDate){
    fail("Signing date must not follow commencement");
  }

  const applicantFields=Object.fromEntries(
    APPLICANT_FIELDS.map(key=>[
      key,fields[key]
    ])
  );

  return {

    applicantFields,

    financialRequest:{
      propertyId:"ziegler",
      offeringId:"ziegler-home",
      commencementDate:fields.startDate,
      signingDate:fields.signingDate,
      approvedPetCount
    }

  };

}

module.exports={
  parseManagedLeaseRequest
};
