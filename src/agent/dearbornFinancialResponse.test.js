"use strict";

const {
  renderDearbornResponse
}=require("./dearbornFinancialResponse");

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
  return renderDearbornResponse({
    question,
    inventory,
    followUpFormAvailable:true,
    ...overrides
  });
}

describe("Dearborn Heights deterministic responses",()=>{

  test("renders approved monthly financial terms",()=>{
    const answer=render(
      "How much is Dearborn Heights rent?"
    );

    expect(answer).toContain("$1,550");
    expect(answer).toContain("$1,500");
    expect(answer).toContain("$3,050");
    expect(answer).toContain("$40");
    expect(answer).toContain("12-month");
  });

  test("provides updated pet policy",()=>{
    const answer=render(
      "What is the pet rent in Dearborn Heights?"
    );

    expect(answer).toContain("$100");
    expect(answer).toContain("per approved pet");
    expect(answer).toContain("40 pounds");
    expect(answer).toContain("$1,500");
    expect(answer).not.toContain("$50 ");
  });

  test("provides exact commencement-date estimate",()=>{
    const answer=render(
      "Dearborn Heights move-in cost on 2026-12-26 with no pets"
    );

    expect(answer).toContain("$300");
    expect(answer).toContain("$1,800");
    expect(answer).toContain("$1,840");
  });

  test("prorates one requested pet",()=>{
    const answer=render(
      "Dearborn Heights cost on 2026-12-26 with 1 pet"
    );

    expect(answer).toContain("$19.35");
    expect(answer).toContain("$1,819.35");
  });

  test("prorates two requested pets",()=>{
    const answer=render(
      "Dearborn Heights cost on 2026-12-26 with 2 pets"
    );

    expect(answer).toContain("$38.71");
    expect(answer).toContain("$1,838.71");
  });

  test("does not assume pet count for personalized quotes",()=>{
    const answer=render(
      "Dearborn Heights cost on 2026-12-26"
    );

    expect(answer).toMatch(/how many approved pets/i);
  });

  test("rejects dates before approved commencement",()=>{
    const answer=render(
      "Dearborn Heights cost on 2026-12-25 with no pets"
    );

    expect(answer).toMatch(/2026-12-26/);
    expect(answer).not.toContain("$1,850");
  });

  test("does not invent a holding deposit",()=>{
    const answer=render(
      "What holding deposit is required?"
    );

    expect(answer).toMatch(/no holding deposit is required/i);
  });

  test("keeps cleaning provision in draft status",()=>{
    const answer=render(
      "Is there a move-out cleaning fee?"
    );

    expect(answer).toMatch(/proposed|draft/i);
    expect(answer).toMatch(/legal review/i);
    expect(answer).not.toMatch(/you will owe/i);
  });

  test("does not include cleaning in signing charges",()=>{
    const answer=render(
      "What are the move-in costs?"
    );

    expect(answer).not.toContain("$350");
  });

  test("blocks financial quotes on inventory conflict",()=>{
    const answer=render(
      "How much is rent?",
      {
        inventory:[{
          ...inventory[0],
          monthlyRent:1600
        }]
      }
    );

    expect(answer).toMatch(/pricing requires staff confirmation/i);
    expect(answer).not.toContain("$3,050");
    expect(answer).not.toContain("$1,550");
    expect(answer).not.toContain("$1,600");
  });

  test("does not issue quotes without inventory",()=>{
    const answer=render(
      "How much is rent?",
      {inventory:null}
    );

    expect(answer).toMatch(/pricing requires staff confirmation/i);
    expect(answer).not.toContain("$3,050");
  });

  test("does not quote dates before managed availability",()=>{
    const answer=render(
      "Move-in cost on 2026-12-26 with no pets",
      {
        inventory:[{
          ...inventory[0],
          availableFrom:"2027-01-01"
        }]
      }
    );

    expect(answer).toMatch(/2027-01-01/);
    expect(answer).not.toContain("$1,800");
  });

  test("showing dates remain separate from move-in",()=>{
    const answer=render(
      "When can I tour and move in?"
    );

    expect(answer).toContain("2026-12-23");
    expect(answer).toContain("2026-12-26");
    expect(answer).toContain("Schedule a tour");
    expect(answer).not.toMatch(/confirmed booking/i);
  });

  test("closed tour requests remain closed",()=>{
    const answer=render(
      "Can I schedule a tour?",
      {
        inventory:[{
          ...inventory[0],
          acceptingTourRequests:false
        }]
      }
    );

    expect(answer).toMatch(/tour requests are not currently open/i);
    expect(answer).not.toContain("Schedule a tour");
  });

  test("application links are not invented",()=>{
    const answer=render(
      "How can I apply?"
    );

    expect(answer).toContain("Zillow");
    expect(answer).toMatch(/not currently available/i);
    expect(answer).not.toContain("https://");
  });

  test("mixed inquiry retains approved utility facts",()=>{
    const answer=render(
      "How much is rent and are utilities included?"
    );

    expect(answer).toContain("$1,550");
    expect(answer).toContain("gas");
    expect(answer).toContain("water");
    expect(answer).not.toContain(
      "All utilities and high-speed Wi-Fi are included"
    );
  });

  test("supports human follow-up without promising contact",()=>{
    const answer=render(
      "How much is rent and can someone call me?"
    );

    expect(answer).toContain("Speak with a human");
    expect(answer).toMatch(/staff review/i);
  });

  test("does not calculate ordinary pet charges for assistance animals",()=>{
    const answer=render(
      "Move-in cost on 2026-12-26 with 1 service animal"
    );

    expect(answer).toMatch(/assistance animals/i);
    expect(answer).not.toContain("$1,819.35");
  });

});
