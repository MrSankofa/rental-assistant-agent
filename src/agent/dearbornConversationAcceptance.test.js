"use strict";

const {
  renderFinancialResponse
}=require("./financialResponseGrounding");

const {
  renderGroundedListings
}=require("./roomListingGrounding");

const inventory=[{
  propertyId:"ziegler",
  offeringId:"ziegler-home",
  rentalType:"entire-residence",
  monthlyRent:1550,
  moveInStatus:"future",
  availableFrom:"2026-12-26",
  acceptingInquiries:true,
  acceptingTourRequests:true,
  acceptingApplications:false
}];

function render(question,overrides={}){
  return renderFinancialResponse({
    question,
    answer:"Unverified model claim: $999.",
    inventory,
    verifiedProspect:{
      propertyId:"ziegler"
    },
    followUpFormAvailable:true,
    ...overrides
  });
}

describe("Dearborn Heights realistic conversations",()=>{

  beforeEach(()=>{
    jest.useFakeTimers();

    jest.setSystemTime(
      new Date("2026-12-18T18:00:00Z")
    );
  });

  afterEach(()=>{
    jest.useRealTimers();
  });

  test("natural date and two dogs produce exact quote",()=>{

    const answer=render(
      "How much would it cost to move in December 26 with two dogs?"
    );

    expect(answer).toContain("$1,838.71");
    expect(answer).toContain("$38.71");
    expect(answer).not.toContain("$999");

  });

  test("day after Christmas with my dog",()=>{

    const answer=render(
      "What would it cost to move in the day after Christmas with my dog?"
    );

    expect(answer).toContain("$1,819.35");

  });

  test("unresolved relative date does not produce a dated quote",()=>{

    const answer=render(
      "What is the move-in cost next Friday with no pets?"
    );

    expect(answer).toMatch(
      /commencement date/i
    );

    expect(answer).not.toContain("$1,800");

  });

  test("invalid natural date requires correction",()=>{

    const answer=render(
      "What would it cost to move in February 30 with no pets?"
    );

    expect(answer).toMatch(/valid.*date/i);

    expect(answer).not.toContain(
      "Illustrative estimate"
    );

  });

  test("multiple dates are not interpreted as one commencement",()=>{

    const answer=render(
      "What is the cost if I sign December 23 and move in December 26 with no pets?"
    );

    expect(answer).toMatch(
      /identify.*commencement date/i
    );

    expect(answer).not.toContain("$1,800");

  });

  test("pet count remains unknown when ambiguous",()=>{

    const answer=render(
      "Move-in cost December 26 with one or two pets"
    );

    expect(answer).toMatch(
      /how many approved pets/i
    );

    expect(answer).not.toContain("$1,819.35");

  });

  test("three pets cannot receive an authorized quote",()=>{

    const answer=render(
      "Move-in cost December 26 with three dogs"
    );

    expect(answer).toMatch(
      /up to two approved pets/i
    );

    expect(answer).not.toContain(
      "Illustrative estimate"
    );

  });

  test("mixed financial and cleaning inquiry retains both answers",()=>{

    const answer=render(
      "What is the monthly rent and is there a cleaning fee?"
    );

    expect(answer).toContain("$1,550");
    expect(answer).toMatch(/legal review/i);

  });

  test("mixed rent and holding deposit inquiry retains both answers",()=>{

    const answer=render(
      "What is the monthly rent and holding deposit?"
    );

    expect(answer).toContain("$1,550");

    expect(answer).toMatch(
      /holding deposit.*not confirmed/i
    );

  });

  test("cleaning-only question does not introduce signing totals",()=>{

    const answer=render(
      "What is the cleaning fee?"
    );

    expect(answer).toMatch(/legal review/i);
    expect(answer).not.toContain("$3,050");

  });

  test("assistance animals never receive an ordinary pet quote",()=>{

    const answer=render(
      "Move-in cost December 26 with my emotional support dog"
    );

    expect(answer).toMatch(
      /assistance animals/i
    );

    expect(answer).not.toContain("$1,819.35");

  });

});

describe("Dearborn Heights application isolation",()=>{

  const detroitUrl=
    "https://www.zillow.com/homedetails/Fictional-Detroit/111_zpid/";

  const dearbornUrl=
    "https://www.zillow.com/homedetails/Fictional-Dearborn/222_zpid/";

  const rows=[
    {
      ...inventory[0],
      acceptingApplications:true,
      listingUrl:dearbornUrl
    },
    {
      propertyId:"virginia",
      offeringId:"virginia-2a",
      acceptingApplications:true,
      listingUrl:detroitUrl
    }
  ];

  test("explicit Dearborn request cannot borrow Detroit application links",()=>{

    const result=renderGroundedListings({
      question:"How do I apply for Dearborn Heights?",
      answer:"Here is the Detroit listing: "+detroitUrl,
      inventory:rows
    });

    expect(result).not.toContain(detroitUrl);

    expect(result).toContain(dearbornUrl);

  });

  test("closed Dearborn applications do not expose Zillow links",()=>{

    const result=renderGroundedListings({
      question:"How do I apply for Dearborn Heights?",
      answer:"Apply at "+dearbornUrl,
      inventory:[
        {
          ...rows[0],
          acceptingApplications:false
        },
        rows[1]
      ]
    });

    expect(result).not.toContain(dearbornUrl);
    expect(result).not.toContain(detroitUrl);

  });

  test("mixed-property clarification does not append application links",()=>{

    const result=renderGroundedListings({
      question:"Compare Detroit and Dearborn Heights rent and application fees",
      answer:"Please confirm which property you would like priced first.",
      inventory:rows
    });

    expect(result).not.toContain(detroitUrl);
    expect(result).not.toContain(dearbornUrl);

  });

});
