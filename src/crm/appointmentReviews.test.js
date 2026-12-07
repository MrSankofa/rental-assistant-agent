"use strict";

const {
  MemoryStore
}=require("./storage");

const {
  COLLECTION:SNAPSHOT_COLLECTION,
  SNAPSHOT_ID
}=require("./calendlyAppointmentSnapshot");

const {
  COLLECTION,
  reviewId,
  fingerprint,
  applicableReview,
  inspectAppointmentReview,
  confirmAppointmentPurpose
}=require("./appointmentReviews");

const actor=
  "staff:accounts.google.com:123456789";

const now=new Date(
  "2026-12-06T23:00:00Z"
);

const bookingId="b_"+"a".repeat(40);

const appointment={
  bookingId,
  propertyId:"virginia",
  inviteeName:"Fictional Invitee",
  startsAt:"2026-12-07T23:00:00.000Z",
  endsAt:"2026-12-07T23:30:00.000Z",
  status:"upcoming",
  purpose:"confirmation-required",
  source:"calendly-provider"
};

async function fixture(){
  const crm={
    scope:"rental-staging",
    store:new MemoryStore()
  };

  await crm.store.create(
    SNAPSHOT_COLLECTION,SNAPSHOT_ID,{
      id:SNAPSHOT_ID,
      scope:crm.scope,
      schemaVersion:1,
      runId:"fictional-execution",
      observedAt:now.toISOString(),
      from:"2026-11-22T23:00:00Z",
      through:"2027-01-05T23:00:00Z",
      appointments:[appointment]
    }
  );

  async function inspect(){
    return inspectAppointmentReview(
      crm,bookingId,{actor,now}
    );
  }

  async function confirm(
    purpose="property-tour",
    overrides={}
  ){
    const current=await inspect();

    return confirmAppointmentPurpose(
      crm,bookingId,{
        purpose,
        confirmed:true,
        expectedVersion:current.expectedVersion,
        snapshotVersion:current.snapshotVersion,
        ...overrides
      },{actor,now}
    );
  }

  return {crm,inspect,confirm};
}

test("requires verified landlord identity",async()=>{
  const f=await fixture();

  await expect(inspectAppointmentReview(
    f.crm,bookingId,{
      actor:"public-prospect",
      now
    }
  )).rejects.toMatchObject({
    status:403
  });
});

test("confirms rental appointment purpose",async()=>{
  const f=await fixture();

  const result=await f.confirm();

  expect(result).toMatchObject({
    purpose:"property-tour",
    providerModified:false,
    crmStageChanged:false,
    deliveryEnabled:false
  });

  expect((await f.inspect()).review)
    .toMatchObject({
      purpose:"property-tour",
      source:"landlord-confirmed"
    });
});

test("records a non-tour appointment",async()=>{
  const f=await fixture();

  await f.confirm("other-appointment");

  expect((await f.inspect()).review.purpose)
    .toBe("other-appointment");
});

test("rejects unconfirmed landlord decision",async()=>{
  const f=await fixture();

  await expect(f.confirm(
    "property-tour",{
      confirmed:false
    }
  )).rejects.toMatchObject({
    status:400
  });
});

test("rejects browser-supplied actor fields",async()=>{
  const f=await fixture();

  await expect(f.confirm(
    "property-tour",{
      actor
    }
  )).rejects.toMatchObject({
    status:400
  });
});

test("rejects stale snapshot version",async()=>{
  const f=await fixture();

  await expect(f.confirm(
    "property-tour",{
      snapshotVersion:"stale"
    }
  )).rejects.toMatchObject({
    status:409
  });
});

test("rejects stale review version",async()=>{
  const f=await fixture();

  await f.confirm();

  await expect(f.confirm(
    "other-appointment",{
      expectedVersion:null
    }
  )).rejects.toMatchObject({
    status:409
  });
});

test("confirmation creates an audit record",async()=>{
  const f=await fixture();

  await f.confirm();

  const audits=await f.crm.store.list(
    "audits"
  );

  expect(audits).toHaveLength(1);

  expect(audits[0]).toMatchObject({
    actor,
    type:"appointment-purpose-confirmed",
    entityId:bookingId
  });
});

test("confirmation does not create booking or prospect records",async()=>{
  const f=await fixture();

  await f.confirm();

  expect(await f.crm.store.list("bookings"))
    .toHaveLength(0);

  expect(await f.crm.store.list("engagements"))
    .toHaveLength(0);
});

test("existing rental association blocks non-tour classification",async()=>{
  const f=await fixture();

  await f.crm.store.create(
    "bookings",bookingId,{
      id:bookingId,
      engagementId:"e_"+"b".repeat(40)
    }
  );

  await expect(
    f.confirm("other-appointment")
  ).rejects.toMatchObject({
    status:409
  });
});

test("review survives unchanged provider observations",()=>{
  const scope="rental-staging";

  const record={
    id:reviewId(scope,bookingId),
    scope,
    bookingId,
    fingerprint:fingerprint(appointment),
    purpose:"property-tour",
    reviewedAt:now.toISOString()
  };

  expect(applicableReview(
    record,{
      ...appointment,
      status:"in-progress"
    },scope
  )).toMatchObject({
    purpose:"property-tour"
  });
});

test("rescheduled appointment requires fresh review",()=>{
  const scope="rental-staging";

  const record={
    id:reviewId(scope,bookingId),
    scope,
    bookingId,
    fingerprint:fingerprint(appointment),
    purpose:"property-tour",
    reviewedAt:now.toISOString()
  };

  expect(applicableReview(
    record,{
      ...appointment,
      startsAt:"2026-12-07T22:00:00Z"
    },scope
  )).toBeNull();
});

test("review does not cross environment scope",()=>{
  expect(applicableReview({
    id:reviewId("rental-live",bookingId),
    scope:"rental-live",
    bookingId,
    fingerprint:fingerprint(appointment),
    purpose:"property-tour",
    reviewedAt:now.toISOString()
  },appointment,"rental-staging"))
    .toBeNull();
});

test("review decision cannot be silently duplicated",async()=>{
  const f=await fixture();

  await f.confirm();
  await f.confirm();

  expect(await f.crm.store.list(COLLECTION))
    .toHaveLength(1);
});

test("stale provider inventory cannot authorize confirmation",async()=>{
  const f=await fixture();

  await expect(inspectAppointmentReview(
    f.crm,bookingId,{
      actor,
      now:new Date(
        now.getTime()+3*60*60*1000
      )
    }
  )).rejects.toMatchObject({
    status:409
  });
});

test("concurrent booking creation prevents conflicting non-tour review",async()=>{

  const f=await fixture();

  const commit=f.crm.store.commit.bind(
    f.crm.store
  );

  f.crm.store.commit=async writes=>{

    await f.crm.store.create(
      "bookings",bookingId,{
        id:bookingId,
        engagementId:"e_"+"b".repeat(40),
        status:"scheduled"
      }
    );

    return commit(writes);

  };

  await expect(
    f.confirm("other-appointment")
  ).rejects.toMatchObject({
    status:409
  });

  expect(await f.crm.store.list(
    COLLECTION
  )).toHaveLength(0);

  expect(await f.crm.store.list(
    "audits"
  )).toHaveLength(0);

  expect(await f.crm.store.get(
    "bookings",bookingId
  )).not.toBeNull();

});
