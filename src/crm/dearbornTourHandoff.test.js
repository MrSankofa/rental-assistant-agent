"use strict";

const {
  MemoryStore
}=require("./storage");

const {
  updateOffering
}=require("./rentalInventory");

const {
  defaultDearbornFinancialConfiguration
}=require("./rentalFinancialConfiguration");

const {
  dearbornTourHandoff,
  validateDearbornAppointmentDate
}=require("./dearbornTourHandoff");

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

function inquiry(overrides={}){

  return {
    targetId:"ziegler",
    interest:"Tour inquiry",
    consent:{recording:true},
    ...overrides
  };

}

async function publish(crm,input=body()){

  return updateOffering(
    crm,"ziegler-home",input,{actor}
  );

}

describe("Dearborn managed showing eligibility",()=>{

  test("requires an explicitly published offering",
    async()=>{

      expect(
        await dearbornTourHandoff({
          crm:fixture(),
          validated:inquiry()
        })
      ).toBeNull();

    }
  );

  test("returns the registered Dearborn scheduling link",
    async()=>{

      const crm=fixture();

      await publish(crm);

      const result=await dearbornTourHandoff({
        crm,
        validated:inquiry()
      });

      expect(result).toMatchObject({
        propertyId:"ziegler",
        showingAvailable:true,
        showingUrl:
          "https://calendly.com/altruistic-re/dearborn-heights-rental",
        earliestShowing:"2026-12-23",
        bookingRecorded:false
      });

    }
  );

  test("future showing eligibility permits advance inquiries",
    async()=>{

      const crm=fixture();

      await publish(crm,body({
        financialConfiguration:{
          ...defaultDearbornFinancialConfiguration(),
          earliestShowing:"2027-01-10"
        }
      }));

      const result=await dearbornTourHandoff({
        crm,
        validated:inquiry()
      });

      expect(result.earliestShowing)
        .toBe("2027-01-10");

      expect(result.bookingRecorded)
        .toBe(false);

    }
  );

  test.each([
    {acceptingInquiries:false},
    {acceptingTourRequests:false}
  ])("closed operational flags prevent scheduling handoff",
    async overrides=>{

      const crm=fixture();

      await publish(crm,body(overrides));

      expect(
        await dearbornTourHandoff({
          crm,
          validated:inquiry()
        })
      ).toBeNull();

    }
  );

  test("move-in availability is independent of tour eligibility",
    async()=>{

      const crm=fixture();

      await publish(crm,body({
        availableFrom:"2027-02-01"
      }));

      const result=await dearbornTourHandoff({
        crm,
        validated:inquiry()
      });

      expect(result.showingAvailable)
        .toBe(true);

      expect(result.earliestShowing)
        .toBe("2026-12-23");

    }
  );

  test.each([
    {targetId:"virginia"},
    {interest:"General property question"},
    {consent:{recording:false}}
  ])("rejects an unrelated or unauthorized inquiry",
    async overrides=>{

      const crm=fixture();

      await publish(crm);

      expect(
        await dearbornTourHandoff({
          crm,
          validated:inquiry(overrides)
        })
      ).toBeNull();

    }
  );

  test("does not trust a caller-supplied scheduling URL",
    async()=>{

      const crm=fixture();

      await publish(crm);

      const result=await dearbornTourHandoff({
        crm,

        validated:inquiry({
          showingUrl:"https://example.test/unsafe"
        })
      });

      expect(result.showingUrl).toBe(
        "https://calendly.com/altruistic-re/dearborn-heights-rental"
      );

    }
  );

  test("legacy inventory without published terms is excluded",
    async()=>{

      const crm=fixture();

      const input=body();

      delete input.financialConfiguration;

      await publish(crm,input);

      expect(
        await dearbornTourHandoff({
          crm,
          validated:inquiry()
        })
      ).toBeNull();

    }
  );

  test("read failure cannot issue an unverified scheduling link",
    async()=>{

      const crm=fixture();

      crm.store.get=async()=>{
        throw Error("Database unavailable");
      };

      expect(
        await dearbornTourHandoff({
          crm,
          validated:inquiry()
        })
      ).toBeNull();

    }
  );

  test("landlord changes affect subsequent showing handoffs",
    async()=>{

      const crm=fixture();

      const first=await publish(crm);

      await publish(crm,body({
        expectedVersion:first.version,

        financialConfiguration:{
          ...defaultDearbornFinancialConfiguration(),
          earliestShowing:"2026-12-28"
        }
      }));

      const result=await dearbornTourHandoff({
        crm,
        validated:inquiry()
      });

      expect(result.earliestShowing)
        .toBe("2026-12-28");

    }
  );

});

describe("Dearborn appointment calendar boundary",()=>{

  test.each([
    ["2026-12-23T04:59:59Z",false],
    ["2026-12-23T05:00:00Z",true],
    ["2026-12-22T18:00:00-05:00",false],
    ["2026-12-23T09:00:00-05:00",true],
    ["2026-12-24T15:00:00Z",true]
  ])("validates Detroit-local appointment date %s",
    (startsAt,expected)=>{

      expect(
        validateDearbornAppointmentDate({
          startsAt,
          earliestShowing:"2026-12-23"
        })
      ).toBe(expected);

    }
  );

  test.each([
    "",
    "tomorrow",
    "2026-12-23",
    "2026-12-23T09:00:00",
    "2026-02-30T12:00:00Z"
  ])("rejects ambiguous or invalid appointment time %p",
    startsAt=>{

      expect(
        validateDearbornAppointmentDate({
          startsAt,
          earliestShowing:"2026-12-23"
        })
      ).toBe(false);

    }
  );

  test("rejects invalid showing configuration",()=>{

    expect(
      validateDearbornAppointmentDate({
        startsAt:"2026-12-23T15:00:00Z",
        earliestShowing:"tomorrow"
      })
    ).toBe(false);

  });

});
