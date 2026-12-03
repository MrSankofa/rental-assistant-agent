"use strict";

const {
  classifyRentalIntent,
  groundTourAnswer
}=require("./schedulingIntent");

const {
  renderGroundedListings
}=require("./roomListingGrounding");

const {
  buildInstructions
}=require("./openai");

const inventory=[
  {
    offeringId:"virginia-2a",
    propertyId:"virginia",
    acceptingInquiries:true,
    acceptingTourRequests:true,
    acceptingApplications:true,
    moveInStatus:"future",
    listingUrl:
      "https://www.zillow.com/homedetails/fictional/123_zpid/"
  },
  {
    offeringId:"virginia-2b",
    propertyId:"virginia",
    acceptingInquiries:true,
    acceptingTourRequests:true,
    acceptingApplications:true,
    moveInStatus:"future",
    listingUrl:
      "https://www.zillow.com/homedetails/fictional/456_zpid/"
  }
];

function ground(question,options={}){
  return groundTourAnswer({
    question,
    answer:"Use Zillow to arrange a tour.",
    inventory,
    followUpFormAvailable:true,
    ...options
  });
}

test.each([
  "How can I schedule a tour for Detroit Room 2A?",
  "Can I see the Detroit rental?",
  "Book a showing for Room 2B",
  "How do I visit the Detroit rental?"
])("explicit Detroit tour uses the correct workflow: %s",question=>{
  const answer=ground(question);

  expect(answer).toContain("Schedule a tour");
  expect(answer).toContain("Calendly");
  expect(answer).not.toContain("Zillow");
  expect(answer).toContain("does not book a tour");
});

test("closed Room 2A cannot borrow Room 2B tour eligibility",()=>{
  const answer=ground(
    "Schedule a tour for Room 2A",
    {
      inventory:[
        {...inventory[0],acceptingTourRequests:false},
        inventory[1]
      ]
    }
  );

  expect(answer).toContain("not currently open");
  expect(answer).not.toContain("Calendly");
});

test("closed property inquiries cannot obtain tour guidance",()=>{
  const answer=ground("Tour Detroit",{
    inventory:inventory.map(row=>({
      ...row,acceptingInquiries:false
    }))
  });

  expect(answer).toContain("not currently open");
});

test("future move-in date does not prevent tours",()=>{
  expect(ground("Schedule a tour for Detroit"))
    .toContain("Calendly");
});

test("unavailable forms do not receive false scheduling promises",()=>{
  const answer=ground("Tour Detroit",{
    followUpFormAvailable:false
  });

  expect(answer).toContain("currently unavailable");
  expect(answer).not.toContain("Calendly");
});

test("mixed application and tour questions retain the complete answer",()=>{
  const question="How do I tour and apply for Room 2A?";

  const answer="Use the tour form and the application listing.";

  expect(classifyRentalIntent(question))
    .toMatchObject({
      tour:true,
      application:true,
      tourOnly:false
    });

  expect(ground(question,{answer})).toBe(answer);
});

test("pricing and tour questions retain additional information",()=>{
  const answer="Room 2A is $600. Use Schedule a tour.";

  expect(ground(
    "What is the rent and how do I tour Room 2A?",
    {answer}
  )).toBe(answer);
});

test("Dearborn scheduling remains unchanged",()=>{
  const answer="Use the Dearborn Heights scheduling workflow.";

  expect(ground(
    "How do I tour Dearborn Heights?",
    {answer}
  )).toBe(answer);
});

test("unknown property is not silently assigned to Detroit",()=>{
  const answer="Which property would you like to tour?";

  expect(ground(
    "Schedule a tour",
    {answer}
  )).toBe(answer);
});

test("tour-only response does not append Zillow application links",()=>{
  const answer=renderGroundedListings({
    question:"How do I tour Detroit Room 2A?",
    answer:"Use Schedule a tour. The application listing is also available.",
    inventory
  });

  expect(answer).not.toContain("zillow.com");
  expect(answer).not.toContain("Room-specific application information");
});

test("application requests retain the correct verified listing",()=>{
  const answer=renderGroundedListings({
    question:"How do I apply for Room 2A?",
    answer:"Applications are open for Room 2A.",
    inventory
  });

  expect(answer).toContain(inventory[0].listingUrl);
  expect(answer).not.toContain(inventory[1].listingUrl);
});

test("mixed tour and application requests retain verified listings",()=>{
  const answer=renderGroundedListings({
    question:"Can I tour and apply for Room 2B?",
    answer:"Select Schedule a tour. Applications are open.",
    inventory
  });

  expect(answer).toContain("Schedule a tour");
  expect(answer).toContain(inventory[1].listingUrl);
  expect(answer).not.toContain(inventory[0].listingUrl);
});

test("legacy direct link instructions are removed in operational mode",()=>{
  const instructions=buildInstructions({
    currentInventory:inventory,
    followUpFormAvailable:true
  });

  expect(instructions).not.toContain(
    "provide the showingUrl."
  );

  expect(instructions).toContain(
    "Zillow is the rental application channel"
  );
});

test("legacy staging behavior remains compatible",()=>{
  expect(buildInstructions()).toContain(
    "provide the showingUrl."
  );
});
