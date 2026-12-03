"use strict";

const {
  renderGroundedListings
}=require("./roomListingGrounding");

const a=
  "https://www.zillow.com/homedetails/Fictional-2A/111_zpid/";

const b=
  "https://www.zillow.com/homedetails/Fictional-2B/222_zpid/";

const inventory=[
  {
    offeringId:"virginia-2a",
    propertyId:"virginia",
    monthlyRent:600,
    acceptingApplications:true,
    listingUrl:a
  },
  {
    offeringId:"virginia-2b",
    propertyId:"virginia",
    monthlyRent:700,
    acceptingApplications:true,
    listingUrl:b
  }
];

function render(question,answer,rows=inventory){
  return renderGroundedListings({
    question,answer,inventory:rows
  });
}

test("Room 2A cannot receive the Room 2B listing",()=>{
  const result=render(
    "What about 2a?",
    "Room 2A costs $600. Apply here: "+b
  );

  expect(result).toContain(a);
  expect(result).not.toContain(b);
});

test("Room 2B cannot receive the Room 2A listing",()=>{
  const result=render(
    "2b?",
    "Room 2B costs $700. Apply here: "+a
  );

  expect(result).toContain(b);
  expect(result).not.toContain(a);
});

test("both rooms receive separately labeled listings",()=>{
  const result=render(
    "Tell me about both rooms",
    "Room 2A is $600. Room 2B is $700. Apply here: "+b
  );

  expect(result).toContain(
    "Detroit Room 2A - Verified listing and application:\n"+a
  );

  expect(result).toContain(
    "Detroit Room 2B - Verified listing and application:\n"+b
  );
});

test("explicit room selection overrides prior room references",()=>{
  const result=render(
    "What about 2a?",
    "Room 2B was discussed earlier. Room 2A applications are open."
  );

  expect(result).toContain(a);
  expect(result).not.toContain(b);
});

test("missing listing never borrows another room link",()=>{
  const rows=[
    {...inventory[0],listingUrl:null},
    inventory[1]
  ];

  const result=render(
    "How do I apply for 2a?",
    "Apply here: "+b,
    rows
  );

  expect(result).not.toContain(a);
  expect(result).not.toContain(b);
  expect(result).toContain(
    "No separate verified application link"
  );
});

test("closed applications cannot expose the listing",()=>{
  const rows=[
    {...inventory[0],acceptingApplications:false},
    inventory[1]
  ];

  const result=render(
    "How do I apply for 2a?",
    "Apply here: "+a,
    rows
  );

  expect(result).not.toContain(a);
  expect(result).not.toContain(b);
});

test("duplicate Zillow listings fail closed",()=>{
  const rows=[
    {...inventory[0],listingUrl:b+"?view=public"},
    inventory[1]
  ];

  const result=render(
    "How do I apply for both rooms?",
    "Room 2A and Room 2B accept applications. "+b,
    rows
  );

  expect(result).not.toContain(b);
  expect(result).toContain(
    "No separate verified application link"
  );
});

test("unapproved Zillow links are removed",()=>{
  const unexpected=
    "https://www.zillow.com/homedetails/Unknown/333_zpid/";

  const result=render(
    "How do I apply for Room 2B?",
    "Apply here: "+unexpected
  );

  expect(result).not.toContain(unexpected);
  expect(result).toContain(b);
});

test("price-only questions remain concise",()=>{
  const answer="Room 2A costs $600 per month.";

  expect(render(
    "How much is Room 2A?",
    answer
  )).toBe(answer);
});

test("Dearborn Heights behavior remains unchanged",()=>{
  const answer=
    "Schedule a tour at https://calendly.com/altruistic-re/dearborn-heights-rental";

  expect(render(
    "How do I tour Dearborn Heights?",
    answer
  )).toBe(answer);
});

test("legacy mode remains unchanged",()=>{
  const answer="Original legacy response.";

  expect(renderGroundedListings({
    question:"Detroit",
    answer,
    inventory:null
  })).toBe(answer);
});
