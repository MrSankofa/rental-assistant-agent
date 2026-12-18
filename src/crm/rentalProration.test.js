"use strict";

const {
  prorateMonthlyCents
}=require("./rentalProration");

describe("Approved calendar-day rental proration",()=>{

  test.each([
    [155000,"2026-12-01",155000],
    [155000,"2026-12-26",30000],
    [155000,"2026-12-31",5000],
    [155000,"2027-01-15",85000],
    [155000,"2027-02-15",77500],
    [155000,"2028-02-29",5345],
    [155000,"2027-04-16",77500],
    [10000,"2026-12-26",1935],
    [20000,"2026-12-26",3871],
    [0,"2026-12-26",0]
  ])(
    "prorates %i cents beginning %s",
    (monthly,date,expected)=>{
      expect(
        prorateMonthlyCents(monthly,date)
      ).toBe(expected);
    }
  );

  test.each([
    "2027-02-29",
    "2026-12-32",
    "2026-13-01",
    "2026-00-01",
    "2026-12-00",
    "December 26",
    "2026-12-26T12:00:00Z",
    null
  ])("rejects invalid date %s",date=>{
    expect(()=>{
      prorateMonthlyCents(155000,date);
    }).toThrow();
  });

  test.each([
    -1,1.25,NaN,Infinity,
    "155000",Number.MAX_SAFE_INTEGER+1
  ])("rejects invalid monetary amount %s",value=>{
    expect(()=>{
      prorateMonthlyCents(value,"2026-12-26");
    }).toThrow();
  });

  test("rounds half cents upward",()=>{
    expect(
      prorateMonthlyCents(1,"2027-04-16")
    ).toBe(1);
  });

});
