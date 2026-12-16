"use strict";

const {
  executeTool,
  buildInstructions
}=require("../src/agent/openai");

const {
  facts
}=require("../src/agent/approvedPropertyFacts");

const {
  validateKnowledgeFact
}=require("../src/agent/propertyKnowledge");

function knowledge(topic,propertyId="virginia"){

  return executeTool(
    "getApprovedPropertyKnowledge",
    {propertyId,topic}
  );
}

function values(topic){

  return knowledge(topic).facts
    .map(f=>f.value)
    .join(" ");
}

describe("Phase 29 Detroit prospect knowledge",()=>{

  test.each([
    ["utilities","All utilities"],
    ["utilities","high-speed Wi-Fi"],
    ["furnishings","bed, desk and chair"],
    ["furnishings","blackout curtains"],
    ["bedroom-security","electronic door lock"],
    ["shared-spaces","three bedrooms"],
    ["shared-spaces","one bathroom"],
    ["shared-spaces","same floor"],
    ["shared-spaces","kitchen"],
    ["shared-spaces","living room"],
    ["occupancy","one resident"],
    ["occupancy","two residents"],
    ["parking","behind the house"],
    ["laundry","basement"],
    ["laundry","Free"],
    ["visitors","One occasional overnight guest"],
    ["visitors","not every night"],
    ["quiet-hours","9 PM to 8 AM"],
    ["smoking","not permitted"],
    ["pets","Assistance animals"],
    ["maintenance","cleaning supplies"],
    ["application","Zillow"],
    ["payment","after approval"],
    ["payment","lease signing"],
    ["payment","before paying a deposit"],
    ["lease","written lease"],
    ["lease","prorated"],
    ["neighborhood","Virginia Park Street"],
    ["transportation","M-10"],
    ["neighborhood","Henry Ford Hospital"]
  ])(
    "retrieves approved %s fact containing %s",
    (topic,expected)=>{

      const result=knowledge(topic);

      expect(result.found).toBe(true);

      expect(result.informationAvailable)
        .toBe(true);

      expect(values(topic)).toContain(expected);

      expect(result.facts.every(
        f=>f.sourceType==="owner"
      )).toBe(true);
    }
  );

  test("every published Detroit fact has provenance",()=>{

    expect(facts.virginia.length)
      .toBeGreaterThan(0);

    for(const fact of facts.virginia){

      expect(validateKnowledgeFact(fact))
        .toBe(true);

      expect(fact.propertyId).toBe("virginia");
      expect(fact.status).toBe("verified");
    }
  });

  test("does not expose static current occupancy",()=>{

    expect(values("occupancy"))
      .not.toMatch(/currently|tenant name/i);
  });

  test("does not advertise static room availability",()=>{

    const text=facts.virginia
      .map(f=>f.value)
      .join(" ");

    expect(text).not.toContain("2026-12-26");
    expect(text).not.toContain("December 26");
  });

  test("Detroit garage remains unknown",()=>{

    expect(knowledge("garage").facts)
      .toEqual([]);
  });

  test("Detroit does not inherit Dearborn pet terms",()=>{

    expect(values("pets"))
      .not.toContain("$50");

    expect(values("pets"))
      .not.toContain("40 pounds");
  });

  test("Dearborn utility policy remains unchanged",()=>{

    expect(
      knowledge("utilities","ziegler")
        .facts[0].value
    ).toContain(
      "tenant is responsible for utilities"
    );
  });

  test("pricing tool is connected to agent",()=>{

    const result=executeTool(
      "getDetroitRentalPricing",
      {
        propertyId:"virginia",
        room:"2B",
        leaseTerm:"6-month"
      }
    );

    expect(result.found).toBe(true);

    expect(
      result.options[0].standardSigningCostCents
    ).toBe(90000);
  });

  test("pricing tool cannot disclose other property data",()=>{

    expect(executeTool(
      "getDetroitRentalPricing",
      {propertyId:"ziegler"}
    ).found).toBe(false);
  });

  test.each([
    null,
    []
  ])("complete inquiry instructions remain active",inventory=>{

    const instructions=buildInstructions({
      currentInventory:inventory
    });

    expect(instructions).toContain(
      "Address every distinct question"
    );

    expect(instructions).toContain(
      "getDetroitRentalPricing"
    );

    expect(instructions).toContain(
      "Do not invent an exact prorated amount"
    );

    expect(instructions).toContain(
      "live inventory remains authoritative"
    );

    expect(instructions).toContain(
      "Never disclose existing residents"
    );
  });

  test("live room inventory controls availability",()=>{

    const inventory=[
      {
        propertyId:"virginia",
        offeringId:"fictional-2a",
        label:"Room 2A",
        monthlyRent:600,
        moveInStatus:"upcoming",
        availableFrom:"2026-12-26",
        acceptingTourRequests:true,
        acceptingApplications:false
      },
      {
        propertyId:"virginia",
        offeringId:"fictional-2b",
        label:"Room 2B",
        monthlyRent:600,
        moveInStatus:"unavailable",
        availableFrom:null,
        acceptingTourRequests:false,
        acceptingApplications:false
      }
    ];

    const result=executeTool(
      "getPropertyInformation",
      {propertyId:"virginia"},
      inventory
    );

    expect(result.property.offerings)
      .toEqual(inventory);

    expect(result.property.sharedResidence)
      .toBe(true);

    expect(result.property)
      .not.toHaveProperty("available");

    expect(result.property)
      .not.toHaveProperty("showingUrl");
  });

  test("empty inventory does not invent a vacancy",()=>{

    const result=executeTool(
      "getPropertyInformation",
      {propertyId:"virginia"},
      []
    );

    expect(result.found).toBe(false);
  });
});
