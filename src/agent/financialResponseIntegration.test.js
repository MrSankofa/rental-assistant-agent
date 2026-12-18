"use strict";

const https=require("node:https");

const {EventEmitter}=require("node:events");

const {askAI}=require("./openai");

const question=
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

const inventory=[
  {
    propertyId:"virginia",
    offeringId:"virginia-2a",
    monthlyRent:600,
    acceptingApplications:false
  },
  {
    propertyId:"virginia",
    offeringId:"virginia-2b",
    monthlyRent:700,
    moveInStatus:"future",
    availableFrom:"2026-12-26",
    acceptingInquiries:true,
    acceptingTourRequests:true,
    acceptingApplications:true,
    listingUrl:
      "https://www.zillow.com/homedetails/"+
      "1191-Virginia-Park-St-2B-Detroit-MI-48202/"+
      "459918457_zpid/?view=public"
  }
];

function modelMessage(text,id="mock-response"){
  return {
    id,
    output:[{
      type:"message",
      content:[{
        type:"output_text",
        text
      }]
    }]
  };
}

function mockTransport(responses){

  const pending=[...responses];

  return jest.spyOn(https,"request")
    .mockImplementation((url,options,callback)=>{

      const request=new EventEmitter();

      request.write=jest.fn();

      request.end=()=>{

        if(!pending.length){
          throw Error("Unexpected model request");
        }

        const payload=pending.shift();

        const response=new EventEmitter();

        response.statusCode=200;

        callback(response);

        response.emit(
          "data",JSON.stringify(payload)
        );

        response.emit("end");
      };

      return request;
    });
}

afterEach(()=>{
  jest.restoreAllMocks();
});

describe("Actual askAI financial response boundary",()=>{

  test("incorrect model prices cannot reach Detroit comparison response",
    async()=>{

      const transport=mockTransport([
        modelMessage(incorrectAnswer)
      ]);

      const result=await askAI(
        question,null,{
          currentInventory:inventory,
          followUpFormAvailable:true
        }
      );

      expect(transport).toHaveBeenCalledTimes(1);

      expect(result.answer).not.toContain(
        incorrectAnswer
      );

      const room2B=result.answer.split(
        "Detroit Room 2B"
      )[1];

      expect(room2B).toContain(
        "12-month: $700 rent"
      );

      expect(room2B).toContain(
        "6-month: Not offered"
      );

      expect(room2B).toContain(
        "Month-to-month: $825 rent"
      );

      expect(room2B).not.toContain(
        "12-month: $600 rent"
      );

      expect(room2B).not.toContain(
        "6-month: $650 rent"
      );
    }
  );

  test("mixed inquiry retains financial and operational information",
    async()=>{

      mockTransport([
        modelMessage(incorrectAnswer)
      ]);

      const result=await askAI(
        question,null,{
          currentInventory:inventory,
          followUpFormAvailable:true
        }
      );

      expect(result.answer).toContain(
        "$1,015 including application fee"
      );

      expect(result.answer).toContain(
        "$40 application fee is paid separately"
      );

      expect(result.answer).toContain(
        "All utilities and high-speed Wi-Fi"
      );

      expect(result.answer).toContain(
        "2026-12-26"
      );

      expect(result.answer).toContain(
        inventory[1].listingUrl
      );

      expect(result.answer).toContain(
        "Schedule a tour"
      );

      expect(result.answer).toContain(
        "does not itself confirm a booking"
      );
    }
  );

  test("model tool retrieval does not permit contradictory final prices",
    async()=>{

      const transport=mockTransport([
        {
          id:"mock-tool-request",
          output:[{
            type:"function_call",
            name:"getDetroitRentalPricing",
            call_id:"pricing-call",
            arguments:JSON.stringify({
              propertyId:"virginia",
              room:"2B"
            })
          }]
        },
        modelMessage(incorrectAnswer)
      ]);

      const result=await askAI(
        "What are the Detroit Room 2B lease prices?",
        null,{
          currentInventory:inventory
        }
      );

      expect(transport).toHaveBeenCalledTimes(2);

      expect(result.answer).toContain(
        "12-month: $700 rent"
      );

      expect(result.answer).toContain(
        "Month-to-month: $825 rent"
      );

      expect(result.answer).toContain(
        "6-month: Not offered"
      );

      expect(result.answer).not.toContain(
        incorrectAnswer
      );
    }
  );

  test("ordinary nonfinancial model responses remain available",
    async()=>{

      mockTransport([
        modelMessage("Laundry is in the basement.")
      ]);

      const result=await askAI(
        "Does Detroit Room 2B have laundry?",
        null,{
          currentInventory:inventory
        }
      );

      expect(result.answer).toBe(
        "Laundry is in the basement."
      );
    }
  );

  test("Detroit prices do not replace Dearborn Heights responses",
    async()=>{

      mockTransport([
        modelMessage(
          "Dearborn Heights pricing requires confirmation."
        )
      ]);

      const result=await askAI(
        "How much is rent in Dearborn Heights?",
        null,{
          currentInventory:inventory
        }
      );

      expect(result.answer).toMatch(
        /pricing requires staff confirmation/i
      );

      expect(result.answer).not.toContain("$825");
    }
  );

});


describe("Dearborn Heights actual askAI integration",()=>{

  test("incorrect model financial claims are replaced",
    async()=>{

      mockTransport([
        modelMessage(
          "Dearborn Heights rent is $999 and deposit is $50."
        )
      ]);

      const result=await askAI(
        "How much is rent in Dearborn Heights?",
        null,{
          currentInventory:[{
            propertyId:"ziegler",
            offeringId:"ziegler-home",
            monthlyRent:1550,
            acceptingInquiries:true,
            moveInStatus:"future",
            availableFrom:"2026-12-26"
          }]
        }
      );

      expect(result.answer).toContain("$1,550");
      expect(result.answer).toContain("$1,500");
      expect(result.answer).toContain("$3,050");
      expect(result.answer).not.toContain("$999");
      expect(result.answer).not.toContain("$825");
    }
  );

  test("actual response uses exact prorated pet rent",
    async()=>{

      mockTransport([
        modelMessage("The move-in total is $900.")
      ]);

      const result=await askAI(
        "Dearborn Heights move-in cost on 2026-12-26 with 2 pets",
        null,{
          currentInventory:[{
            propertyId:"ziegler",
            offeringId:"ziegler-home",
            monthlyRent:1550,
            acceptingInquiries:true,
            moveInStatus:"future",
            availableFrom:"2026-12-26"
          }]
        }
      );

      expect(result.answer).toContain("$1,838.71");
      expect(result.answer).toContain("$38.71");
      expect(result.answer).not.toContain("$900");
    }
  );

});


describe("Published pricing through actual askAI",()=>{

  const {MemoryStore}=require("../crm/storage");

  const {
    updateOffering
  }=require("../crm/rentalInventory");

  const {
    defaultDearbornFinancialConfiguration
  }=require("../crm/rentalFinancialConfiguration");

  const {
    readAgentInventory
  }=require("./liveRentalInventory");

  const actor=
    "staff:accounts.google.com:123456789012";

  function fixture(){
    return {
      scope:"rental-staging",
      store:new MemoryStore()
    };
  }

  function body(overrides={}){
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

  function save(crm,input){
    return updateOffering(
      crm,"ziegler-home",input,{actor}
    );
  }

  async function ask(crm,question){
    return askAI(
      question,null,{
        currentInventory:
          await readAgentInventory(crm)
      }
    );
  }

  test("subsequent requests consume newly published prices",
    async()=>{

      const crm=fixture();

      const first=await save(crm,body());

      const transport=mockTransport([
        modelMessage("Rent is $999."),
        modelMessage("Rent is still $1,550.")
      ]);

      const question=
        "What is the Dearborn Heights rent and deposit?";

      const before=await ask(crm,question);

      expect(before.answer).toContain("$1,550");
      expect(before.answer).not.toContain("$999");

      await save(crm,body({
        expectedVersion:first.version,
        rentCents:160000,
        financialConfiguration:{
          ...defaultDearbornFinancialConfiguration(),
          depositCents:140000,
          monthlyPetRentCents:12500
        }
      }));

      const after=await ask(crm,question);

      expect(after.answer).toContain("$1,600");
      expect(after.answer).toContain("$1,400");
      expect(after.answer).toContain("$3,000");
      expect(after.answer).not.toContain("$1,550");

      expect(transport).toHaveBeenCalledTimes(2);

    }
  );

  test("actual response uses updated prorated pet charges",
    async()=>{

      const crm=fixture();

      await save(crm,body({
        rentCents:160000,
        financialConfiguration:{
          ...defaultDearbornFinancialConfiguration(),
          depositCents:140000,
          monthlyPetRentCents:12500,
          applicationFeeCents:4500
        }
      }));

      mockTransport([
        modelMessage("Your original price is $1,838.71.")
      ]);

      const result=await ask(
        crm,
        "Dearborn Heights move-in cost on 2026-12-26 with two dogs"
      );

      expect(result.answer).toContain("$1,758.07");
      expect(result.answer).toContain("$1,803.07");
      expect(result.answer).toContain("$48.39");

      expect(result.answer).not.toContain("$1,838.71");
      expect(result.answer).not.toContain(
        "$100 per approved pet"
      );

    }
  );

});
