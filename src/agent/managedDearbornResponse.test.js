"use strict";

const {
  MemoryStore
}=require("../crm/storage");

const {
  getOffering,
  updateOffering
}=require("../crm/rentalInventory");

const {
  defaultDearbornFinancialConfiguration
}=require("../crm/rentalFinancialConfiguration");

const {
  readAgentInventory
}=require("./liveRentalInventory");

const {
  renderFinancialResponse
}=require("./financialResponseGrounding");

const {
  executeTool
}=require("./openai");

const ACTOR=
  "staff:accounts.google.com:123456789012";

function fixture(){
  return {
    scope:"rental-staging",
    store:new MemoryStore()
  };
}

function input(overrides={}){
  return {
    rentCents:155000,
    acceptingInquiries:true,
    moveInStatus:"future",
    availableFrom:"2026-12-26",
    acceptingTourRequests:true,
    acceptingApplications:false,
    listingUrl:null,
    confirmed:true,
    expectedVersion:null,

    financialConfiguration:
      defaultDearbornFinancialConfiguration(),

    ...overrides
  };
}

function changedConfiguration(overrides={}){
  return {
    ...defaultDearbornFinancialConfiguration(),
    depositCents:140000,
    monthlyPetRentCents:12500,
    applicationFeeCents:4500,
    ...overrides
  };
}

async function save(crm,configuration){
  return updateOffering(
    crm,
    "ziegler-home",
    configuration,
    {actor:ACTOR}
  );
}

async function render(crm,question){
  return renderFinancialResponse({
    question,
    answer:"Unverified model answer: $999.",
    inventory:await readAgentInventory(crm),
    verifiedProspect:{
      propertyId:"ziegler"
    },
    followUpFormAvailable:true
  });
}

describe("Published Dearborn financial response authority",()=>{

  test("approved price changes reach subsequent agent responses",
    async()=>{

      const crm=fixture();

      const first=await save(crm,input());

      expect(
        await render(crm,"What is the monthly rent?")
      ).toContain("$1,550");

      await save(crm,input({
        expectedVersion:first.version,
        rentCents:160000,
        financialConfiguration:changedConfiguration()
      }));

      const answer=await render(
        crm,"What is the monthly rent and deposit?"
      );

      expect(answer).toContain("$1,600");
      expect(answer).toContain("$1,400");
      expect(answer).toContain("$3,000");
      expect(answer).toContain("$45");

      expect(answer).not.toContain("$1,550");
      expect(answer).not.toContain("$1,500");
      expect(answer).not.toContain("$999");

    }
  );

  test("published pet rent reaches the response without stale facts",
    async()=>{

      const crm=fixture();

      await save(crm,input({
        rentCents:160000,
        financialConfiguration:changedConfiguration()
      }));

      const answer=await render(
        crm,"How much is pet rent?"
      );

      expect(answer).toContain("$125");
      expect(answer).toContain("per approved pet");

      expect(answer).not.toContain(
        "$100 per approved pet"
      );

    }
  );

  test("published pricing controls exact partial-month calculations",
    async()=>{

      const crm=fixture();

      await save(crm,input({
        rentCents:160000,
        financialConfiguration:changedConfiguration()
      }));

      const answer=await render(
        crm,
        "Move-in cost on 2026-12-26 with 2 pets"
      );

      expect(answer).toContain("$309.68");
      expect(answer).toContain("$48.39");
      expect(answer).toContain("$1,758.07");
      expect(answer).toContain("$1,803.07");
      expect(answer).toContain("$1,850");

      expect(answer).not.toContain("$1,838.71");

    }
  );

  test("published lease duration is not overwritten by static text",
    async()=>{

      const crm=fixture();

      await save(crm,input({
        financialConfiguration:changedConfiguration({
          leaseTermMonths:6
        })
      }));

      const answer=await render(
        crm,"What lease term is offered and what is the rent?"
      );

      expect(answer).toContain("6-month");
      expect(answer).not.toContain("12-month lease");

    }
  );

  test("managed showing eligibility replaces the original date",
    async()=>{

      const crm=fixture();

      await save(crm,input({
        financialConfiguration:changedConfiguration({
          earliestShowing:"2026-12-24"
        })
      }));

      const answer=await render(
        crm,"When can I schedule a tour?"
      );

      expect(answer).toContain("2026-12-24");
      expect(answer).not.toContain("2026-12-23");

    }
  );

  test("published move-in date can replace the original approved date",
    async()=>{

      const crm=fixture();

      await save(crm,input({
        availableFrom:"2026-12-25"
      }));

      const answer=await render(
        crm,"Move-in cost on 2026-12-25 with no pets"
      );

      expect(answer).toContain("$350");
      expect(answer).toContain("$1,850");

    }
  );

  test("later managed availability prevents premature estimates",
    async()=>{

      const crm=fixture();

      await save(crm,input({
        availableFrom:"2027-01-05"
      }));

      const answer=await render(
        crm,"Move-in cost on 2026-12-26 with no pets"
      );

      expect(answer).toContain("2027-01-05");
      expect(answer).not.toContain(
        "Illustrative estimate"
      );

    }
  );

  test("unpublished changed rent still requires confirmation",
    async()=>{

      const crm=fixture();

      const legacy=input({
        rentCents:160000
      });

      delete legacy.financialConfiguration;

      await save(crm,legacy);

      const answer=await render(
        crm,"What is the monthly rent?"
      );

      expect(answer).toMatch(
        /pricing requires staff confirmation/i
      );

      expect(answer).not.toContain("$3,050");

    }
  );

  test("published pet limits govern personalized estimates",
    async()=>{

      const crm=fixture();

      await save(crm,input({
        financialConfiguration:changedConfiguration({
          maximumPets:1
        })
      }));

      const answer=await render(
        crm,"Move-in cost on 2026-12-26 with 2 pets"
      );

      expect(answer).not.toContain(
        "Illustrative estimate"
      );

      expect(answer).toMatch(/staff must confirm/i);

    }
  );

  test("property knowledge tool consumes published pet pricing",
    async()=>{

      const crm=fixture();

      await save(crm,input({
        rentCents:160000,
        financialConfiguration:changedConfiguration()
      }));

      const result=executeTool(
        "getApprovedPropertyKnowledge",
        {
          propertyId:"ziegler",
          topic:"pets"
        },
        await readAgentInventory(crm)
      );

      const values=result.facts
        .map(fact=>fact.value)
        .join(" ");

      expect(values).toContain("$125");
      expect(values).not.toContain("$100 per approved pet");

    }
  );

  test("financial publication does not change Detroit pricing",
    async()=>{

      const crm=fixture();

      await save(crm,input({
        rentCents:160000,
        financialConfiguration:changedConfiguration()
      }));

      const answer=await render(
        crm,"What does Detroit Room 2B cost?"
      );

      expect(answer).toContain("$825");
      expect(answer).not.toContain("$1,600");

    }
  );

  test("configuration failure cannot expose stale personalized quotes",
    ()=>{

      const answer=renderFinancialResponse({
        question:"Dearborn Heights move-in cost on 2026-12-26 with 2 pets",
        answer:"Incorrect model answer.",
        inventory:[{
          propertyId:"ziegler",
          offeringId:"ziegler-home",
          monthlyRent:1600,
          acceptingInquiries:true,
          moveInStatus:"future",
          availableFrom:"2026-12-26",
          financialConfigurationPublished:true,
          financialConfiguration:{
            depositCents:140000
          }
        }]
      });

      expect(answer).toMatch(
        /pricing requires staff confirmation/i
      );

      expect(answer).not.toContain(
        "Illustrative estimate"
      );

    }
  );

});
