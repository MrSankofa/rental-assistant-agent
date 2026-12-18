"use strict";

const {
  getDearbornRentalPricing,
  calculateDearbornMoveIn
}=require("./dearbornRentalPricing");

describe("Dearborn Heights approved rental pricing",()=>{

  test("contains approved property financial terms",()=>{
    const pricing=getDearbornRentalPricing("ziegler");

    expect(pricing).toMatchObject({
      found:true,
      propertyId:"ziegler",
      offeringId:"ziegler-home",
      monthlyRentCents:155000,
      depositCents:150000,
      applicationFeeCents:4000,
      monthlyPetRentCents:10000,
      maximumPets:2,
      maximumPetWeightPounds:40,
      maximumOccupancy:4,
      leaseTermMonths:12,
      earliestMoveIn:"2026-12-26",
      earliestShowing:"2026-12-23",
      holdingDepositCents:null
    });
  });

  test("does not expose Dearborn pricing for Detroit",()=>{
    expect(
      getDearbornRentalPricing("virginia").found
    ).toBe(false);
  });

  test.each([
    [0,155000,305000,309000],
    [1,165000,315000,319000],
    [2,175000,325000,329000]
  ])(
    "full month with %i approved pets",
    (pets,monthly,signing,total)=>{
      const result=calculateDearbornMoveIn({
        commencementDate:"2027-01-01",
        approvedPetCount:pets
      });

      expect(result).toMatchObject({
        regularMonthlyPaymentCents:monthly,
        securityDepositCents:150000,
        signingCostCents:signing,
        initialExpenditureCents:total,
        applicationFeeCents:4000
      });
    }
  );

  test.each([
    [0,0,180000],
    [1,1935,181935],
    [2,3871,183871]
  ])(
    "December commencement with %i approved pets",
    (pets,petRent,signing)=>{
      const result=calculateDearbornMoveIn({
        signingDate:"2026-12-23",
        commencementDate:"2026-12-26",
        approvedPetCount:pets
      });

      expect(result).toMatchObject({
        firstMonthBaseRentCents:30000,
        firstMonthPetRentCents:petRent,
        securityDepositCents:150000,
        signingCostCents:signing,
        holdingDepositCreditCents:0,
        subsequentMonthRentIncluded:false
      });
    }
  );

  test.each([-1,3,1.5,"1",null])(
    "rejects invalid approved pet count %s",
    approvedPetCount=>{
      expect(()=>{
        calculateDearbornMoveIn({
          commencementDate:"2026-12-26",
          approvedPetCount
        });
      }).toThrow();
    }
  );

  test("rejects commencement before approved availability",()=>{
    expect(()=>{
      calculateDearbornMoveIn({
        commencementDate:"2026-12-25"
      });
    }).toThrow();
  });

  test("rejects signing after commencement",()=>{
    expect(()=>{
      calculateDearbornMoveIn({
        signingDate:"2026-12-27",
        commencementDate:"2026-12-26"
      });
    }).toThrow();
  });

  test("supports the next calendar month and leap years",()=>{
    const result=calculateDearbornMoveIn({
      commencementDate:"2028-02-29",
      approvedPetCount:1
    });

    expect(result.firstMonthBaseRentCents).toBe(5345);
    expect(result.firstMonthPetRentCents).toBe(345);
    expect(result.signingCostCents).toBe(155690);
  });

  test("does not assess cleaning or additional pet deposits",()=>{
    const result=calculateDearbornMoveIn({
      commencementDate:"2027-01-01",
      approvedPetCount:2
    });

    expect(result.securityDepositCents).toBe(150000);
    expect(result.signingCostCents).toBe(325000);
    expect(result.paymentInitiated).toBe(false);
    expect(result.requiresOwnerApproval).toBe(true);
  });

});
