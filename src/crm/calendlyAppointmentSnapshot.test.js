"use strict";

const {
  MemoryStore
}=require("./storage");

const {
  listApprovedEvents
}=require("./calendlyEventRegistry");

const {
  COLLECTION,
  SNAPSHOT_ID,
  STALE_MS,
  projectProviderInventory,
  publishAppointmentSnapshot,
  loadAppointmentSnapshot
}=require("./calendlyAppointmentSnapshot");

const now=new Date(
  "2026-12-06T23:00:00Z"
);

const runId="fictional-execution-001";

const approved=listApprovedEvents()
  .find(e=>e.propertyId==="virginia");

const eventUri=
  "https://api.calendly.com/scheduled_events/fixture-event";

function crm(scope="rental-staging"){
  return {
    scope,
    store:new MemoryStore()
  };
}

function entry(overrides={}){
  return {
    propertyId:"virginia",
    scheduledEvent:{
      uri:eventUri,
      event_type:approved.eventTypeUri,
      event_memberships:[
        {user:approved.hostUri}
      ],
      status:"active",
      start_time:"2026-12-07T23:00:00Z",
      end_time:"2026-12-07T23:30:00Z"
    },
    invitee:{
      uri:eventUri+"/invitees/fixture-invitee",
      event:eventUri,
      status:"active",
      name:"Fictional Appointment Prospect",
      email:"fictional@example.test",
      cancel_url:"https://example.test/private-cancel",
      questions_and_answers:[{
        question:"Appointment purpose",
        answer:"Property tour"
      }]
    },
    ...overrides
  };
}

function inventory(appointments=[entry()]){
  return {
    complete:true,
    from:"2026-11-22T23:00:00Z",
    through:"2027-01-05T23:00:00Z",
    appointments
  };
}

function project(
  data=inventory(),
  target=crm()
){
  return projectProviderInventory(
    target,data,{now,runId}
  );
}

test("verified provider appointment is visible without a CRM booking",()=>{
  const result=project();

  expect(result.appointments).toHaveLength(1);

  expect(result.appointments[0]).toMatchObject({
    propertyId:"virginia",
    status:"upcoming",
    purpose:"property-tour",
    source:"calendly-provider"
  });
});

test("missing purpose does not hide real appointment",()=>{
  const a=entry();

  a.invitee.questions_and_answers=[];

  const result=project(
    inventory([a])
  );

  expect(result.appointments[0]).toMatchObject({
    status:"upcoming",
    purpose:"confirmation-required"
  });
});

test("does not persist raw provider or contact information",()=>{
  const result=project(
    inventory(),crm("rental-live")
  );

  const serialized=JSON.stringify(result);

  expect(serialized).not.toContain(
    "fictional@example.test"
  );

  expect(serialized).not.toContain(
    "private-cancel"
  );

  expect(serialized).not.toContain(
    "api.calendly.com"
  );

  expect(serialized).not.toContain(
    "questions_and_answers"
  );
});

test("excludes genuine provider identities from staging",()=>{
  const a=entry();

  a.invitee.email="person@example.com";
  a.invitee.name="Production Person";

  const result=project(
    inventory([a])
  );

  expect(result.appointments).toEqual([]);
});

test("staging display names are synthetic",()=>{
  const result=project();

  expect(result.appointments[0].inviteeName)
    .toBe("Fictional Calendly Invitee");
});

test("rejects unverified property ownership",()=>{
  const a=entry();

  a.scheduledEvent.event_memberships=[
    {user:"https://api.calendly.com/users/unapproved"}
  ];

  expect(()=>project(
    inventory([a])
  )).toThrow();
});

test("rejects incomplete provider inventory",()=>{
  expect(()=>project({
    ...inventory(),
    complete:false
  })).toThrow();
});

test("rejects duplicate provider records",()=>{
  expect(()=>project(
    inventory([entry(),entry()])
  )).toThrow();
});

test("cancelled appointment is not classified upcoming",()=>{
  const a=entry();

  a.invitee.status="canceled";

  expect(project(
    inventory([a])
  ).appointments[0].status)
    .toBe("cancelled");
});

test("conflicting event status requires confirmation",()=>{
  const a=entry();

  a.scheduledEvent.status="canceled";

  expect(project(
    inventory([a])
  ).appointments[0].status)
    .toBe("confirmation-required");
});

test("invalid appointment times fail closed",()=>{
  const a=entry();

  a.scheduledEvent.end_time=
    "2026-12-07T22:00:00Z";

  expect(()=>project(
    inventory([a])
  )).toThrow();
});

test("publishes one versioned snapshot",async()=>{
  const target=crm();

  const result=await publishAppointmentSnapshot(
    target,inventory(),{now,runId}
  );

  expect(result).toMatchObject({
    published:true,
    count:1
  });

  expect(await target.store.list(COLLECTION))
    .toHaveLength(1);

  const loaded=await loadAppointmentSnapshot(
    target,{now}
  );

  expect(loaded.coverage).toBe("complete");
  expect(loaded.appointments).toHaveLength(1);
});

test("older execution cannot overwrite newer snapshot",async()=>{
  const target=crm();

  await publishAppointmentSnapshot(
    target,inventory(),{
      now:new Date(now.getTime()+1000),
      runId:"fictional-newer-execution"
    }
  );

  const older=await publishAppointmentSnapshot(
    target,inventory([]),{now,runId}
  );

  expect(older.published).toBe(false);

  const loaded=await target.store.get(
    COLLECTION,SNAPSHOT_ID
  );

  expect(loaded.value.appointments)
    .toHaveLength(1);
});

test("new snapshot replaces old inventory instead of accumulating records",async()=>{
  const target=crm();

  await publishAppointmentSnapshot(
    target,inventory(),{now,runId}
  );

  await publishAppointmentSnapshot(
    target,inventory([]),{
      now:new Date(now.getTime()+1000),
      runId:"fictional-newer-execution"
    }
  );

  expect(await target.store.list(COLLECTION))
    .toHaveLength(1);

  const loaded=await loadAppointmentSnapshot(
    target,{
      now:new Date(now.getTime()+2000)
    }
  );

  expect(loaded.appointments).toEqual([]);
});

test("missing snapshot reports unavailable rather than zero appointments",async()=>{
  const result=await loadAppointmentSnapshot(
    crm(),{now}
  );

  expect(result.coverage).toBe("unavailable");
});

test("stale inventory is explicitly identified",async()=>{
  const target=crm();

  await publishAppointmentSnapshot(
    target,inventory(),{now,runId}
  );

  const result=await loadAppointmentSnapshot(
    target,{
      now:new Date(
        now.getTime()+STALE_MS+1000
      )
    }
  );

  expect(result.coverage).toBe("stale");
});

test("appointment status is recalculated as time advances",async()=>{
  const target=crm();

  await publishAppointmentSnapshot(
    target,inventory(),{now,runId}
  );

  const result=await loadAppointmentSnapshot(
    target,{
      now:new Date("2026-12-08T00:00:00Z")
    }
  );

  expect(result.appointments[0].status)
    .toBe("elapsed");

  expect(result.coverage).toBe("stale");
});

test("cross-scope stored snapshot is rejected",async()=>{
  const target=crm();

  const record=project();

  await target.store.create(
    COLLECTION,SNAPSHOT_ID,{
      ...record,
      scope:"rental-live"
    }
  );

  await expect(loadAppointmentSnapshot(
    target,{now}
  )).rejects.toThrow();
});
