"use strict";

const {
  renderFinancialResponse
}=require("./financialResponseGrounding");

const inventory=[{
  propertyId:"ziegler",
  offeringId:"ziegler-home",
  monthlyRent:1550,
  acceptingInquiries:true,
  acceptingTourRequests:true,
  moveInStatus:"future",
  availableFrom:"2026-12-26"
}];

function render(question,overrides={}){
  return renderFinancialResponse({
    question,
    answer:"Incorrect model answer: $999 rent.",
    inventory,
    ...overrides
  });
}

describe("Dearborn Heights response boundary",()=>{

  test("explicit Dearborn financial requests are grounded",()=>{
    const answer=render(
      "What is the Dearborn Heights rent?"
    );

    expect(answer).toContain("$1,550");
    expect(answer).not.toContain("$999");
  });

  test("verified prospect context grounds follow-up prices",()=>{
    const answer=render(
      "What is the rent?",
      {
        verifiedProspect:{propertyId:"ziegler"}
      }
    );

    expect(answer).toContain("$1,550");
    expect(answer).not.toContain("$999");
  });

  test("verified property tool context grounds follow-up prices",()=>{
    const answer=render(
      "What is the rent?",
      {
        verifiedPropertyIds:["ziegler"]
      }
    );

    expect(answer).toContain("$1,550");
  });

  test("explicit Dearborn request overrides Detroit context",()=>{
    const answer=render(
      "What is the Dearborn Heights rent?",
      {
        verifiedProspect:{propertyId:"virginia"}
      }
    );

    expect(answer).toContain("$1,550");
    expect(answer).not.toContain("$825");
  });

  test("explicit Detroit request overrides Dearborn context",()=>{
    const answer=render(
      "What is the Detroit Room 2B rent?",
      {
        verifiedProspect:{propertyId:"ziegler"}
      }
    );

    expect(answer).toContain("$825");
    expect(answer).not.toContain("$1,550");
  });

  test("ambiguous property requests require clarification",()=>{
    const answer=render(
      "Compare Detroit and Dearborn Heights rent"
    );

    expect(answer).toMatch(/which property/i);
    expect(answer).not.toContain("$999");
  });

  test("Dearborn cleaning questions use controlled policy",()=>{
    const answer=render(
      "What is the Dearborn Heights cleaning fee?"
    );

    expect(answer).toMatch(/legal review/i);
    expect(answer).not.toContain("$999");
  });

  test("nonfinancial ordinary answers remain available",()=>{
    const answer=render(
      "Thank you for explaining Dearborn Heights."
    );

    expect(answer).toBe(
      "Incorrect model answer: $999 rent."
    );
  });

});
