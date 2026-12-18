"use strict";

const {
  calculateDearbornMoveIn,
  getDearbornRentalPricing
}=require("./dearbornRentalPricing");

function pricing(overrides={}){
  return {
    ...getDearbornRentalPricing("ziegler"),
    ...overrides
  };
}

function calculate(configuration){
  return calculateDearbornMoveIn({
    commencementDate:"2026-12-26",
    approvedPetCount:1,
    pricing:configuration
  });
}

describe("Dearborn calculator pricing validation",()=>{

  test.each([
    ["monthlyRentCents",-1],
    ["monthlyRentCents",0],
    ["monthlyRentCents",1.5],
    ["monthlyRentCents","155000"],
    ["depositCents",-1],
    ["depositCents",999999],
    ["depositCents",NaN],
    ["monthlyPetRentCents",-1],
    ["monthlyPetRentCents",Infinity],
    ["applicationFeeCents",-1],
    ["applicationFeeCents",undefined],
    ["leaseTermMonths",0],
    ["maximumPets",-1],
    ["maximumPets",100],
    ["maximumPetWeightPounds",0],
    ["maximumOccupancy",0],
    ["earliestMoveIn","tomorrow"],
    ["earliestShowing","2027-02-30"],
    ["holdingDepositCents",50000],
    ["propertyId","virginia"],
    ["offeringId","virginia-2a"]
  ])("rejects invalid pricing %s=%p",(key,value)=>{

    expect(()=>{
      calculate(pricing({
        [key]:value
      }));
    }).toThrow();

  });

  test("rejects missing configuration",()=>{

    expect(()=>{
      calculate(null);
    }).toThrow();

  });

  test("rejects incomplete configuration",()=>{

    expect(()=>{
      calculate({
        monthlyRentCents:155000
      });
    }).toThrow();

  });

  test("valid managed pricing produces exact estimates",()=>{

    const result=calculate(
      pricing({
        monthlyRentCents:160000,
        depositCents:140000,
        monthlyPetRentCents:12500,
        applicationFeeCents:4500
      })
    );

    expect(result).toMatchObject({
      monthlyBaseRentCents:160000,
      firstMonthBaseRentCents:30968,
      firstMonthPetRentCents:2419,
      signingCostCents:173387,
      initialExpenditureCents:177887
    });

  });

});
