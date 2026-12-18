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

const actor=
  "staff:accounts.google.com:123456789012";

function fixture(){

  return {
    scope:"rental-staging",
    store:new MemoryStore()
  };

}

function body(overrides={}){

  return {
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
      defaultDearbornFinancialConfiguration(),

    ...overrides
  };

}

async function publish(crm,input=body()){

  return updateOffering(
    crm,"ziegler-home",input,{actor}
  );

}

function request(overrides={}){

  return {
    propertyId:"ziegler",
    offeringId:"ziegler-home",
    commencementDate:"2026-12-26",
    signingDate:"2026-12-23",
    approvedPetCount:0,
    ...overrides
  };

}

describe("Dearborn lease financial authority",()=>{

  test("requires published financial configuration",
    async()=>{

      await expect(
        prepareDearbornLeaseFinancials(
          fixture(),request()
        )
      ).rejects.toHaveProperty("status",409);

    }
  );

  test("calculates approved first-month rent and signing obligation",
    async()=>{

      const crm=fixture();

      const row=await publish(crm);

      const result=
        await prepareDearbornLeaseFinancials(
          crm,request()
        );

      expect(result).toMatchObject({
        propertyId:"ziegler",
        offeringId:"ziegler-home",
        inventoryVersion:row.version,
        leaseTermMonths:12,
        commencementDate:"2026-12-26",
        signingDate:"2026-12-23",
        approvedPetCount:0,
        monthlyBaseRentCents:155000,
        monthlyPetRentCents:0,
        firstMonthBaseRentCents:30000,
        firstMonthPetRentCents:0,
        securityDepositCents:150000,
        signingCostCents:180000,
        applicationFeeCents:4000,
        applicationFeeIncludedInSigning:false,
        requiresOwnerApproval:true,
        paymentInitiated:false
      });

    }
  );

  test("calculates exact pet rent and partial-month charges",
    async()=>{

      const crm=fixture();

      await publish(crm);

      const result=
        await prepareDearbornLeaseFinancials(
          crm,
          request({approvedPetCount:2})
        );

      expect(result).toMatchObject({
        monthlyBaseRentCents:155000,
        monthlyPetRentCents:20000,
        regularMonthlyPaymentCents:175000,
        firstMonthBaseRentCents:30000,
        firstMonthPetRentCents:3871,
        signingCostCents:183871
      });

    }
  );

  test("new lease estimates use newly published pricing",
    async()=>{

      const crm=fixture();

      const first=await publish(crm);

      const before=
        await prepareDearbornLeaseFinancials(
          crm,
          request({approvedPetCount:2})
        );

      await publish(
        crm,body({
          expectedVersion:first.version,
          rentCents:160000,

          financialConfiguration:{
            ...defaultDearbornFinancialConfiguration(),
            depositCents:140000,
            monthlyPetRentCents:12500,
            applicationFeeCents:4500
          }
        })
      );

      const after=
        await prepareDearbornLeaseFinancials(
          crm,
          request({approvedPetCount:2})
        );

      expect(after).toMatchObject({
        monthlyBaseRentCents:160000,
        monthlyPetRentCents:25000,
        firstMonthBaseRentCents:30968,
        firstMonthPetRentCents:4839,
        securityDepositCents:140000,
        signingCostCents:175807,
        applicationFeeCents:4500
      });

      expect(after.inventoryVersion)
        .not.toBe(before.inventoryVersion);

      expect(before.signingCostCents)
        .toBe(183871);

    }
  );

  test("returns an immutable financial snapshot",
    async()=>{

      const crm=fixture();

      await publish(crm);

      const result=
        await prepareDearbornLeaseFinancials(
          crm,request()
        );

      expect(Object.isFrozen(result)).toBe(true);

    }
  );

  test("rejects another property",
    async()=>{

      const crm=fixture();

      await expect(
        prepareDearbornLeaseFinancials(
          crm,
          request({
            propertyId:"virginia",
            offeringId:"virginia-2a"
          })
        )
      ).rejects.toHaveProperty("status",400);

    }
  );

  test("rejects an unrelated offering",
    async()=>{

      const crm=fixture();

      await expect(
        prepareDearbornLeaseFinancials(
          crm,
          request({
            offeringId:"virginia-2b"
          })
        )
      ).rejects.toHaveProperty("status",400);

    }
  );

  test("rejects stale selected inventory version",
    async()=>{

      const crm=fixture();

      const first=await publish(crm);

      await publish(crm,body({
        expectedVersion:first.version,
        rentCents:160000
      }));

      await expect(
        prepareDearbornLeaseFinancials(
          crm,
          request({
            expectedInventoryVersion:
              first.version
          })
        )
      ).rejects.toHaveProperty("status",409);

    }
  );

  test("accepts the current selected inventory version",
    async()=>{

      const crm=fixture();

      const row=await publish(crm);

      const result=
        await prepareDearbornLeaseFinancials(
          crm,
          request({
            expectedInventoryVersion:
              row.version
          })
        );

      expect(result.inventoryVersion)
        .toBe(row.version);

    }
  );

  test("rejects commencement before managed move-in availability",
    async()=>{

      const crm=fixture();

      await publish(crm,body({
        availableFrom:"2027-01-05"
      }));

      await expect(
        prepareDearbornLeaseFinancials(
          crm,request()
        )
      ).rejects.toHaveProperty("status",400);

    }
  );

  test("rejects an invalid pet count",
    async()=>{

      const crm=fixture();

      await publish(crm);

      await expect(
        prepareDearbornLeaseFinancials(
          crm,
          request({approvedPetCount:3})
        )
      ).rejects.toHaveProperty("status",400);

    }
  );

  test("requires an explicit approved pet count",
    async()=>{

      const crm=fixture();

      await publish(crm);

      const input=request();

      delete input.approvedPetCount;

      await expect(
        prepareDearbornLeaseFinancials(
          crm,input
        )
      ).rejects.toHaveProperty("status",400);

    }
  );

  test("rejects caller-supplied price overrides",
    async()=>{

      const crm=fixture();

      await publish(crm);

      await expect(
        prepareDearbornLeaseFinancials(
          crm,
          request({
            rentCents:100,
            depositCents:100
          })
        )
      ).rejects.toHaveProperty("status",400);

    }
  );

  test("does not invent a holding deposit or cleaning charge",
    async()=>{

      const crm=fixture();

      await publish(crm);

      const result=
        await prepareDearbornLeaseFinancials(
          crm,request()
        );

      expect(result.holdingDepositCreditCents)
        .toBe(0);

      expect(result)
        .not.toHaveProperty("cleaningFeeCents");

      expect(result)
        .not.toHaveProperty("holdingDepositCents");

    }
  );

  test("preserves exact cents for future lease rendering",
    async()=>{

      const crm=fixture();

      await publish(crm,body({
        rentCents:159950
      }));

      const result=
        await prepareDearbornLeaseFinancials(
          crm,request()
        );

      expect(result.monthlyBaseRentCents)
        .toBe(159950);

      expect(result.firstMonthBaseRentCents)
        .toBe(30958);

    }
  );

  test("does not modify inventory or create payment records",
    async()=>{

      const crm=fixture();

      const row=await publish(crm);

      const before=await crm.store.get(
        "rentalinventory","ziegler-home"
      );

      await prepareDearbornLeaseFinancials(
        crm,request()
      );

      const after=await crm.store.get(
        "rentalinventory","ziegler-home"
      );

      expect(after).toEqual(before);
      expect(after.version).toBe(row.version);

      expect(
        await crm.store.list("audits")
      ).toHaveLength(1);

      expect(
        await crm.store.list("payments")
      ).toEqual([]);

    }
  );

});
