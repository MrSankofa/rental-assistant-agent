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
        "virginia",{room:"2A",leaseTerm:term}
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
    ["1A",[60000,65000,70000]],
    ["2A",[60000,65000,70000]],
    ["2B",[70000,82500]],
    ["1B",null],
    ["1C",null],
    ["2C",null]
  ])("room-specific pricing for %s",(room,expected)=>{

    const result=getDetroitRentalPricing(
      "virginia",{room}
    );

    if(expected===null){
      expect(result.found).toBe(false);
      expect(result.message).toMatch(/not confirmed/i);
      expect(result).not.toHaveProperty("options");
      return;
    }

    expect(result.found).toBe(true);
    expect(result.room).toBe(room);

    expect(result.options.map(
      o=>o.monthlyRentCents
    )).toEqual(expected);
  });

  test("returns room-specific catalog when no room is selected",()=>{

    const result=getDetroitRentalPricing(
      "virginia"
    );

    expect(result.found).toBe(true);
    expect(result.currency).toBe("USD");
    expect(result).not.toHaveProperty("options");

    expect(result.rooms.map(r=>r.room))
      .toEqual(["1A","2A","2B"]);

    expect(result.unconfirmedRooms)
      .toEqual(["1B","1C","2C"]);
  });

  test("separates Zillow fee from signing payment",()=>{

    const result=getDetroitRentalPricing(
      "virginia",{room:"2A"}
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
        room:"2A",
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
      "virginia",{room:"2A"}
    );

    first.options[0].monthlyRentCents=1;

    expect(
      getDetroitRentalPricing(
        "virginia",{room:"2A"}
      ).options[0].monthlyRentCents
    ).toBe(60000);
  });
});

describe("Phase 29 confirmed room-specific pricing",()=>{

  test.each([
    ["12-month",70000,25000,95000,99000],
    ["month-to-month",82500,15000,97500,101500]
  ])("Room 2B calculates %s",
    (leaseTerm,rent,deposit,signing,total)=>{

      const result=getDetroitRentalPricing(
        "virginia",{room:"2B",leaseTerm}
      );

      expect(result.found).toBe(true);

      expect(result.options).toHaveLength(1);

      expect(result.options[0]).toMatchObject({
        leaseTerm,
        monthlyRentCents:rent,
        depositCents:deposit,
        standardSigningCostCents:signing,
        standardInitialExpenditureCents:total
      });
    }
  );

  test("Room 2B does not offer six-month leases",()=>{

    const result=getDetroitRentalPricing(
      "virginia",{
        room:"2B",
        leaseTerm:"6-month"
      }
    );

    expect(result.found).toBe(false);
    expect(result.message).toMatch(/not offered/i);
    expect(result).not.toHaveProperty("options");
  });

  test("catalog filters rooms by requested term",()=>{

    const result=getDetroitRentalPricing(
      "virginia",{leaseTerm:"6-month"}
    );

    expect(result.rooms.map(r=>r.room))
      .toEqual(["1A","2A"]);

    expect(result.unsupportedRooms)
      .toEqual(["2B"]);

    expect(result.unconfirmedRooms)
      .toEqual(["1B","1C","2C"]);
  });

  test("catalog does not collapse differing room prices",()=>{

    const result=getDetroitRentalPricing(
      "virginia",{leaseTerm:"12-month"}
    );

    expect(result.rooms.map(r=>[
      r.room,
      r.options[0].monthlyRentCents
    ])).toEqual([
      ["1A",60000],
      ["2A",60000],
      ["2B",70000]
    ]);

    expect(result).not.toHaveProperty("options");
  });

  test("catalog preserves fee and availability boundaries",()=>{

    const result=getDetroitRentalPricing("virginia");

    expect(result.applicationFeeCents).toBe(4000);
    expect(result.applicationFeeRecipient).toBe("Zillow");
    expect(result.availabilityConfirmed).toBe(false);
    expect(result.actualSigningCostCents).toBeNull();

    for(const room of result.rooms){

      for(const option of room.options){

        expect(option.standardInitialExpenditureCents)
          .toBe(
            option.monthlyRentCents+
            option.depositCents+
            4000
          );
      }
    }
  });

  test("catalog results cannot mutate approved pricing",()=>{

    const result=getDetroitRentalPricing("virginia");

    result.rooms[2].options[0].monthlyRentCents=1;

    expect(
      getDetroitRentalPricing(
        "virginia",{room:"2B"}
      ).options[0].monthlyRentCents
    ).toBe(70000);
  });

  test("unknown room pricing never falls back to another room",()=>{

    const result=getDetroitRentalPricing(
      "virginia",{
        room:"2C",
        leaseTerm:"12-month"
      }
    );

    expect(result.found).toBe(false);
    expect(result).not.toHaveProperty("options");
  });

});
