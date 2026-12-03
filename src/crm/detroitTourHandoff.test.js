"use strict";

jest.mock("./rentalInventory",()=>({
  listOfferings:jest.fn()
}));

const {listOfferings}=require("./rentalInventory");

const {
  detroitSchedulingEnabled,
  detroitTourHandoff
}=require("./detroitTourHandoff");

const env={
  PHASE26_DETROIT_SCHEDULING_ENABLED:"true",
  K_SERVICE:"rental-assistant-live-candidate",
  GOOGLE_CLOUD_PROJECT:"altruistic-platform",
  CRM_BACKEND:"firestore",
  CRM_SCOPE:"rental-live",
  CRM_DATABASE:"rental-leads-prod",
  PHASE26_DYNAMIC_INVENTORY_ENABLED:"true",
  CRM_REAL_INTAKE_ENABLED:"true",
  CRM_PUBLIC_INTAKE_ENABLED:"true"
};

const crm={scope:"rental-live"};

const validated={
  targetId:"virginia",
  interest:"Tour inquiry",
  consent:{recording:true}
};

const room={
  propertyId:"virginia",
  configured:true,
  acceptingInquiries:true,
  acceptingTourRequests:true,
  moveInStatus:"future",
  availableFrom:"2026-12-26"
};

beforeEach(()=>{
  jest.clearAllMocks();
  listOfferings.mockResolvedValue([room]);
});

test("Detroit tours use the exact approved Calendly event",async()=>{
  expect(await detroitTourHandoff({
    env,crm,validated
  })).toEqual({
    propertyId:"virginia",
    showingAvailable:true,
    showingUrl:
      "https://calendly.com/altruistic-re/detroit-rental",
    bookingRecorded:false,
    requiresStaffReconciliation:true
  });
});

test("future move-in date does not prevent tour scheduling",async()=>{
  expect(await detroitTourHandoff({
    env,crm,validated
  })).toMatchObject({
    showingAvailable:true
  });
});

test.each([
  {PHASE26_DETROIT_SCHEDULING_ENABLED:"false"},
  {CRM_DATABASE:"rental-email-staging"},
  {CRM_SCOPE:"rental-staging"},
  {CRM_REAL_INTAKE_ENABLED:"false"},
  {PHASE26_DYNAMIC_INVENTORY_ENABLED:"false"},
  {CRM_STAFF_ENABLED:"true"},
  {K_SERVICE:"rental-assistant-staging"}
])("fails closed under %j",async changes=>{
  const invalid={...env,...changes};

  expect(detroitSchedulingEnabled(invalid)).toBe(false);

  expect(await detroitTourHandoff({
    env:invalid,crm,validated
  })).toBeNull();

  expect(listOfferings).not.toHaveBeenCalled();
});

test.each([
  {acceptingTourRequests:false},
  {acceptingInquiries:false},
  {configured:false},
  {propertyId:"ziegler"}
])("does not expose scheduling under %j",async changes=>{
  listOfferings.mockResolvedValue([
    {...room,...changes}
  ]);

  expect(await detroitTourHandoff({
    env,crm,validated
  })).toBeNull();
});

test("non-tour inquiries do not receive scheduling",async()=>{
  expect(await detroitTourHandoff({
    env,crm,
    validated:{
      ...validated,
      interest:"General property question"
    }
  })).toBeNull();
});

test("Dearborn inquiries never receive Detroit scheduling",async()=>{
  expect(await detroitTourHandoff({
    env,crm,
    validated:{
      ...validated,targetId:"ziegler"
    }
  })).toBeNull();
});

test("consent remains required",async()=>{
  expect(await detroitTourHandoff({
    env,crm,
    validated:{
      ...validated,
      consent:{recording:false}
    }
  })).toBeNull();
});
