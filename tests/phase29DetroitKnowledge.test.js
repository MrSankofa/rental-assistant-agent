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
        room:"2A",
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


describe("Phase 29 authoritative pricing precedence",()=>{

  test.each([null,[],[
    {
      propertyId:"virginia",
      offeringId:"fictional-2b",
      label:"Room 2B",
      monthlyRent:700,
      moveInStatus:"upcoming",
      availableFrom:"2026-12-26",
      acceptingTourRequests:true,
      acceptingApplications:false
    }
  ]])(
    "Detroit pricing authority remains explicit with inventory %j",
    currentInventory=>{

      const instructions=buildInstructions({
        currentInventory
      });

      expect(instructions).toContain(
        "Detroit pricing authority: getDetroitRentalPricing."
      );
    }
  );

  test("broad inquiries require Detroit pricing retrieval",()=>{

    const instructions=buildInstructions({
      currentInventory:null
    });

    expect(instructions).toContain(
      "including pricing questions embedded in broad inquiries"
    );
  });

  test("inventory rent cannot override Detroit lease options",()=>{

    const instructions=buildInstructions({
      currentInventory:[]
    });

    expect(instructions).toContain(
      "Do not use offering monthlyRent to override Detroit lease-term pricing."
    );
  });

  test("general property guidance does not conflict with Detroit pricing",()=>{

    const instructions=buildInstructions({
      currentInventory:null
    });

    expect(instructions).not.toContain(
      "Use the canonical getPropertyInformation tool for rent,"
    );
  });

  test("pricing and vacancy authorities remain independent",()=>{

    const inventory=[
      {
        propertyId:"virginia",
        offeringId:"fictional-2b",
        label:"Room 2B",
        monthlyRent:700,
        moveInStatus:"upcoming",
        availableFrom:"2026-12-26",
        acceptingTourRequests:true,
        acceptingApplications:false
      }
    ];

    const property=executeTool(
      "getPropertyInformation",
      {propertyId:"virginia"},
      inventory
    );

    const pricing=executeTool(
      "getDetroitRentalPricing",
      {propertyId:"virginia",room:"2B"},
      inventory
    );

    expect(property.property.offerings[0].monthlyRent)
      .toBe(700);

    expect(pricing.options.map(o=>o.monthlyRentCents))
      .toEqual([70000,82500]);

    expect(pricing.availabilityConfirmed).toBe(false);

    expect(pricing.applicationFeeCents).toBe(4000);
  });

  test("Detroit rooms retain their approved individual pricing",()=>{

    const expected={
      "1A":[89000,94000,89000],
      "2A":[89000,94000,89000],
      "2B":[99000,101500]
    };

    for(const [room,totals] of Object.entries(expected)){

      const result=executeTool(
        "getDetroitRentalPricing",
        {propertyId:"virginia",room}
      );

      expect(result.options.map(
        o=>o.standardInitialExpenditureCents
      )).toEqual(totals);
    }

    for(const room of ["1B","1C","2C"]){

      expect(executeTool(
        "getDetroitRentalPricing",
        {propertyId:"virginia",room}
      ).found).toBe(false);
    }
  });

});

describe("Phase 29 room-specific agent instructions",()=>{

  test("agent must distinguish Detroit room pricing",()=>{

    const instructions=buildInstructions({
      currentInventory:null
    });

    expect(instructions).toContain(
      "Detroit lease pricing is room-specific."
    );

    expect(instructions).not.toContain(
      "all Detroit rooms."
    );
  });

  test("agent must use the room catalog for comparisons",()=>{

    const instructions=buildInstructions({
      currentInventory:[]
    });

    expect(instructions).toContain(
      "Use the room-specific pricing catalog"
    );
  });

  test("agent must not infer unsupported lease options",()=>{

    const instructions=buildInstructions({
      currentInventory:[]
    });

    expect(instructions).toContain(
      "Never infer pricing for unconfirmed rooms"
    );
  });

});
