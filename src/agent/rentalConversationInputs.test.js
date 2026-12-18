"use strict";

const {
  extractCommencementDates,
  extractPetCount
}=require("./rentalConversationInputs");

const options={
  referenceDate:"2026-12-18"
};

describe("Rental conversation date interpretation",()=>{

  test.each([
    ["December 26","2026-12-26"],
    ["December 26th","2026-12-26"],
    ["Dec 26","2026-12-26"],
    ["December 26, 2026","2026-12-26"],
    ["December 26 2026","2026-12-26"],
    ["2026-12-26","2026-12-26"],
    ["the day after Christmas","2026-12-26"],
    ["January 1","2027-01-01"],
    ["January 15th","2027-01-15"],
    ["February 29, 2028","2028-02-29"]
  ])("interprets %s",(text,expected)=>{

    expect(
      extractCommencementDates(
        text,options
      ).dates
    ).toEqual([expected]);

  });

  test("does not normalize invalid calendar dates",()=>{
    expect(
      extractCommencementDates(
        "February 30, 2027",options
      ).invalid
    ).toBe(true);
  });

  test("invalid ISO dates fail closed",()=>{
    expect(
      extractCommencementDates(
        "2027-02-29",options
      ).invalid
    ).toBe(true);
  });

  test("preserves explicit past dates for later validation",()=>{
    expect(
      extractCommencementDates(
        "December 1, 2026",options
      ).dates
    ).toEqual(["2026-12-01"]);
  });

  test("multiple dates are not silently resolved",()=>{
    expect(
      extractCommencementDates(
        "Sign December 23 and move December 26",
        options
      ).dates
    ).toEqual([
      "2026-12-23",
      "2026-12-26"
    ]);
  });

  test.each([
    "next month",
    "next Friday",
    "the 26th",
    "tomorrow"
  ])("unsupported dates require clarification: %s",text=>{

    expect(
      extractCommencementDates(
        text,options
      ).requiresClarification
    ).toBe(true);

  });

  test("does not invent a date when none was supplied",()=>{
    expect(
      extractCommencementDates(
        "What is the monthly rent?",options
      ).dates
    ).toEqual([]);
  });

});

describe("Rental conversation pet interpretation",()=>{

  test.each([
    ["no pets",0],
    ["I have zero pets",0],
    ["I have 1 pet",1],
    ["I have one dog",1],
    ["I have two dogs",2],
    ["I have two cats",2],
    ["I have my dog",1],
    ["I have a dog",1],
    ["I have a cat",1],
    ["one dog and one cat",2],
    ["two dogs and one cat",3],
    ["3 pets",3]
  ])("interprets %s",(text,expected)=>{

    expect(
      extractPetCount(text)
    ).toBe(expected);

  });

  test.each([
    "I have pets",
    "I have some dogs",
    "I might have one or two pets",
    "I have 2 pets and one dog",
    "I have no pets except a cat",
    "I have a service animal",
    "I have an assistance dog",
    "I have an emotional support animal",
    "I have 1.5 pets"
  ])("does not guess: %s",text=>{

    expect(
      extractPetCount(text)
    ).toBeNull();

  });

});
