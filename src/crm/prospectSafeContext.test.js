"use strict";

const {
  safeProspectContext
}=require("./prospectSafeContext");

const fixture={
  propertyId:"virginia",
  stage:"TOUR_SCHEDULED",
  prospectName:"Fictional Prospect",
  engagementId:"e_"+"a".repeat(40),
  nextAction:"Private landlord instruction",
  staffNotes:"Confidential screening note",
  phone:"5555550100"
};

test("does not expose arbitrary internal instructions",()=>{
  const r=safeProspectContext(fixture);

  expect(r.nextAction).toBe(
    "Review your confirmed tour information."
  );

  expect(JSON.stringify(r))
    .not.toMatch(/Private landlord|Confidential|555555/);
});

test("does not expose arbitrary stage content",()=>{
  const r=safeProspectContext({
    ...fixture,
    stage:"private staff instruction"
  });

  expect(r.stage).toBe("REVIEW_REQUIRED");
});

test("rejects unknown property context",()=>{
  expect(()=>safeProspectContext({
    ...fixture,
    propertyId:"unapproved"
  })).toThrow();
});

test("preserves server-verified engagement association",()=>{
  expect(safeProspectContext(fixture).engagementId)
    .toBe(fixture.engagementId);
});

test("every canonical rental stage has safe guidance",()=>{
  const {RENTAL_STAGES}=require("./workflows");

  for(const stage of RENTAL_STAGES){
    const result=safeProspectContext({
      ...fixture,stage
    });

    expect(result.stage).toBe(stage);
    expect(result.nextAction.length)
      .toBeGreaterThan(10);
  }
});

describe("customer-facing stage presentation",()=>{

  const {
    describeProspectStage
  }=require("./prospectSafeContext");

  test.each([
    ["CONTACT_CAPTURED","Rental inquiry received"],
    ["UNDER_LANDLORD_REVIEW","Application under review"],
    ["APPLICATION_UNDER_REVIEW","Application under review"],
    ["LEASE_SIGNED","Lease signed"],
    ["TOUR_SCHEDULED","Tour recorded as scheduled"]
  ])("translates %s without changing CRM state",(stage,expected)=>{

    expect(describeProspectStage(stage))
      .toBe(expected);

    const result=require("./prospectSafeContext")
      .safeProspectContext({
        propertyId:"ziegler",
        stage
      });

    expect(result.stage).toBe(stage);

  });

  test.each([
    "UNRECOGNIZED_STAGE",
    "constructor",
    "__proto__",
    undefined
  ])("unknown stage receives conservative description: %s",stage=>{

    expect(describeProspectStage(stage))
      .toBe("Rental team confirmation required");

  });

});
