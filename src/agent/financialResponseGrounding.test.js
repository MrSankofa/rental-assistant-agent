"use strict";

const {
  renderFinancialResponse
}=require("./financialResponseGrounding");

const inquiry=
  "Hi, I am interested in Detroit rooms 2A and 2B. "+
  "Can you compare their available lease terms, "+
  "monthly rent, security deposits, application fees "+
  "and total move-in costs? Are utilities included, "+
  "when can I move in, and how can I apply "+
  "or schedule a viewing?";

const incorrectAnswer=
  "Room 2B annual rent is $600. "+
  "Room 2B six-month rent is $650. "+
  "Room 2B monthly rent is $700.";

function render(overrides={}){
  return renderFinancialResponse({
    question:inquiry,
    answer:incorrectAnswer,
    inventory:[],
    ...overrides
  });
}

describe("Deterministic financial response grounding",()=>{

  test("replaces contradictory model financial claims",()=>{

    const answer=render();

    expect(answer).not.toContain(incorrectAnswer);

    expect(answer).toContain(
      "12-month: $700 rent"
    );

    expect(answer).toContain(
      "Month-to-month: $825 rent"
    );

    expect(answer).toContain(
      "6-month: Not offered"
    );
  });

  test("renders Room 2A approved amounts",()=>{

    const answer=render({
      question:"What are the Detroit Room 2A lease prices?"
    });

    expect(answer).toContain(
      "12-month: $600 rent"
    );

    expect(answer).toContain(
      "6-month: $650 rent"
    );

    expect(answer).toContain(
      "Month-to-month: $700 rent"
    );

    expect(answer).not.toContain(
      "Detroit Room 2B"
    );
  });

  test("renders Room 2B approved totals",()=>{

    const answer=render({
      question:"What does Detroit Room 2B cost?"
    });

    expect(answer).toContain(
      "$950 due at signing"
    );

    expect(answer).toContain(
      "$990 including application fee"
    );

    expect(answer).toContain(
      "$975 due at signing"
    );

    expect(answer).toContain(
      "$1,015 including application fee"
    );

    expect(answer).not.toContain(
      "12-month: $600 rent"
    );
  });

  test("identifies the separate Zillow application fee",()=>{

    expect(render()).toContain(
      "$40 application fee is paid separately to Zillow"
    );
  });

  test("does not invent exact prorated amounts",()=>{

    const answer=render();

    expect(answer).toMatch(/full-month estimates/i);
    expect(answer).toMatch(/staff confirms/i);
  });

  test("preserves approved utility information",()=>{

    expect(render()).toMatch(
      /utilities.*Wi-Fi.*included/i
    );
  });

  test("does not infer unconfirmed room pricing",()=>{

    const answer=render({
      question:"What is the rent for Detroit Room 2C?"
    });

    expect(answer).toMatch(
      /pricing is not confirmed/i
    );

    expect(answer).not.toContain("$600 rent");
    expect(answer).not.toContain("$700 rent");
  });

  test("preserves nonfinancial answers",()=>{

    expect(render({
      question:"Does Detroit Room 2B have laundry?",
      answer:"Laundry is in the basement."
    })).toBe("Laundry is in the basement.");
  });

  test("does not transfer Detroit prices to Dearborn Heights",()=>{

    expect(render({
      question:"What is the rent in Dearborn Heights?",
      answer:"Dearborn Heights property information."
    })).toMatch(
      /pricing requires staff confirmation/i
    );
  });

  test("uses verified future availability without guessing",()=>{

    const answer=render({
      inventory:[
        {
          propertyId:"virginia",
          offeringId:"virginia-2b",
          moveInStatus:"future",
          availableFrom:"2026-12-26",
          acceptingInquiries:true,
          monthlyRent:700
        }
      ]
    });

    expect(answer).toContain("2026-12-26");
    expect(answer).toMatch(
      /2A.*availability.*not confirmed/i
    );
  });

  test("does not promise unverified tour availability",()=>{

    const answer=render({
      inventory:[]
    });

    expect(answer).toMatch(
      /tour.*not confirmed/i
    );
  });

  test("flags a conflicting advertised price",()=>{

    const answer=render({
      question:"What is Detroit Room 2B rent?",
      inventory:[{
        propertyId:"virginia",
        offeringId:"virginia-2b",
        monthlyRent:725
      }]
    });

    expect(answer).toMatch(
      /pricing requires staff confirmation/i
    );

    expect(answer).not.toContain(
      "$725 rent"
    );
  });

  test("handles a broad Detroit pricing inquiry",()=>{

    const answer=render({
      question:"What are the Detroit rental lease prices?"
    });

    expect(answer).toContain("Detroit Room 1A");
    expect(answer).toContain("Detroit Room 2A");
    expect(answer).toContain("Detroit Room 2B");
  });

  test("uses verified property context for follow-up pricing",()=>{

    const answer=render({
      question:"How much is the monthly rent?",
      verifiedProspect:{
        propertyId:"virginia"
      }
    });

    expect(answer).toContain("$825 rent");
  });

});
