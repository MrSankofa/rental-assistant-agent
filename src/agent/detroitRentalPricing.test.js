"use strict";

const {
  getDetroitRentalPricing
}=require("./detroitRentalPricing");

describe("Phase 29 Detroit rental pricing",()=>{

  test.each([
    ["12-month",60000,25000,85000,89000],
    ["6-month",65000,25000,90000,94000],
    ["month-to-month",70000,15000,85000,89000]
  ])(
    "calculates %s lease pricing",
    (term,rent,deposit,signing,total)=>{

      const result=getDetroitRentalPricing(
        "virginia",{leaseTerm:term}
      );

      expect(result.found).toBe(true);
      expect(result.options).toHaveLength(1);

      expect(result.options[0]).toMatchObject({
        leaseTerm:term,
        monthlyRentCents:rent,
        depositCents:deposit,
        standardSigningCostCents:signing,
        standardInitialExpenditureCents:total
      });

      expect(result.applicationFeeCents)
        .toBe(4000);
    }
  );

  test.each([
    "1A","1B","1C","2A","2B","2C"
  ])("uniform room pricing for %s",room=>{

    const result=getDetroitRentalPricing(
      "virginia",{room}
    );

    expect(result.found).toBe(true);
    expect(result.room).toBe(room);

    expect(result.options.map(
      o=>o.monthlyRentCents
    )).toEqual([60000,65000,70000]);
  });

  test("returns all approved lease options",()=>{

    const result=getDetroitRentalPricing(
      "virginia"
    );

    expect(result.options).toHaveLength(3);
    expect(result.currency).toBe("USD");
  });

  test("separates Zillow fee from signing payment",()=>{

    const result=getDetroitRentalPricing(
      "virginia"
    );

    for(const option of result.options){

      expect(option.standardSigningCostCents)
        .toBe(
          option.monthlyRentCents+
          option.depositCents
        );

      expect(
        option.standardInitialExpenditureCents
      ).toBe(
        option.standardSigningCostCents+4000
      );
    }
  });

  test("does not invent a proration formula",()=>{

    const result=getDetroitRentalPricing(
      "virginia",{
        leaseTerm:"12-month",
        moveInDate:"2026-12-26"
      }
    );

    expect(result.proration).toMatchObject({
      applicable:true,
      exactAmountConfirmed:false
    });

    expect(result.actualSigningCostCents)
      .toBeNull();

    expect(result.options[0])
      .not.toHaveProperty("proratedRentCents");
  });

  test("does not imply an available vacancy",()=>{

    const result=getDetroitRentalPricing(
      "virginia",{room:"2A"}
    );

    expect(result.availabilityConfirmed)
      .toBe(false);

    expect(result).not.toHaveProperty(
      "availableFrom"
    );

    expect(result).not.toHaveProperty(
      "listingUrl"
    );
  });

  test("does not share Detroit pricing with Dearborn Heights",()=>{

    expect(
      getDetroitRentalPricing("ziegler").found
    ).toBe(false);
  });

  test.each([
    "2D","3A","unknown","../contacts"
  ])("rejects invalid room %s",room=>{

    expect(
      getDetroitRentalPricing(
        "virginia",{room}
      ).found
    ).toBe(false);
  });

  test.each([
    "free","weekly","24-month","invalid"
  ])("rejects unsupported lease %s",leaseTerm=>{

    expect(
      getDetroitRentalPricing(
        "virginia",{leaseTerm}
      ).found
    ).toBe(false);
  });

  test("returns independent pricing objects",()=>{

    const first=getDetroitRentalPricing(
      "virginia"
    );

    first.options[0].monthlyRentCents=1;

    expect(
      getDetroitRentalPricing(
        "virginia"
      ).options[0].monthlyRentCents
    ).toBe(60000);
  });
});
