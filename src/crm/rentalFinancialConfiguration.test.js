"use strict";

const {
  defaultDearbornFinancialConfiguration,
  validateDearbornFinancialConfiguration
}=require("./rentalFinancialConfiguration");

function configuration(overrides={}){
  return {
    ...defaultDearbornFinancialConfiguration(),
    ...overrides
  };
}

describe("Dearborn managed financial configuration",()=>{

  test("preserves owner-approved initial terms",()=>{
    expect(
      defaultDearbornFinancialConfiguration()
    ).toEqual({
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
  });

  test("allows validated landlord price changes",()=>{
    expect(
      validateDearbornFinancialConfiguration(
        configuration({
          depositCents:140000,
          monthlyPetRentCents:12500
        }),
        160000
      )
    ).toMatchObject({
      depositCents:140000,
      monthlyPetRentCents:12500
    });
  });

  test("accepts zero optional charges",()=>{
    expect(
      validateDearbornFinancialConfiguration(
        configuration({
          depositCents:0,
          monthlyPetRentCents:0,
          applicationFeeCents:0
        }),
        155000
      )
    ).toMatchObject({
      depositCents:0,
      monthlyPetRentCents:0,
      applicationFeeCents:0
    });
  });

  test.each([
    -1,1.5,"10000",null,NaN,Infinity
  ])("rejects invalid pet rent %p",value=>{

    expect(()=>{
      validateDearbornFinancialConfiguration(
        configuration({
          monthlyPetRentCents:value
        }),
        155000
      );
    }).toThrow();

  });

  test("rejects a deposit above the configured safety limit",()=>{
    expect(()=>{
      validateDearbornFinancialConfiguration(
        configuration({
          depositCents:240001
        }),
        160000
      );
    }).toThrow();
  });

  test("allows a deposit equal to the configured safety limit",()=>{
    expect(
      validateDearbornFinancialConfiguration(
        configuration({
          depositCents:240000
        }),
        160000
      ).depositCents
    ).toBe(240000);
  });

  test.each([
    0,-1,1.5,"12",null,121
  ])("rejects invalid lease duration %p",value=>{

    expect(()=>{
      validateDearbornFinancialConfiguration(
        configuration({
          leaseTermMonths:value
        }),
        155000
      );
    }).toThrow();

  });

  test.each([
    "tomorrow",
    "2027-02-29",
    "2026-12-32",
    null
  ])("rejects invalid showing date %p",value=>{

    expect(()=>{
      validateDearbornFinancialConfiguration(
        configuration({
          earliestShowing:value
        }),
        155000
      );
    }).toThrow();

  });

  test("rejects unsupported schema versions",()=>{
    expect(()=>{
      validateDearbornFinancialConfiguration(
        configuration({
          schemaVersion:2
        }),
        155000
      );
    }).toThrow();
  });

  test("rejects unexpected financial fields",()=>{
    expect(()=>{
      validateDearbornFinancialConfiguration(
        configuration({
          holdingDepositCents:50000
        }),
        155000
      );
    }).toThrow();
  });

  test("rejects missing configuration fields",()=>{
    const input=configuration();

    delete input.depositCents;

    expect(()=>{
      validateDearbornFinancialConfiguration(
        input,155000
      );
    }).toThrow();
  });

  test("rejects a second independent base rent",()=>{
    expect(()=>{
      validateDearbornFinancialConfiguration(
        configuration({
          monthlyRentCents:180000
        }),
        155000
      );
    }).toThrow();
  });

  test("returns independent default objects",()=>{
    const first=defaultDearbornFinancialConfiguration();

    first.depositCents=1;

    expect(
      defaultDearbornFinancialConfiguration()
        .depositCents
    ).toBe(150000);
  });

  test("returns an immutable validated configuration",()=>{
    const result=
      validateDearbornFinancialConfiguration(
        configuration(),155000
      );

    expect(Object.isFrozen(result)).toBe(true);
  });

});
