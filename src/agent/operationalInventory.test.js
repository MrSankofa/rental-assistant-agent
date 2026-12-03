"use strict";

const {MemoryStore}=require("../crm/storage");

const {
  updateOffering
}=require("../crm/rentalInventory");

const {
  enabled,
  readAgentInventory,
  projectProperty
}=require("./liveRentalInventory");

const {
  executeTool,
  buildInstructions
}=require("./openai");

const {
  POLICIES
}=require("./operationalPolicies");

const actor="staff:accounts.google.com:123456789012";

async function fixture(){
  const crm={
    scope:"rental-staging",
    store:new MemoryStore()
  };

  const input={
    rentCents:70000,
    acceptingInquiries:true,
    moveInStatus:"future",
    availableFrom:"2026-12-26",
    acceptingTourRequests:true,
    acceptingApplications:true,
    listingUrl:
      "https://www.zillow.com/homedetails/fictional/123_zpid/",
    confirmed:true,
    expectedVersion:null
  };

  const row=await updateOffering(
    crm,"virginia-2b",input,{actor}
  );

  return {crm,input,row};
}

test("all ten approved policies are present",()=>{
  expect(POLICIES).toHaveLength(10);

  for(let i=1;i<=10;i++){
    expect(POLICIES[i-1]).toContain(
      "RA-"+String(i).padStart(3,"0")
    );
  }
});

test("Detroit is a shared residence with independent rooms",
  async()=>{
    const {crm}=await fixture();

    const inventory=await readAgentInventory(crm);

    const result=projectProperty("virginia",inventory);

    expect(result.property.sharedResidence).toBe(true);
    expect(result.property.rentalType)
      .toBe("private-bedroom");

    expect(result.property.offerings).toHaveLength(2);

    expect(result.property)
      .not.toHaveProperty("bedrooms");

    expect(result.property)
      .not.toHaveProperty("available");

    const a=result.property.offerings.find(
      x=>x.offeringId==="virginia-2a"
    );

    const b=result.property.offerings.find(
      x=>x.offeringId==="virginia-2b"
    );

    expect(a.monthlyRent).toBeNull();
    expect(b.monthlyRent).toBe(700);
    expect(b.availableFrom).toBe("2026-12-26");
  }
);

test("new price reaches the agent without redeployment",
  async()=>{
    const {crm,input,row}=await fixture();

    await updateOffering(crm,"virginia-2b",{
      ...input,
      rentCents:72500,
      expectedVersion:row.version
    },{actor});

    const inventory=await readAgentInventory(crm);

    expect(inventory.find(
      x=>x.offeringId==="virginia-2b"
    ).monthlyRent).toBe(725);

    const instructions=buildInstructions({
      currentInventory:inventory
    });

    expect(instructions).toContain(
      '"monthlyRent":725'
    );
  }
);

test("applications can open before move-in",async()=>{
  const {crm}=await fixture();

  const result=executeTool(
    "getPropertyInformation",
    {propertyId:"virginia"},
    await readAgentInventory(crm)
  );

  const room=result.property.offerings.find(
    x=>x.offeringId==="virginia-2b"
  );

  expect(room.moveInStatus).toBe("future");
  expect(room.acceptingApplications).toBe(true);
  expect(room.listingUrl).toContain("zillow.com");
});

test("closed applications hide the listing",async()=>{
  const {crm,input,row}=await fixture();

  await updateOffering(crm,"virginia-2b",{
    ...input,
    acceptingApplications:false,
    expectedVersion:row.version
  },{actor});

  const inventory=await readAgentInventory(crm);

  expect(inventory.find(
    x=>x.offeringId==="virginia-2b"
  ).listingUrl).toBeNull();
});

test("Detroit does not invent tour times",async()=>{
  const {crm}=await fixture();

  const result=executeTool(
    "getShowingAvailability",
    {
      propertyId:"virginia",
      targetDate:"2026-12-10"
    },
    await readAgentInventory(crm)
  );

  expect(result.found).toBe(false);
  expect(result.availableSlots).toEqual([]);
});

test("Dearborn retains existing property knowledge",
  async()=>{
    const {crm}=await fixture();

    const result=projectProperty(
      "ziegler",await readAgentInventory(crm)
    );

    expect(result.property.rent).toBe(1550);
    expect(result.property.bedrooms).toBe(3);
    expect(result.property.sharedResidence).toBe(false);
    expect(result.property.showingUrl)
      .toContain("dearborn-heights-rental");
  }
);

test("operational instructions remove conflicting rules",
  async()=>{
    const {crm}=await fixture();

    const current=buildInstructions({
      currentInventory:await readAgentInventory(crm),
      followUpFormAvailable:true
    });

    for(const rule of [
      "When available is false, clearly say",
      "Never present a Zillow property listing URL as an application link",
      "Never offer tour appointments for properties with available=false",
      "Answer only the question that was actually asked"
    ]){
      expect(current).not.toContain(rule);
    }

    for(const rule of [
      "Address every relevant request",
      "Never claim free-text contact information has been saved",
      "Never request payment",
      "Never provide the Dearborn Heights link for Detroit"
    ]){
      expect(current).toContain(rule);
    }
  }
);

test("disabled mode retains legacy instructions",()=>{
  expect(buildInstructions()).toContain(
    "When available is false, clearly say"
  );

  expect(enabled({},null)).toBe(false);
});

test("enabled mode rejects missing inventory store",()=>{
  expect(()=>enabled({
    PHASE26_DYNAMIC_INVENTORY_ENABLED:"true"
  },null)).toThrow();
});

test("public inventory excludes staff metadata",async()=>{
  const {crm}=await fixture();

  for(const row of await readAgentInventory(crm)){
    expect(row).not.toHaveProperty("updatedBy");
    expect(row).not.toHaveProperty("scope");
    expect(row).not.toHaveProperty("version");
  }
});

test("multi-intent instructions explicitly address payment and application requests",
  async()=>{
    const {crm}=await fixture();

    const instructions=buildInstructions({
      currentInventory:await readAgentInventory(crm),
      followUpFormAvailable:true
    });

    for(const requirement of [
      "explicitly acknowledge their payment readiness",
      "The server supplies the exact approved listing URL",
      "provide the",
      "authorized follow-up instructions in the same response",
      "Acknowledge an intended move-in date",
      "Do not require the visitor to ask again"
    ]){
      expect(instructions).toContain(requirement);
    }
  }
);

test("operational instructions prohibit guaranteed callbacks",
  async()=>{
    const {crm}=await fixture();

    const instructions=buildInstructions({
      currentInventory:await readAgentInventory(crm),
      followUpFormAvailable:true
    });

    expect(instructions).toContain(
      "guarantee that a callback will occur"
    );

    expect(instructions).toContain(
      "Do not promise automated reminders or notifications"
    );
  }
);
