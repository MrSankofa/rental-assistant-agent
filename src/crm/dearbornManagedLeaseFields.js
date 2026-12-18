"use strict";

const {
  parseCalendarDate
}=require("./rentalProration");

const {
  centsToMoney
}=require("./leaseFinancials");

function fail(message){

  throw Object.assign(
    Error(message),{status:400}
  );

}

function calculateLeaseEndDate(startDate,months){

  parseCalendarDate(startDate);

  if(
    !Number.isSafeInteger(months) ||
    months<1 ||
    months>120
  ){
    fail("Invalid lease duration");
  }

  const start=new Date(
    startDate+"T00:00:00Z"
  );

  const day=start.getUTCDate();

  const anniversary=new Date(
    start.getTime()
  );

  anniversary.setUTCDate(1);

  anniversary.setUTCMonth(
    anniversary.getUTCMonth()+months
  );

  const expectedMonth=
    anniversary.getUTCMonth();

  anniversary.setUTCDate(day);

  if(
    anniversary.getUTCMonth()!==expectedMonth
  ){
    fail(
      "Lease end date requires owner confirmation"
    );
  }

  anniversary.setUTCDate(
    anniversary.getUTCDate()-1
  );

  const result=
    anniversary.toISOString().slice(0,10);

  parseCalendarDate(result);

  return result;

}

function managedLeaseFields(snapshot){

  if(
    !snapshot ||
    snapshot.propertyId!=="ziegler" ||
    snapshot.offeringId!=="ziegler-home" ||
    snapshot.snapshotSchemaVersion!==1 ||
    snapshot.financialAuthority!==
      "published-managed-inventory" ||
    typeof snapshot.inventoryVersion!=="string" ||
    !snapshot.inventoryVersion ||
    snapshot.paymentInitiated!==false ||
    snapshot.applicationFeeIncludedInSigning!==false ||
    snapshot.holdingDepositCreditCents!==0
  ){
    fail("Verified lease financial snapshot required");
  }

  const moneyFields=[
    "monthlyBaseRentCents",
    "monthlyPetRentCents",
    "firstMonthBaseRentCents",
    "firstMonthPetRentCents",
    "securityDepositCents",
    "regularMonthlyPaymentCents",
    "signingCostCents"
  ];

  for(const key of moneyFields){

    if(
      !Number.isSafeInteger(snapshot[key]) ||
      snapshot[key]<0
    ){
      fail("Invalid lease snapshot amount: "+key);
    }

  }

  if(
    !Number.isSafeInteger(snapshot.approvedPetCount) ||
    snapshot.approvedPetCount<0 ||
    snapshot.monthlyBaseRentCents<=0
  ){
    fail("Invalid lease financial snapshot");
  }

  if(
    snapshot.firstMonthBaseRentCents>
      snapshot.monthlyBaseRentCents ||
    snapshot.firstMonthPetRentCents>
      snapshot.monthlyPetRentCents ||
    (
      snapshot.approvedPetCount===0 &&
      snapshot.monthlyPetRentCents!==0
    )
  ){
    fail("Invalid first-month lease charges");
  }

  const monthly=
    snapshot.monthlyBaseRentCents+
    snapshot.monthlyPetRentCents;

  const firstMonth=
    snapshot.firstMonthBaseRentCents+
    snapshot.firstMonthPetRentCents;

  const signing=
    firstMonth+
    snapshot.securityDepositCents;

  if(
    !Number.isSafeInteger(monthly) ||
    !Number.isSafeInteger(signing) ||
    monthly!==snapshot.regularMonthlyPaymentCents ||
    signing!==snapshot.signingCostCents
  ){
    fail("Lease financial snapshot does not reconcile");
  }

  parseCalendarDate(snapshot.signingDate);

  parseCalendarDate(snapshot.commencementDate);

  if(
    snapshot.signingDate>
    snapshot.commencementDate
  ){
    fail("Invalid lease signing date");
  }

  return Object.freeze({

    rentAmount:
      centsToMoney(snapshot.monthlyBaseRentCents),

    depositAmount:
      centsToMoney(snapshot.securityDepositCents),

    totalAmount:
      centsToMoney(signing),

    firstMonthRentAmount:
      centsToMoney(snapshot.firstMonthBaseRentCents),

    approvedPetCount:
      String(snapshot.approvedPetCount),

    monthlyPetRentAmount:
      centsToMoney(snapshot.monthlyPetRentCents),

    firstMonthPetRentAmount:
      centsToMoney(snapshot.firstMonthPetRentCents),

    regularMonthlyPaymentAmount:
      centsToMoney(monthly),

    firstMonthPaymentAmount:
      centsToMoney(firstMonth),

    leaseTermMonths:
      String(snapshot.leaseTermMonths),

    startDate:
      snapshot.commencementDate,

    endDate:
      calculateLeaseEndDate(
        snapshot.commencementDate,
        snapshot.leaseTermMonths
      ),

    signingDate:
      snapshot.signingDate

  });

}

module.exports={
  managedLeaseFields,
  calculateLeaseEndDate
};
