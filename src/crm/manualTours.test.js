"use strict";

const {CRM}=require("./workflows");

const {
  MemoryStore,
  StoreConflict
}=require("./storage");

const {
  listTours,
  manageManualTour
}=require("./manualTours");

const actor="staff:accounts.google.com:123456789";

const now=new Date("2026-12-04T00:30:00Z");

async function fixture(propertyId="virginia"){
  const crm=new CRM(
    new MemoryStore(),"rental-staging"
  );

  const lead=await crm.intake({
    name:"Fictional Manual Tour",
    email:"manual-tour@example.test",
    preferredChannel:"email",
    domain:"rental",
    targetId:propertyId,
    source:"fictional-test",
    interest:"Tour inquiry",
    consent:{
      recording:true,
      email:false,
      sms:false
    }
  },{origin:"staff"});

  const engagementId=lead.engagementId;

  async function run(action="schedule",changes={},time=now){
    const row=await crm.store.get(
      "engagements",engagementId
    );

    return manageManualTour(
      crm,engagementId,
      {
        action,
        confirmed:true,
        expectedVersion:row.version,
        requestId:require("crypto").randomUUID(),
        ...(action==="schedule"
          ?{
            startsAt:"2026-12-10T18:00:00-05:00",
            endsAt:"2026-12-10T18:30:00-05:00",
            source:"facebook"
          }
          :{}),
        ...changes
      },
      {actor,now:time}
    );
  }

  return {crm,lead,engagementId,run};
}

describe.each(["virginia","ziegler"])(
  "Manual tour lifecycle: %s",
  propertyId=>{

    test("schedules manual appointment atomically",async()=>{
      const f=await fixture(propertyId);
      const result=await f.run();

      expect(result).toMatchObject({
        stage:"TOUR_SCHEDULED",
        status:"scheduled",
        provider:"manual",
        deliveryEnabled:false,
        startsAt:"2026-12-10T23:00:00.000Z"
      });

      const record=await f.crm.store.get(
        "bookings",result.bookingId
      );

      expect(record.value).toMatchObject({
        propertyId,
        source:"facebook",
        engagementId:f.engagementId,
        crmSyncStatus:"completed"
      });

      expect(
        (await f.crm.history(f.engagementId)).stage
      ).toBe("TOUR_SCHEDULED");
    });

    test("reschedules without creating duplicate booking",async()=>{
      const f=await fixture(propertyId);
      const first=await f.run();

      const result=await f.run("reschedule",{
        bookingId:first.bookingId,
        startsAt:"2026-12-11T23:00:00Z",
        endsAt:"2026-12-11T23:30:00Z"
      });

      expect(result.bookingId).toBe(first.bookingId);
      expect(result.startsAt)
        .toBe("2026-12-11T23:00:00.000Z");

      expect(await f.crm.store.list("bookings",10))
        .toHaveLength(1);
    });

    test("cancels and permits a subsequent new tour",async()=>{
      const f=await fixture(propertyId);
      const first=await f.run();

      const cancelled=await f.run("cancel",{
        bookingId:first.bookingId
      });

      expect(cancelled.stage).toBe("TOUR_CANCELLED");

      const next=await f.run();

      expect(next.bookingId).not.toBe(first.bookingId);

      expect(await f.crm.store.list("bookings",10))
        .toHaveLength(2);
    });

    test.each([
      ["complete","TOUR_COMPLETED"],
      ["no-show","NO_SHOW"]
    ])("records %s after appointment ends",async(action,stage)=>{
      const f=await fixture(propertyId);
      const first=await f.run();

      const result=await f.run(
        action,
        {bookingId:first.bookingId},
        new Date("2026-12-11T01:00:00Z")
      );

      expect(result.stage).toBe(stage);

      expect(
        (await f.crm.history(f.engagementId)).stage
      ).toBe(stage);
    });
  }
);

test("repeated request is idempotent",async()=>{
  const f=await fixture();

  const row=await f.crm.store.get(
    "engagements",f.engagementId
  );

  const request={
    action:"schedule",
    confirmed:true,
    expectedVersion:row.version,
    requestId:"fictional-request-123456",
    startsAt:"2026-12-10T23:00:00Z",
    endsAt:"2026-12-10T23:30:00Z",
    source:"phone"
  };

  const first=await manageManualTour(
    f.crm,f.engagementId,request,{actor,now}
  );

  const retry=await manageManualTour(
    f.crm,f.engagementId,request,{actor,now}
  );

  expect(retry.duplicate).toBe(true);
  expect(retry.bookingId).toBe(first.bookingId);

  expect(await f.crm.store.list("bookings",10))
    .toHaveLength(1);
});

test("rejects reuse of operation ID with different data",async()=>{
  const f=await fixture();
  const row=await f.crm.store.get(
    "engagements",f.engagementId
  );

  const changes={
    expectedVersion:row.version,
    requestId:"fictional-request-duplicate"
  };

  await f.run("schedule",changes);

  await expect(f.run("schedule",{
    ...changes,source:"email"
  })).rejects.toHaveProperty("status",409);
});

test("stale version prevents appointment creation",async()=>{
  const f=await fixture();

  await expect(f.run("schedule",{
    expectedVersion:"stale-version"
  })).rejects.toHaveProperty("status",409);

  expect(await f.crm.store.list("bookings",10))
    .toHaveLength(0);
});

test("concurrent scheduling creates only one appointment",async()=>{
  const f=await fixture();

  const results=await Promise.allSettled([
    f.run(),f.run()
  ]);

  expect(results.filter(
    r=>r.status==="fulfilled"
  )).toHaveLength(1);

  expect(await f.crm.store.list("bookings",10))
    .toHaveLength(1);
});

test("atomic conflict leaves appointment and stage unchanged",async()=>{
  const f=await fixture();

  const auditCount=(
    await f.crm.store.list("audits",100)
  ).length;

  f.crm.store.commit=async()=>{
    throw new StoreConflict();
  };

  await expect(f.run())
    .rejects.toHaveProperty("status",409);

  expect(await f.crm.store.list("bookings",10))
    .toHaveLength(0);

  expect(
    (await f.crm.history(f.engagementId)).stage
  ).toBe("CONTACT_CAPTURED");

  expect(await f.crm.store.list("audits",100))
    .toHaveLength(auditCount);
});

test("requires confirmed operation",async()=>{
  const f=await fixture();

  await expect(f.run("schedule",{
    confirmed:false
  })).rejects.toHaveProperty("status",400);
});

test("rejects appointment time without timezone",async()=>{
  const f=await fixture();

  await expect(f.run("schedule",{
    startsAt:"2026-12-10T18:00:00"
  })).rejects.toHaveProperty("status",400);
});

test("rejects past appointment creation",async()=>{
  const f=await fixture();

  await expect(f.run("schedule",{
    startsAt:"2026-12-01T23:00:00Z",
    endsAt:"2026-12-01T23:30:00Z"
  })).rejects.toHaveProperty("status",400);
});

test("allows verified early completion while preserving scheduled times",
  async()=>{
    const f=await fixture();
    const first=await f.run();

    const result=await f.run("complete",{
      bookingId:first.bookingId
    });

    expect(result).toMatchObject({
      stage:"TOUR_COMPLETED",
      status:"completed",
      startsAt:first.startsAt,
      endsAt:first.endsAt,
      deliveryEnabled:false
    });

    const row=await f.crm.store.get(
      "bookings",first.bookingId
    );

    expect(row.value.updatedBy).toBe(actor);

    expect(row.value.updatedAt)
      .toBe(now.toISOString());

    expect(
      (await f.crm.history(f.engagementId)).stage
    ).toBe("TOUR_COMPLETED");
});

test("still rejects premature no-show",async()=>{
  const f=await fixture();
  const first=await f.run();

  await expect(f.run("no-show",{
    bookingId:first.bookingId
  })).rejects.toHaveProperty("status",409);
});

test("permits appointment starting in the current minute",
  async()=>{
    const f=await fixture();

    const result=await f.run(
      "schedule",
      {
        startsAt:"2026-12-04T00:30:00Z",
        endsAt:"2026-12-04T00:35:00Z"
      },
      new Date("2026-12-04T00:30:45Z")
    );

    expect(result.stage).toBe("TOUR_SCHEDULED");
});

test("rejects second active manual appointment",async()=>{
  const f=await fixture();

  await f.run();

  await expect(f.run())
    .rejects.toHaveProperty("status",409);
});

test("does not modify a Calendly-managed booking",async()=>{
  const f=await fixture();

  await expect(f.run("cancel",{
    bookingId:"b_"+"a".repeat(40)
  })).rejects.toHaveProperty("status",409);
});

test("rejects unverified staff actor",async()=>{
  const f=await fixture();

  await expect(listTours(
    f.crm,f.engagementId,{actor:"staff"}
  )).rejects.toHaveProperty("status",403);
});

test("lists appointments only for selected engagement",async()=>{
  const f=await fixture();
  const booking=await f.run();

  const tours=await listTours(
    f.crm,f.engagementId,{actor}
  );

  expect(tours.stage).toBe("TOUR_SCHEDULED");
  expect(tours.bookings).toHaveLength(1);

  expect(tours.bookings[0]).toMatchObject({
    id:booking.bookingId,
    provider:"manual",
    source:"facebook"
  });
});

test("manual operations preserve appointment history",async()=>{
  const f=await fixture();
  const first=await f.run();

  await f.run("reschedule",{
    bookingId:first.bookingId,
    startsAt:"2026-12-12T23:00:00Z",
    endsAt:"2026-12-12T23:30:00Z"
  });

  const audits=(
    await f.crm.store.list("audits",100)
  ).filter(a=>a.action==="manual-tour-reschedule");

  expect(audits).toHaveLength(1);

  expect(audits[0].previousBooking.startsAt)
    .toBe("2026-12-10T23:00:00.000Z");

  expect(audits[0].nextBooking.startsAt)
    .toBe("2026-12-12T23:00:00.000Z");
});

describe("Manual prospect creation compatibility",()=>{

  const {
    createManualProspect
  }=require("./manualProspects");

  async function manualFixture(propertyId="virginia"){
    const crm=new CRM(
      new MemoryStore(),"rental-staging"
    );

    const lead=await createManualProspect(crm,{
      name:"Fictional Manual Compatibility",
      email:"manual-compatibility@example.test",
      phone:"",
      source:"Facebook Marketplace",
      externalReference:"manual-compatibility-001",
      targetId:propertyId,
      interest:"Tour inquiry",
      notes:"Fictional integration regression",
      recordingConfirmed:true
    },{actor});

    async function schedule(){
      const row=await crm.store.get(
        "engagements",lead.engagementId
      );

      return manageManualTour(
        crm,lead.engagementId,{
          action:"schedule",
          confirmed:true,
          expectedVersion:row.version,
          requestId:require("crypto").randomUUID(),
          startsAt:"2026-12-10T23:00:00Z",
          endsAt:"2026-12-10T23:30:00Z",
          source:"facebook"
        },{actor,now}
      );
    }

    return {crm,lead,schedule};
  }

  test.each(["virginia","ziegler"])(
    "loads manually created prospect: %s",
    async propertyId=>{
      const f=await manualFixture(propertyId);

      const result=await listTours(
        f.crm,f.lead.engagementId,{actor}
      );

      expect(result).toMatchObject({
        engagementId:f.lead.engagementId,
        stage:"CONTACT_CAPTURED",
        bookings:[]
      });
    }
  );

  test.each(["virginia","ziegler"])(
    "schedules manually created prospect: %s",
    async propertyId=>{
      const f=await manualFixture(propertyId);

      const result=await f.schedule();

      expect(result).toMatchObject({
        stage:"TOUR_SCHEDULED",
        provider:"manual",
        deliveryEnabled:false
      });

      const row=await f.crm.store.get(
        "contacts",f.lead.contactId
      );

      expect(row.value.consent).toMatchObject({
        recording:false,
        email:false,
        sms:false
      });

      expect(row.value.staffRecording.confirmed)
        .toBe(true);
    }
  );

  test.each([
    ["missing staff confirmation",{
      confirmed:false
    }],
    ["unverified staff identity",{
      actor:"staff"
    }],
    ["invalid authorization timestamp",{
      at:"invalid"
    }]
  ])("rejects %s",async(description,changes)=>{
    const f=await manualFixture();

    const row=await f.crm.store.get(
      "contacts",f.lead.contactId
    );

    await f.crm.store.replace(
      "contacts",f.lead.contactId,{
        ...row.value,
        staffRecording:{
          ...row.value.staffRecording,
          ...changes
        }
      },row.version
    );

    await expect(listTours(
      f.crm,f.lead.engagementId,{actor}
    )).rejects.toHaveProperty("status",409);

    await expect(f.schedule())
      .rejects.toHaveProperty("status",409);

    expect(await f.crm.store.list("bookings"))
      .toHaveLength(0);
  });
});

describe("Historical completed showing",()=>{

  const historical={
    startsAt:"2026-12-01T18:00:00-05:00",
    endsAt:"2026-12-01T18:30:00-05:00",
    source:"in-person"
  };

  test("records completed tour without a future appointment",
    async()=>{
      const f=await fixture();

      const result=await f.run(
        "record-completed",historical
      );

      expect(result).toMatchObject({
        stage:"TOUR_COMPLETED",
        status:"completed",
        startsAt:"2026-12-01T23:00:00.000Z",
        endsAt:"2026-12-01T23:30:00.000Z",
        deliveryEnabled:false
      });

      const booking=await f.crm.store.get(
        "bookings",result.bookingId
      );

      expect(booking.value).toMatchObject({
        provider:"manual",
        status:"completed",
        outcomeRecordedAt:now.toISOString(),
        outcomeRecordedBy:actor
      });

      const engagement=await f.crm.store.get(
        "engagements",f.engagementId
      );

      expect(engagement.value.activeTourBookingId)
        .toBeNull();

      expect(engagement.value.stage)
        .toBe("TOUR_COMPLETED");

      expect(await f.crm.store.list("tasks",100))
        .toEqual([]);
  });

  test("does not record a future showing as historical",
    async()=>{
      const f=await fixture();

      await expect(f.run(
        "record-completed",
        {
          ...historical,
          startsAt:"2026-12-11T18:00:00Z",
          endsAt:"2026-12-11T18:30:00Z"
        }
      )).rejects.toHaveProperty("status",400);
  });

  test("preserves existing appointment ownership",
    async()=>{
      const f=await fixture();

      await f.run();

      await expect(
        f.run("record-completed",historical)
      ).rejects.toHaveProperty("status",409);

      expect(await f.crm.store.list("bookings",100))
        .toHaveLength(1);
  });

  test("requires verified historical completion",
    async()=>{
      const f=await fixture();

      await expect(f.run(
        "record-completed",
        {...historical,confirmed:false}
      )).rejects.toHaveProperty("status",400);
  });

  test("rejects repeated historical completion",
    async()=>{
      const f=await fixture();

      await f.run(
        "record-completed",historical
      );

      await expect(
        f.run("record-completed",historical)
      ).rejects.toHaveProperty("status",409);
  });
});

const outcomeClock=
  new Date("2026-12-11T01:00:00Z");

async function completedTourFixture(){

  const f=await fixture();

  const first=await f.run();

  await f.run(
    "complete",
    {bookingId:first.bookingId},
    outcomeClock
  );

  return {...f,first};
}

async function correctOutcome(
  f,
  outcome="no-show",
  overrides={}
){

  const booking=await f.crm.store.get(
    "bookings",f.first.bookingId
  );

  return f.run(
    "correct-outcome",{
      bookingId:f.first.bookingId,
      expectedBookingVersion:booking.version,
      outcome,
      reason:"Correct fictional attendance record",
      ...overrides
    },
    outcomeClock
  );
}

test("completed manual tour can be corrected to no-show",async()=>{

  const f=await completedTourFixture();

  const result=await correctOutcome(f);

  expect(result).toMatchObject({
    stage:"NO_SHOW",
    status:"no-show",
    bookingId:f.first.bookingId,
    deliveryEnabled:false
  });

  expect(
    (await f.crm.history(
      f.engagementId
    )).stage
  ).toBe("NO_SHOW");

  expect(
    await f.crm.store.list("bookings")
  ).toHaveLength(1);
});

test("corrected no-show can be changed back to completed",async()=>{

  const f=await completedTourFixture();

  await correctOutcome(f);

  const result=await correctOutcome(
    f,"completed"
  );

  expect(result.stage)
    .toBe("TOUR_COMPLETED");
});

test("mistaken manual cancellation can be corrected to no-show",async()=>{

  const f=await fixture();

  const first=await f.run();

  await f.run(
    "cancel",
    {bookingId:first.bookingId},
    outcomeClock
  );

  const result=await correctOutcome({
    ...f,first
  });

  expect(result.stage)
    .toBe("NO_SHOW");
});

test("outcome correction preserves scheduled appointment times",async()=>{

  const f=await completedTourFixture();

  const before=await f.crm.store.get(
    "bookings",f.first.bookingId
  );

  await correctOutcome(f);

  const after=await f.crm.store.get(
    "bookings",f.first.bookingId
  );

  expect(after.value.startsAt)
    .toBe(before.value.startsAt);

  expect(after.value.endsAt)
    .toBe(before.value.endsAt);

  expect(after.value.provider)
    .toBe(before.value.provider);

  expect(after.value.createdAt)
    .toBe(before.value.createdAt);
});

test("outcome correction appends history and preserves original transition",async()=>{

  const f=await completedTourFixture();

  const before=await f.crm.history(
    f.engagementId
  );

  await correctOutcome(f);

  const after=await f.crm.history(
    f.engagementId
  );

  expect(after.history.slice(0,-1))
    .toEqual(before.history);

  expect(after.history.at(-1))
    .toMatchObject({
      from:"TOUR_COMPLETED",
      stage:"NO_SHOW",
      actor,
      operation:"tour-outcome-correction"
    });

  const audits=await f.crm.store.list(
    "audits"
  );

  expect(audits.some(a=>
    a.type==="manual-tour-correct-outcome" &&
    a.details.reason===
      "Correct fictional attendance record"
  )).toBe(true);
});

test("outcome correction requires an explicit reason",async()=>{

  const f=await completedTourFixture();

  await expect(
    correctOutcome(f,"no-show",{
      reason:""
    })
  ).rejects.toHaveProperty(
    "status",400
  );
});

test("outcome correction rejects stale booking version",async()=>{

  const f=await completedTourFixture();

  await expect(
    correctOutcome(f,"no-show",{
      expectedBookingVersion:"stale"
    })
  ).rejects.toHaveProperty(
    "status",409
  );
});

test("outcome correction rejects invalid outcome",async()=>{

  const f=await completedTourFixture();

  await expect(
    correctOutcome(f,"scheduled")
  ).rejects.toHaveProperty(
    "status",400
  );
});

test("unchanged outcome does not create false correction history",async()=>{

  const f=await completedTourFixture();

  await expect(
    correctOutcome(f,"completed")
  ).rejects.toHaveProperty(
    "status",409
  );
});

test("outcome correction cannot rewind application activity",async()=>{

  const f=await completedTourFixture();

  const row=await f.crm.store.get(
    "engagements",f.engagementId
  );

  await f.crm.store.replace(
    "engagements",f.engagementId,{
      ...row.value,
      stage:"APPLICATION_INVITED",
      application:{
        status:"invited"
      }
    },row.version
  );

  await expect(
    correctOutcome(f)
  ).rejects.toHaveProperty(
    "status",409
  );
});

test("outcome correction cannot overwrite a subsequent active appointment",async()=>{

  const f=await completedTourFixture();

  await correctOutcome(f);

  const later=await f.run(
    "schedule",{
      startsAt:"2026-12-12T18:00:00Z",
      endsAt:"2026-12-12T18:30:00Z"
    },outcomeClock
  );

  await expect(
    correctOutcome(f,"completed")
  ).rejects.toHaveProperty(
    "status",409
  );

  expect(
    (await f.crm.history(
      f.engagementId
    )).activeTourBookingId
  ).toBe(later.bookingId);
});

test("failed correction leaves original appointment and stage intact",async()=>{

  const f=await completedTourFixture();

  const before=await f.crm.store.get(
    "bookings",f.first.bookingId
  );

  f.crm.store.commit=async()=>{

    throw new StoreConflict();
  };

  await expect(
    correctOutcome(f)
  ).rejects.toHaveProperty(
    "status",409
  );

  expect(
    await f.crm.store.get(
      "bookings",f.first.bookingId
    )
  ).toEqual(before);

  expect(
    (await f.crm.history(
      f.engagementId
    )).stage
  ).toBe("TOUR_COMPLETED");
});

async function calendlyOutcomeFixture(){

  const f=await fixture();

  const first=await f.run();

  const manual=await f.crm.store.get(
    "bookings",first.bookingId
  );

  const engagement=await f.crm.store.get(
    "engagements",f.engagementId
  );

  const inviteeUri=
    "https://api.calendly.com/scheduled_events/fictional-event/invitees/fictional-invitee";

  const {bookingId}=require("./calendlyBookings");

  const id=bookingId(inviteeUri);

  await f.crm.store.commit([
    {
      operation:"delete",
      collection:"bookings",
      id:first.bookingId,
      expectedVersion:manual.version
    },
    {
      operation:"create",
      collection:"bookings",
      id,
      value:{
        ...manual.value,
        id,
        provider:"calendly",
        source:"calendly",
        providerInviteeId:inviteeUri,
        providerStatus:"active"
      }
    },
    {
      operation:"replace",
      collection:"engagements",
      id:f.engagementId,
      expectedVersion:engagement.version,
      value:{
        ...engagement.value,
        activeTourBookingId:id
      }
    }
  ]);

  return {
    ...f,
    first:{
      ...first,
      bookingId:id
    }
  };
}

async function recordProviderOutcome(
  f,
  action,
  overrides={},
  time=outcomeClock
){

  const row=await f.crm.store.get(
    "bookings",f.first.bookingId
  );

  return f.run(
    action,{
      bookingId:f.first.bookingId,
      expectedBookingVersion:row.version,
      reason:"Fictional landlord-confirmed outcome",
      ...overrides
    },time
  );
}

test.each([
  ["complete","completed","TOUR_COMPLETED"],
  ["no-show","no-show","NO_SHOW"]
])("records actual Calendly outcome: %s",async(action,status,stage)=>{

  const f=await calendlyOutcomeFixture();

  const result=await recordProviderOutcome(
    f,action
  );

  expect(result).toMatchObject({
    provider:"calendly",
    status,
    stage,
    deliveryEnabled:false
  });

  const booking=await f.crm.store.get(
    "bookings",f.first.bookingId
  );

  expect(booking.value.providerStatus)
    .toBe("active");

  expect(booking.value.providerInviteeId)
    .toContain("fictional-invitee");

  expect(
    (await f.crm.history(
      f.engagementId
    )).activeTourBookingId
  ).toBeNull();
});

test("Calendly no-show cannot be recorded before appointment ends",async()=>{

  const f=await calendlyOutcomeFixture();

  await expect(
    recordProviderOutcome(
      f,"no-show",{},now
    )
  ).rejects.toHaveProperty(
    "status",409
  );
});

test("landlord cannot reschedule external Calendly booking through outcome service",async()=>{

  const f=await calendlyOutcomeFixture();

  await expect(
    f.run("reschedule",{
      bookingId:f.first.bookingId,
      startsAt:"2026-12-12T18:00:00Z",
      endsAt:"2026-12-12T18:30:00Z"
    })
  ).rejects.toHaveProperty(
    "status",409
  );
});

test("landlord cannot cancel external Calendly appointment through local outcome service",async()=>{

  const f=await calendlyOutcomeFixture();

  await expect(
    recordProviderOutcome(f,"cancel")
  ).rejects.toHaveProperty(
    "status",409
  );
});

test("Calendly attendance outcome can be corrected without changing provider evidence",async()=>{

  const f=await calendlyOutcomeFixture();

  await recordProviderOutcome(
    f,"complete"
  );

  const result=await correctOutcome(f);

  expect(result).toMatchObject({
    provider:"calendly",
    status:"no-show",
    stage:"NO_SHOW"
  });

  const booking=await f.crm.store.get(
    "bookings",f.first.bookingId
  );

  expect(booking.value.providerStatus)
    .toBe("active");
});

test("tour listing exposes booking version for confirmed correction",async()=>{

  const f=await completedTourFixture();

  const result=await listTours(
    f.crm,f.engagementId,{actor}
  );

  const booking=await f.crm.store.get(
    "bookings",f.first.bookingId
  );

  expect(result.bookings[0].version)
    .toBe(booking.version);
});

test("ambiguous terminal appointment cannot rewrite current outcome",async()=>{

  const f=await completedTourFixture();

  const original=await f.crm.store.get(
    "bookings",f.first.bookingId
  );

  const other="mb_"+"f".repeat(32);

  await f.crm.store.create(
    "bookings",other,{
      ...original.value,
      id:other
    }
  );

  await expect(
    correctOutcome(f)
  ).rejects.toHaveProperty(
    "status",409
  );
});

const {
  processBooking
}=require("./calendlyBookings");

async function cancelProviderBooking(f){

  const row=await f.crm.store.get(
    "bookings",f.first.bookingId
  );

  return processBooking(
    f.crm,{
      type:"canceled",
      inviteeId:row.value.providerInviteeId
    }
  );
}

test.each([
  ["complete","completed","TOUR_COMPLETED"],
  ["no-show","no-show","NO_SHOW"]
])("provider cancellation preserves landlord outcome: %s",
async(action,status,stage)=>{

  const f=await calendlyOutcomeFixture();

  await recordProviderOutcome(
    f,action
  );

  const before=await f.crm.history(
    f.engagementId
  );

  const result=await cancelProviderBooking(f);

  expect(result.status)
    .toBe("requires-review");

  const row=await f.crm.store.get(
    "bookings",f.first.bookingId
  );

  expect(row.value)
    .toMatchObject({
      status,
      providerStatus:"canceled",
      crmSyncStatus:"completed",
      providerOutcomeConflict:true
    });

  const after=await f.crm.history(
    f.engagementId
  );

  expect(after.stage).toBe(stage);

  expect(after).toEqual(before);
});

test("duplicate provider cancellation preserves original conflict observation",async()=>{

  const f=await calendlyOutcomeFixture();

  await recordProviderOutcome(
    f,"complete"
  );

  await cancelProviderBooking(f);

  const before=await f.crm.store.get(
    "bookings",f.first.bookingId
  );

  await cancelProviderBooking(f);

  expect(
    await f.crm.store.get(
      "bookings",f.first.bookingId
    )
  ).toEqual(before);
});

test("later provider cancellation does not alter subsequent application activity",async()=>{

  const f=await calendlyOutcomeFixture();

  await recordProviderOutcome(
    f,"complete"
  );

  const row=await f.crm.store.get(
    "engagements",f.engagementId
  );

  await f.crm.store.replace(
    "engagements",f.engagementId,{
      ...row.value,
      stage:"APPLICATION_INVITED",
      application:{
        status:"invited"
      }
    },row.version
  );

  const before=await f.crm.history(
    f.engagementId
  );

  await cancelProviderBooking(f);

  expect(
    await f.crm.history(
      f.engagementId
    )
  ).toEqual(before);

  expect(
    (await f.crm.store.get(
      "bookings",f.first.bookingId
    )).value.status
  ).toBe("completed");
});

test("duplicate provider creation cannot reopen landlord-resolved appointment",async()=>{

  const f=await calendlyOutcomeFixture();

  await recordProviderOutcome(
    f,"no-show"
  );

  const booking=await f.crm.store.get(
    "bookings",f.first.bookingId
  );

  const contact=await f.crm.store.get(
    "contacts",f.lead.contactId
  );

  const result=await processBooking(
    f.crm,{
      type:"created",
      inviteeId:
        booking.value.providerInviteeId,
      engagementId:f.engagementId,
      propertyId:
        booking.value.propertyId,
      email:contact.value.email,
      startsAt:booking.value.startsAt,
      endsAt:booking.value.endsAt
    }
  );

  expect(result.status)
    .toBe("duplicate");

  expect(
    await f.crm.store.get(
      "bookings",f.first.bookingId
    )
  ).toEqual(booking);

  expect(
    (await f.crm.history(
      f.engagementId
    )).stage
  ).toBe("NO_SHOW");
});

async function multipleTourFixture(){

  const f=await fixture();

  const older=await f.run();

  await f.run(
    "no-show",
    {bookingId:older.bookingId},
    outcomeClock
  );

  const current=await f.run(
    "schedule",{
      startsAt:"2026-12-11T18:00:00Z",
      endsAt:"2026-12-11T18:30:00Z"
    },
    outcomeClock
  );

  const laterClock=
    new Date("2026-12-12T01:00:00Z");

  await f.run(
    "complete",
    {bookingId:current.bookingId},
    laterClock
  );

  return {
    ...f,
    older,
    current,
    laterClock
  };
}

async function correctMultipleTour(
  f,bookingId,outcome
){

  const row=await f.crm.store.get(
    "bookings",bookingId
  );

  return f.run(
    "correct-outcome",{
      bookingId,
      expectedBookingVersion:row.version,
      outcome,
      reason:"Fictional current tour correction"
    },
    f.laterClock
  );
}

test("current tour outcome can be corrected when older tours exist",async()=>{

  const f=await multipleTourFixture();

  const older=await f.crm.store.get(
    "bookings",f.older.bookingId
  );

  const result=await correctMultipleTour(
    f,f.current.bookingId,"no-show"
  );

  expect(result.stage)
    .toBe("NO_SHOW");

  expect(
    await f.crm.store.get(
      "bookings",f.older.bookingId
    )
  ).toEqual(older);

  expect(
    await f.crm.store.list("bookings")
  ).toHaveLength(2);
});

test("older appointment cannot rewrite current lifecycle milestone",async()=>{

  const f=await multipleTourFixture();

  await correctMultipleTour(
    f,f.current.bookingId,"no-show"
  );

  await expect(
    correctMultipleTour(
      f,f.older.bookingId,"completed"
    )
  ).rejects.toHaveProperty(
    "status",409
  );

  expect(
    (await f.crm.history(
      f.engagementId
    )).stage
  ).toBe("NO_SHOW");
});

test("current outcome records exact booking attribution",async()=>{

  const f=await multipleTourFixture();

  const e=await f.crm.history(
    f.engagementId
  );

  expect(e.currentTourOutcome)
    .toMatchObject({
      bookingId:f.current.bookingId,
      status:"completed",
      recordedBy:actor
    });

  await correctMultipleTour(
    f,f.current.bookingId,"no-show"
  );

  expect(
    (await f.crm.history(
      f.engagementId
    )).currentTourOutcome
  ).toMatchObject({
    bookingId:f.current.bookingId,
    status:"no-show"
  });
});

test("new appointment clears current terminal outcome attribution",async()=>{

  const f=await completedTourFixture();

  await correctOutcome(f);

  await f.run(
    "schedule",{
      startsAt:"2026-12-12T18:00:00Z",
      endsAt:"2026-12-12T18:30:00Z"
    },outcomeClock
  );

  expect(
    (await f.crm.history(
      f.engagementId
    )).currentTourOutcome
  ).toBeNull();
});

test("legacy appointment without attribution remains correctable when unambiguous",async()=>{

  const f=await completedTourFixture();

  const row=await f.crm.store.get(
    "engagements",f.engagementId
  );

  const legacy={...row.value};

  delete legacy.currentTourOutcome;

  await f.crm.store.replace(
    "engagements",
    f.engagementId,
    legacy,
    row.version
  );

  expect(
    (await correctOutcome(f)).stage
  ).toBe("NO_SHOW");
});

test("legacy multiple appointments without attribution require review",async()=>{

  const f=await multipleTourFixture();

  const row=await f.crm.store.get(
    "engagements",f.engagementId
  );

  const legacy={...row.value};

  delete legacy.currentTourOutcome;

  await f.crm.store.replace(
    "engagements",
    f.engagementId,
    legacy,
    row.version
  );

  await expect(
    correctMultipleTour(
      f,f.current.bookingId,"no-show"
    )
  ).rejects.toHaveProperty(
    "status",409
  );
});

test("in-flight appointment delivery blocks outcome correction",async()=>{

  const f=await completedTourFixture();

  await f.crm.store.create(
    "tasks","fictional-tour-delivery",{
      id:"fictional-tour-delivery",
      engagementId:f.engagementId,
      bookingId:f.first.bookingId,
      status:"approved",
      deliveryStatus:"reserved"
    }
  );

  await expect(
    correctOutcome(f)
  ).rejects.toHaveProperty(
    "status",409
  );
});

test.each([
  [
    "unverified staff actor",
    {recordedBy:"staff"}
  ],
  [
    "malformed staff identity",
    {
      recordedBy:
        "staff:accountsXgoogleXcom:123456789"
    }
  ],
  [
    "system actor",
    {
      recordedBy:
        "system:calendly-reconciliation"
    }
  ],
  [
    "invalid recorded timestamp",
    {recordedAt:"not-a-timestamp"}
  ],
  [
    "different booking attribution",
    {bookingId:"mb_"+"f".repeat(32)}
  ],
  [
    "inconsistent outcome attribution",
    {status:"no-show"}
  ]
])(
  "rejects malformed current appointment attribution: %s",
  async(label,patch)=>{

    const f=await completedTourFixture();

    const engagement=await f.crm.store.get(
      "engagements",f.engagementId
    );

    expect(
      engagement.value.currentTourOutcome
    ).toBeDefined();

    await f.crm.store.replace(
      "engagements",
      f.engagementId,{
        ...engagement.value,
        currentTourOutcome:{
          ...engagement.value.currentTourOutcome,
          ...patch
        }
      },
      engagement.version
    );

    const before=await f.crm.store.get(
      "bookings",f.first.bookingId
    );

    await expect(
      correctOutcome(f)
    ).rejects.toHaveProperty(
      "status",409
    );

    expect(
      await f.crm.store.get(
        "bookings",f.first.bookingId
      )
    ).toEqual(before);

    expect(
      (await f.crm.history(
        f.engagementId
      )).stage
    ).toBe("TOUR_COMPLETED");
  }
);

test("tour response exposes eligible terminal corrections",async()=>{

  const f=await completedTourFixture();

  const result=await listTours(
    f.crm,f.engagementId,{actor}
  );

  const booking=result.bookings.find(
    record=>record.id===f.first.bookingId
  );

  expect(
    booking.outcomeCapabilities.correctionOptions
  ).toEqual(
    expect.arrayContaining(["no-show","cancelled"])
  );

  expect(
    booking.outcomeCapabilities.correctionOptions
  ).not.toContain("completed");
});

test("tour response distinguishes current and older historical outcomes",async()=>{

  const f=await multipleTourFixture();

  const result=await listTours(
    f.crm,f.engagementId,{actor}
  );

  const older=result.bookings.find(
    record=>record.id===f.older.bookingId
  );

  const current=result.bookings.find(
    record=>record.id===f.current.bookingId
  );

  expect(
    older.outcomeCapabilities.correctionOptions
  ).toEqual([]);

  expect(
    current.outcomeCapabilities.correctionOptions
  ).toContain("no-show");
});

test("tour response exposes verified Calendly attendance actions",async()=>{

  const f=await calendlyOutcomeFixture();

  const result=await listTours(
    f.crm,f.engagementId,{actor}
  );

  const booking=result.bookings.find(
    record=>record.id===f.first.bookingId
  );

  expect(booking.outcomeCapabilities)
    .toMatchObject({
      recordCompleted:true,
      correctionOptions:[]
    });

  expect(
    booking.outcomeCapabilities.recordNoShow
  ).toBe(
    Date.parse(booking.endsAt)<=Date.now()
  );
});

test("tour response exposes provider outcome conflict without raw provider identifiers",async()=>{

  const f=await calendlyOutcomeFixture();

  await recordProviderOutcome(
    f,"complete"
  );

  await cancelProviderBooking(f);

  const result=await listTours(
    f.crm,f.engagementId,{actor}
  );

  const booking=result.bookings.find(
    record=>record.id===f.first.bookingId
  );

  expect(booking)
    .toMatchObject({
      status:"completed",
      providerStatus:"canceled",
      providerOutcomeConflict:true,
      landlordOutcome:{
        status:"completed",
        corrected:false
      }
    });

  expect(booking.providerInviteeId)
    .toBeUndefined();

  expect(booking.landlordOutcome.recordedBy)
    .toBeUndefined();

  expect(booking.landlordOutcome.reason)
    .toBeUndefined();
});

test("tour response withholds correction after application progression",async()=>{

  const f=await completedTourFixture();

  const row=await f.crm.store.get(
    "engagements",f.engagementId
  );

  await f.crm.store.replace(
    "engagements",f.engagementId,{
      ...row.value,
      stage:"APPLICATION_INVITED",
      application:{status:"invited"}
    },row.version
  );

  const result=await listTours(
    f.crm,f.engagementId,{actor}
  );

  expect(
    result.bookings[0]
      .outcomeCapabilities.correctionOptions
  ).toEqual([]);
});
