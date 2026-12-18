"use strict";

const {
  MemoryStore
}=require("./storage");

const {
  updateOffering
}=require("./rentalInventory");

const {
  defaultDearbornFinancialConfiguration
}=require("./rentalFinancialConfiguration");

const {
  prepareDearbornLeaseFinancials
}=require("./dearbornLeaseFinancialAuthority");

const {
  managedLeaseFields,
  calculateLeaseEndDate
}=require("./dearbornManagedLeaseFields");

const actor=
  "staff:accounts.google.com:123456789012";

async function snapshot(overrides={}){

  const crm={
    scope:"rental-staging",
    store:new MemoryStore()
  };

  await updateOffering(
    crm,"ziegler-home",{
      rentCents:155000,
      acceptingInquiries:true,
      moveInStatus:"future",
      availableFrom:"2026-12-26",
      acceptingTourRequests:true,
      acceptingApplications:false,
      listingUrl:null,
      confirmed:true,
      expectedVersion:null,

      financialConfiguration:
        defaultDearbornFinancialConfiguration()
    },{actor}
  );

  return prepareDearbornLeaseFinancials(
    crm,{
      propertyId:"ziegler",
      offeringId:"ziegler-home",
      commencementDate:"2026-12-26",
      signingDate:"2026-12-23",
      approvedPetCount:2,
      ...overrides
    }
  );

}

describe("Managed Dearborn lease field projection",()=>{

  test("projects exact approved financial amounts",
    async()=>{

      const result=managedLeaseFields(
        await snapshot()
      );

      expect(result).toMatchObject({
        rentAmount:"1550.00",
        depositAmount:"1500.00",
        totalAmount:"1838.71",
        firstMonthRentAmount:"300.00",
        approvedPetCount:"2",
        monthlyPetRentAmount:"200.00",
        firstMonthPetRentAmount:"38.71",
        regularMonthlyPaymentAmount:"1750.00",
        firstMonthPaymentAmount:"338.71",
        leaseTermMonths:"12",
        startDate:"2026-12-26",
        endDate:"2027-12-25",
        signingDate:"2026-12-23"
      });

    }
  );

  test("zero-pet lease preserves zero pet charges",
    async()=>{

      const result=managedLeaseFields(
        await snapshot({
          approvedPetCount:0
        })
      );

      expect(result).toMatchObject({
        approvedPetCount:"0",
        monthlyPetRentAmount:"0.00",
        firstMonthPetRentAmount:"0.00",
        regularMonthlyPaymentAmount:"1550.00",
        totalAmount:"1800.00"
      });

    }
  );

  test("excludes application fees from lease signing totals",
    async()=>{

      const result=managedLeaseFields(
        await snapshot()
      );

      expect(result.totalAmount).toBe("1838.71");

      expect(result)
        .not.toHaveProperty("applicationFeeAmount");

    }
  );

  test("does not invent holding or cleaning charges",
    async()=>{

      const result=managedLeaseFields(
        await snapshot()
      );

      for(const key of [
        "holdingDepositAmount",
        "holdingDepositPaidAmount",
        "cleaningFeeAmount"
      ]){

        expect(result)
          .not.toHaveProperty(key);

      }

    }
  );

  test("rejects an unrelated property snapshot",
    async()=>{

      const result=await snapshot();

      expect(()=>{
        managedLeaseFields({
          ...result,
          propertyId:"virginia"
        });
      }).toThrow();

    }
  );

  test("rejects an altered signing obligation",
    async()=>{

      const result=await snapshot();

      expect(()=>{
        managedLeaseFields({
          ...result,
          signingCostCents:100
        });
      }).toThrow();

    }
  );

  test("rejects an altered regular monthly payment",
    async()=>{

      const result=await snapshot();

      expect(()=>{
        managedLeaseFields({
          ...result,
          regularMonthlyPaymentCents:100
        });
      }).toThrow();

    }
  );

  test("rejects invalid monetary values",
    async()=>{

      const result=await snapshot();

      expect(()=>{
        managedLeaseFields({
          ...result,
          monthlyBaseRentCents:NaN
        });
      }).toThrow();

    }
  );

  test("rejects missing financial provenance",
    async()=>{

      const result=await snapshot();

      expect(()=>{
        managedLeaseFields({
          ...result,
          inventoryVersion:null
        });
      }).toThrow();

    }
  );

  test("does not mutate the accepted snapshot",
    async()=>{

      const result=await snapshot();

      const before=JSON.stringify(result);

      managedLeaseFields(result);

      expect(JSON.stringify(result)).toBe(before);

    }
  );

});

describe("Managed lease calendar duration",()=>{

  test.each([
    ["2026-12-26",12,"2027-12-25"],
    ["2027-01-01",12,"2027-12-31"],
    ["2027-01-15",6,"2027-07-14"],
    ["2027-02-01",1,"2027-02-28"],
    ["2028-02-01",1,"2028-02-29"]
  ])("calculates ordinary lease end %s plus %i months",
    (start,months,expected)=>{

      expect(
        calculateLeaseEndDate(start,months)
      ).toBe(expected);

    }
  );

  test.each([
    ["2027-01-31",1],
    ["2028-02-29",12],
    ["2027-08-31",6]
  ])("requires staff review for ambiguous month boundaries",
    (start,months)=>{

      expect(()=>{
        calculateLeaseEndDate(start,months);
      }).toThrow();

    }
  );

  test.each([
    0,-1,1.5,"12",null,121
  ])("rejects invalid lease duration %p",
    months=>{

      expect(()=>{
        calculateLeaseEndDate(
          "2026-12-26",months
        );
      }).toThrow();

    }
  );

  test("rejects invalid commencement date",()=>{

    expect(()=>{
      calculateLeaseEndDate(
        "2027-02-30",12
      );
    }).toThrow();

  });

});
