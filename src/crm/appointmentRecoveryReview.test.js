"use strict";

const {
  MemoryStore,
  StoreConflict
}=require("./storage");

const {
  COLLECTION,
  reviewId
}=require("./appointmentReviews");

const {
  loadRecoveryReview
}=require("./appointmentRecoveryReview");

const booking={
  id:"b_"+"a".repeat(40),
  propertyId:"virginia"
};

async function fixture(scope="rental-staging"){

  const crm={
    scope,
    store:new MemoryStore()
  };

  const id=reviewId(
    scope,booking.id
  );

  async function createReview(overrides={}){

    return crm.store.create(
      COLLECTION,id,{
        id,
        scope,
        bookingId:booking.id,
        propertyId:booking.propertyId,
        purpose:"property-tour",
        fingerprint:"a".repeat(64),
        reviewedAt:
          "2026-12-07T14:00:00.000Z",
        ...overrides
      }
    );

  }

  return {crm,id,createReview};

}

describe.each([
  "rental-staging",
  "rental-live"
])("Recovery review protection: %s",scope=>{

  test("absence of a review receives atomic protection",async()=>{

    const f=await fixture(scope);

    const result=await loadRecoveryReview(
      f.crm,booking
    );

    expect(result).toEqual({
      blocked:false,
      guard:{
        operation:"assertAbsent",
        collection:COLLECTION,
        id:f.id
      }
    });

  });

  test("existing rental review receives version protection",async()=>{

    const f=await fixture(scope);

    await f.createReview();

    const result=await loadRecoveryReview(
      f.crm,booking
    );

    expect(result.blocked).toBe(false);

    expect(result.guard).toMatchObject({
      operation:"replace",
      collection:COLLECTION,
      id:f.id
    });

    expect(result.guard.expectedVersion)
      .toBeDefined();

  });

  test.each([
    {purpose:"other-appointment"},
    {purpose:"unknown"},
    {scope:"incorrect-scope"},
    {propertyId:"ziegler"},
    {fingerprint:"invalid"},
    {reviewedAt:"invalid"}
  ])("incompatible review blocks recovery %j",async overrides=>{

    const f=await fixture(scope);

    await f.createReview(overrides);

    expect(await loadRecoveryReview(
      f.crm,booking
    )).toEqual({
      blocked:true,
      guard:null
    });

  });

  test("concurrent non-tour review blocks recovery batch",async()=>{

    const f=await fixture(scope);

    const protection=await loadRecoveryReview(
      f.crm,booking
    );

    await f.createReview({
      purpose:"other-appointment"
    });

    await expect(f.crm.store.commit([
      protection.guard,
      {
        operation:"create",
        collection:"audits",
        id:"fictional-recovery-audit",
        value:{type:"recovery"}
      }
    ])).rejects.toBeInstanceOf(
      StoreConflict
    );

    expect(await f.crm.store.list(
      "audits"
    )).toHaveLength(0);

  });

  test("changed landlord classification rejects stale recovery batch",async()=>{

    const f=await fixture(scope);

    await f.createReview();

    const protection=await loadRecoveryReview(
      f.crm,booking
    );

    const row=await f.crm.store.get(
      COLLECTION,f.id
    );

    await f.crm.store.replace(
      COLLECTION,f.id,{
        ...row.value,
        purpose:"other-appointment"
      },row.version
    );

    await expect(f.crm.store.commit([
      protection.guard,
      {
        operation:"create",
        collection:"audits",
        id:"fictional-recovery-audit",
        value:{type:"recovery"}
      }
    ])).rejects.toBeInstanceOf(
      StoreConflict
    );

    expect(await f.crm.store.list(
      "audits"
    )).toHaveLength(0);

  });

});
