"use strict";

const {
  parseManagedLeaseRequest
}=require("./managedLeaseRequest");

function input(overrides={}){

  return {
    managedFinancials:true,
    tenantName:"Fictional Applicant",
    tenantPrevAddress:"100 Example Street",
    tenantPhone:"3135550100",
    tenantEmail:"fictional@example.test",
    startDate:"2026-12-26",
    signingDate:"2026-12-23",
    approvedPetCount:"2",
    ...overrides
  };

}

describe("Managed Dearborn lease requests",()=>{

  test("separates applicant and financial preparation inputs",()=>{

    expect(
      parseManagedLeaseRequest(input())
    ).toEqual({

      applicantFields:{
        tenantName:"Fictional Applicant",
        tenantPrevAddress:"100 Example Street",
        tenantPhone:"3135550100",
        tenantEmail:"fictional@example.test"
      },

      financialRequest:{
        propertyId:"ziegler",
        offeringId:"ziegler-home",
        commencementDate:"2026-12-26",
        signingDate:"2026-12-23",
        approvedPetCount:2
      }

    });

  });

  test.each([
    "rentAmount",
    "depositAmount",
    "totalAmount",
    "monthlyPetRentAmount",
    "endDate",
    "financialSnapshot",
    "templateApproved"
  ])("rejects caller-controlled field %s",key=>{

    expect(()=>{
      parseManagedLeaseRequest(
        input({[key]:"1"})
      );
    }).toThrow();

  });

  test.each([
    "",
    "-1",
    "1.5",
    "two",
    "01",
    null,
    undefined,
    true,
    "21"
  ])("rejects invalid approved pet count %p",value=>{

    expect(()=>{
      parseManagedLeaseRequest(
        input({approvedPetCount:value})
      );
    }).toThrow();

  });

  test.each(["0","1","2",0,1,2])(
    "accepts explicit pet count %p",
    value=>{

      expect(
        parseManagedLeaseRequest(
          input({approvedPetCount:value})
        ).financialRequest.approvedPetCount
      ).toBe(Number(value));

    }
  );

  test("requires explicit managed mode",()=>{

    expect(()=>{
      parseManagedLeaseRequest(
        input({managedFinancials:false})
      );
    }).toThrow();

  });

  test("requires the commencement date",()=>{

    expect(()=>{
      parseManagedLeaseRequest(
        input({startDate:""})
      );
    }).toThrow();

  });

  test("rejects a signing date after commencement",()=>{

    expect(()=>{
      parseManagedLeaseRequest(
        input({signingDate:"2026-12-27"})
      );
    }).toThrow();

  });

});
