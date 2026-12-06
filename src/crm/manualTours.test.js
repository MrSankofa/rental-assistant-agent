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
