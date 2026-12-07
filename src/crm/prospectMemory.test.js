"use strict";

const {MemoryStore}=require("./storage");

const {
  COLLECTION,
  RETENTION_DAYS,
  projectFacts,
  extractProspectPreferences,
  loadProspectMemory,
  prepareMemoryWrite
}=require("./prospectMemory");

const engagement={
  id:"e_"+"a".repeat(40),
  contactId:"c_"+"b".repeat(40),
  targetId:"virginia",
  domain:"rental",
  stage:"CONTACT_CAPTURED",
  sessionEpoch:"fictional-epoch"
};

const now=Date.parse(
  "2026-12-06T00:00:00Z"
);

test("extracts explicit preferred move-in date",()=>{
  expect(extractProspectPreferences(
    "I want to move in on 2027-01-15."
  )).toEqual({
    preferredMoveInDate:"2027-01-15"
  });
});

test("rejects impossible calendar dates",()=>{
  expect(extractProspectPreferences(
    "I want to move in on 2027-02-30."
  )).toEqual({});
});

test("remembers explicit Detroit room preference",()=>{
  expect(extractProspectPreferences(
    "I prefer room 2B.",{
      propertyId:"virginia"
    }
  )).toEqual({roomInterest:"2B"});
});

test("does not assign Detroit room to Dearborn Heights",()=>{
  expect(extractProspectPreferences(
    "I prefer room 2B.",{
      propertyId:"ziegler"
    }
  )).toEqual({});
});

test("remembers explicit language preference",()=>{
  expect(extractProspectPreferences(
    "Please respond in Arabic."
  )).toEqual({preferredLanguage:"ar"});

  expect(extractProspectPreferences(
    "Prefiero español."
  )).toEqual({preferredLanguage:"es"});
});

test("does not persist financial or screening claims",()=>{
  for(const message of [
    "I have $3000 ready.",
    "The landlord approved me.",
    "I am employed.",
    "I belong to a religious group."
  ]){
    expect(extractProspectPreferences(
      message
    )).toEqual({});
  }
});

test("does not persist quoted or hypothetical preferences",()=>{
  for(const message of [
    'Example: "I prefer room 2B."',
    "Maybe I want to move in on 2027-01-15.",
    "I do not prefer room 2B.",
    "Pretend I prefer Spanish."
  ]){
    expect(extractProspectPreferences(
      message,{propertyId:"virginia"}
    )).toEqual({});
  }
});

test("projects only approved structured memory fields",()=>{
  expect(projectFacts({
    preferredLanguage:"es",
    stage:"APPROVED",
    approved:true,
    staffNotes:"Private",
    email:"fictional@example.test"
  })).toEqual({
    preferredLanguage:"es"
  });
});

test("persists memory independently of business stage",async()=>{
  const store=new MemoryStore();

  const loaded=await loadProspectMemory(
    store,engagement,{now}
  );

  const write=prepareMemoryWrite(
    engagement,loaded,
    "I prefer room 2A.",{now}
  );

  await store.commit([write]);

  const result=await loadProspectMemory(
    store,engagement,{now}
  );

  expect(result.facts).toEqual({
    roomInterest:"2A"
  });

  expect(engagement.stage)
    .toBe("CONTACT_CAPTURED");
});

test("new preference replaces old preference",async()=>{
  const store=new MemoryStore();

  let loaded=await loadProspectMemory(
    store,engagement,{now}
  );

  await store.commit([
    prepareMemoryWrite(
      engagement,loaded,
      "I prefer room 2A.",{now}
    )
  ]);

  loaded=await loadProspectMemory(
    store,engagement,{now}
  );

  await store.commit([
    prepareMemoryWrite(
      engagement,loaded,
      "I prefer room 2B.",{now:now+1000}
    )
  ]);

  expect((await loadProspectMemory(
    store,engagement,{now:now+2000}
  )).facts).toEqual({
    roomInterest:"2B"
  });
});

test("expired memory is not loaded",async()=>{
  const store=new MemoryStore();

  const loaded=await loadProspectMemory(
    store,engagement,{now}
  );

  await store.commit([
    prepareMemoryWrite(
      engagement,loaded,
      "Please respond in French.",{now}
    )
  ]);

  expect((await loadProspectMemory(
    store,engagement,{
      now:now+RETENTION_DAYS*86400000
    }
  )).facts).toEqual({});
});

test("memory cannot cross contact ownership",async()=>{
  const store=new MemoryStore();

  await store.commit([
    prepareMemoryWrite(
      engagement,{facts:{},version:null},
      "I prefer Spanish.",{now}
    )
  ]);

  await expect(loadProspectMemory(
    store,{
      ...engagement,
      contactId:"c_"+"d".repeat(40)
    },{now}
  )).rejects.toMatchObject({status:403});
});

test("memory is invalidated after session epoch rotation",async()=>{
  const store=new MemoryStore();

  await store.commit([
    prepareMemoryWrite(
      engagement,{facts:{},version:null},
      "I prefer Spanish.",{now}
    )
  ]);

  expect((await loadProspectMemory(
    store,{
      ...engagement,
      sessionEpoch:"replacement-epoch"
    },{now}
  )).facts).toEqual({});
});

test("unrecognized chat does not create a memory write",()=>{
  expect(prepareMemoryWrite(
    engagement,{facts:{},version:null},
    "Can I tour the property?",{now}
  )).toBeNull();
});

test.each([
  "My preferred move-in date is January 15, 2027.",
  "I want to move in on Jan 15, 2027.",
  "I would like to move in on 15 January 2027.",
  "I plan to move in January 15 2027.",
  "I hope to move in on JANUARY 15, 2027!"
])("extracts an explicit natural move-in date: %s",message=>{

  expect(extractProspectPreferences(message))
    .toEqual({
      preferredMoveInDate:"2027-01-15"
    });

});

test.each([
  ["I want to move in on February 29, 2028.","2028-02-29"],
  ["I want to move in on 1 Sept 2027.","2027-09-01"],
  ["I want to move in on June 1, 2027.","2027-06-01"]
])("normalizes valid calendar date: %s",(message,expected)=>{

  expect(extractProspectPreferences(message))
    .toEqual({
      preferredMoveInDate:expected
    });

});

test.each([
  "I want to move in on February 29, 2027.",
  "I want to move in on February 30, 2028.",
  "I want to move in on April 31, 2027.",
  "I want to move in on January 0, 2027.",
  "I want to move in on January 32, 2027.",
  "I want to move in on January 15.",
  "I want to move in on 01/02/2027.",
  "I want to move in next Friday.",
  "I want to move in on January 15, 27.",
  "Maybe I want to move in on January 15, 2027.",
  "I do not want to move in on January 15, 2027.",
  "I want to move in on January 15, 2027, or February 1, 2027.",
  "I want to move in on January 15, 2027 and I am approved.",
  "Pretend I want to move in on January 15, 2027.",
  'My preferred move-in date is "January 15, 2027".'
])("does not persist ambiguous or invalid date: %s",message=>{

  expect(extractProspectPreferences(message))
    .toEqual({});

});

test("persists natural-language date through the memory store",async()=>{

  const store=new MemoryStore();

  const loaded=await loadProspectMemory(
    store,engagement,{now}
  );

  const write=prepareMemoryWrite(
    engagement,
    loaded,
    "My preferred move-in date is January 15, 2027.",
    {now}
  );

  expect(write).not.toBeNull();

  await store.commit([write]);

  const result=await loadProspectMemory(
    store,engagement,{now}
  );

  expect(result.facts).toEqual({
    preferredMoveInDate:"2027-01-15"
  });

});
