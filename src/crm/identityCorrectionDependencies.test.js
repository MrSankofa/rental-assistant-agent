"use strict";

const {
  inspectIdentityDependencyRecords
}=require("./identityCorrectionDependencies");

const {
  CRM
}=require("./workflows");

const {
  MemoryStore
}=require("./storage");

const now=new Date(
  "2026-12-09T20:20:00Z"
);

const contactId="c_"+"a".repeat(40);
const engagementId="e_"+"b".repeat(40);
const identityId="ci_"+"c".repeat(40);

const identity={
  id:identityId,
  type:"email",
  value:"incorrect@example.test",
  primary:false,
  purpose:"personal",
  retiredAt:null
};

async function fixture(){
  const crm=new CRM(
    new MemoryStore(),
    "rental-live"
  );

  await crm.store.create(
    "contacts",contactId,{
      id:contactId,
      scope:crm.scope,
      name:"Fictional Dependency Prospect",
      email:"primary@example.test"
    }
  );

  await crm.store.create(
    "engagements",engagementId,{
      id:engagementId,
      contactId,
      scope:crm.scope,
      domain:"rental",
      targetId:"virginia",
      stage:"CONTACT_CAPTURED"
    }
  );

  return crm;
}

function inspect(crm,overrides={}){
  return inspectIdentityDependencyRecords(
    crm,contactId,identity,{
      now,
      ...overrides
    }
  );
}

test("inspects a prospect with no observed dependencies",async()=>{
  const crm=await fixture();

  const result=await inspect(crm);

  expect(result).toMatchObject({
    ownershipConflict:false,
    activeAuthentication:false,
    unresolvedDelivery:false,
    activeAppointmentDependency:false,
    historicalUsage:false
  });

  // Collection inspection alone cannot prove
  // concurrent writer or provider coverage.

  expect(result.coverageComplete).toBe(false);
});

test("detects an active appointment on a related inquiry",async()=>{
  const crm=await fixture();

  await crm.store.create(
    "bookings","fictional-booking",{
      id:"fictional-booking",
      engagementId,
      status:"scheduled",
      provider:"calendly"
    }
  );

  expect(await inspect(crm))
    .toMatchObject({
      activeAppointmentDependency:true
    });
});

test("detects an active booking reference on engagement",async()=>{
  const crm=await fixture();

  const row=await crm.store.get(
    "engagements",engagementId
  );

  await crm.store.replace(
    "engagements",engagementId,{
      ...row.value,
      activeTourBookingId:"fictional-booking"
    },row.version
  );

  expect(await inspect(crm))
    .toMatchObject({
      activeAppointmentDependency:true
    });
});

test("detects completed appointment history",async()=>{
  const crm=await fixture();

  await crm.store.create(
    "bookings","fictional-completed",{
      id:"fictional-completed",
      engagementId,
      status:"completed"
    }
  );

  expect(await inspect(crm))
    .toMatchObject({
      historicalUsage:true
    });
});

test.each([
  "reserved",
  "processing",
  "uncertain",
  "unknown"
])("detects protected delivery status %s",async status=>{
  const crm=await fixture();

  await crm.store.create(
    "tasks","fictional-delivery",{
      id:"fictional-delivery",
      engagementId,
      status:"delivery-reserved",
      delivery:{status}
    }
  );

  expect(await inspect(crm))
    .toMatchObject({
      unresolvedDelivery:true
    });
});

test("detects accepted delivery as historical usage",async()=>{
  const crm=await fixture();

  await crm.store.create(
    "tasks","fictional-accepted",{
      id:"fictional-accepted",
      engagementId,
      status:"completed",
      delivery:{status:"accepted"}
    }
  );

  expect(await inspect(crm))
    .toMatchObject({
      historicalUsage:true
    });
});

test("detects a pending identity authentication request",async()=>{
  const crm=await fixture();

  await crm.store.create(
    "prospect-auth-requests","fictional-auth-request",{
      id:"fictional-auth-request",
      email:"incorrect@example.test",
      status:"pending",
      expiresAt:"2026-12-09T20:25:00Z"
    }
  );

  expect(await inspect(crm))
    .toMatchObject({
      activeAuthentication:true
    });
});

test("does not treat expired request as active",async()=>{
  const crm=await fixture();

  await crm.store.create(
    "prospect-auth-requests","fictional-expired",{
      id:"fictional-expired",
      email:"incorrect@example.test",
      status:"pending",
      expiresAt:"2026-12-09T19:00:00Z"
    }
  );

  expect(await inspect(crm))
    .toMatchObject({
      activeAuthentication:false
    });
});

test("scrubbed processing request is an unresolved security dependency",async()=>{
  const crm=await fixture();

  await crm.store.create(
    "prospect-auth-requests","fictional-processing",{
      id:"fictional-processing",
      status:"processing"
    }
  );

  const result=await inspect(crm);

  expect(result.coverageComplete).toBe(false);

  expect(result.observations)
    .toContainEqual(expect.objectContaining({
      code:"UNATTRIBUTED_AUTH_PROCESSING"
    }));
});

test("unrelated prospect tasks do not block this prospect",async()=>{
  const crm=await fixture();

  await crm.store.create(
    "tasks","fictional-unrelated",{
      id:"fictional-unrelated",
      engagementId:"e_"+"d".repeat(40),
      status:"delivery-reserved",
      delivery:{status:"reserved"}
    }
  );

  expect(await inspect(crm))
    .toMatchObject({
      unresolvedDelivery:false
    });
});

test("detects pending appointment association commands",async()=>{
  const crm=await fixture();

  await crm.store.create(
    "appointment-association-commands",
    "fictional-association",{
      id:"fictional-association",
      contactId,
      engagementId,
      status:"pending"
    }
  );

  expect(await inspect(crm))
    .toMatchObject({
      activeAppointmentDependency:true
    });
});

test("detects conflicting ownership",async()=>{
  const crm=await fixture();

  await crm.store.create(
    "contacts","c_"+"e".repeat(40),{
      id:"c_"+"e".repeat(40),
      email:"incorrect@example.test"
    }
  );

  expect(await inspect(crm))
    .toMatchObject({
      ownershipConflict:true
    });
});

test("detects equivalent formatted phone ownership",async()=>{
  const crm=await fixture();

  await crm.store.create(
    "contacts","c_"+"e".repeat(40),{
      id:"c_"+"e".repeat(40),
      phone:"3135550100"
    }
  );

  const result=await inspectIdentityDependencyRecords(
    crm,contactId,{
      ...identity,
      type:"phone",
      value:"+13135550100"
    },{now}
  );

  expect(result.ownershipConflict).toBe(true);
});

test("fails closed when collection inventory is truncated",async()=>{
  const crm=await fixture();

  const original=crm.store.list.bind(crm.store);

  crm.store.list=async(collection,limit)=>{
    if(collection==="tasks"){
      return Array.from(
        {length:1001},
        (_,i)=>({id:"fixture-"+i})
      );
    }

    return original(collection,limit);
  };

  const result=await inspect(crm);

  expect(result.coverageComplete).toBe(false);

  expect(result.observations)
    .toContainEqual(expect.objectContaining({
      code:"COLLECTION_COVERAGE_INCOMPLETE",
      collection:"tasks"
    }));
});

test("fails closed when collection inspection fails",async()=>{
  const crm=await fixture();

  const original=crm.store.list.bind(crm.store);

  crm.store.list=async(collection,limit)=>{
    if(collection==="bookings"){
      throw Error("Fixture storage unavailable");
    }

    return original(collection,limit);
  };

  const result=await inspect(crm);

  expect(result.coverageComplete).toBe(false);

  expect(result.observations)
    .toContainEqual(expect.objectContaining({
      code:"COLLECTION_UNAVAILABLE",
      collection:"bookings"
    }));
});

test("dependency output excludes raw contact information",async()=>{
  const crm=await fixture();

  const result=await inspect(crm);

  expect(JSON.stringify(result))
    .not.toContain("incorrect@example.test");

  expect(JSON.stringify(result))
    .not.toContain("primary@example.test");
});

test("dependency inspection never changes persisted records",async()=>{
  const crm=await fixture();

  const before=await crm.store.get(
    "contacts",contactId
  );

  await inspect(crm);

  expect(await crm.store.get(
    "contacts",contactId
  )).toEqual(before);

  expect(await crm.store.list("audits"))
    .toHaveLength(0);
});

test("detects an outstanding prospect return link",async()=>{
  const crm=await fixture();

  await crm.store.create(
    "returnlinks","fictional-return-link",{
      id:"fictional-return-link",
      contactId,
      engagementId,
      expiresAt:"2026-12-09T21:00:00Z",
      consumedAt:null
    }
  );

  const result=await inspect(crm);

  expect(result.activeAuthentication).toBe(true);

  expect(result.observations)
    .toContainEqual(expect.objectContaining({
      code:"ACTIVE_RETURN_LINK"
    }));
});

test("expired return links do not count as active",async()=>{
  const crm=await fixture();

  await crm.store.create(
    "returnlinks","fictional-expired-link",{
      id:"fictional-expired-link",
      contactId,
      engagementId,
      expiresAt:"2026-12-09T19:00:00Z",
      consumedAt:null
    }
  );

  expect((await inspect(crm))
    .activeAuthentication).toBe(false);
});

test("consumed links do not count as active return links",async()=>{
  const crm=await fixture();

  await crm.store.create(
    "returnlinks","fictional-consumed-link",{
      id:"fictional-consumed-link",
      contactId,
      engagementId,
      expiresAt:"2026-12-09T21:00:00Z",
      consumedAt:"2026-12-09T20:00:00Z"
    }
  );

  expect((await inspect(crm))
    .activeAuthentication).toBe(false);
});

test("detects an active prospect session",async()=>{
  const crm=await fixture();

  await crm.store.create(
    "prospectsessions","fictional-session",{
      id:"fictional-session",
      contactId,
      engagementId,
      expiresAt:"2026-12-09T21:00:00Z",
      revokedAt:null
    }
  );

  const result=await inspect(crm);

  expect(result.activeAuthentication).toBe(true);

  expect(result.observations)
    .toContainEqual(expect.objectContaining({
      code:"ACTIVE_PROSPECT_SESSION"
    }));
});

test("revoked sessions do not count as active",async()=>{
  const crm=await fixture();

  await crm.store.create(
    "prospectsessions","fictional-revoked-session",{
      id:"fictional-revoked-session",
      contactId,
      engagementId,
      expiresAt:"2026-12-09T21:00:00Z",
      revokedAt:"2026-12-09T20:00:00Z"
    }
  );

  expect((await inspect(crm))
    .activeAuthentication).toBe(false);
});

test("expired sessions do not count as active",async()=>{
  const crm=await fixture();

  await crm.store.create(
    "prospectsessions","fictional-expired-session",{
      id:"fictional-expired-session",
      contactId,
      engagementId,
      expiresAt:"2026-12-09T19:00:00Z",
      revokedAt:null
    }
  );

  expect((await inspect(crm))
    .activeAuthentication).toBe(false);
});

test("missing authentication expiration fails closed",async()=>{
  const crm=await fixture();

  await crm.store.create(
    "prospectsessions","fictional-unknown-session",{
      id:"fictional-unknown-session",
      contactId,
      engagementId,
      revokedAt:null
    }
  );

  expect((await inspect(crm))
    .activeAuthentication).toBe(true);
});

test("unrelated prospect sessions do not block inspection",async()=>{
  const crm=await fixture();

  await crm.store.create(
    "prospectsessions","fictional-unrelated-session",{
      id:"fictional-unrelated-session",
      contactId:"c_"+"d".repeat(40),
      engagementId:"e_"+"e".repeat(40),
      expiresAt:"2026-12-09T21:00:00Z",
      revokedAt:null
    }
  );

  expect((await inspect(crm))
    .activeAuthentication).toBe(false);
});

test("successfully associated command is not an active command",async()=>{

  const crm=await fixture();

  await crm.store.create(
    "appointment-association-commands",
    "fictional-associated-command",{
      id:"fictional-associated-command",
      contactId,
      engagementId,
      status:"associated"
    }
  );

  const result=await inspect(crm);

  expect(result.activeAppointmentDependency)
    .toBe(false);

  expect(result.coverageComplete)
    .toBe(false);
});

test("associated command does not conceal an active appointment",async()=>{

  const crm=await fixture();

  await crm.store.create(
    "appointment-association-commands",
    "fictional-associated-command",{
      id:"fictional-associated-command",
      contactId,
      engagementId,
      status:"associated"
    }
  );

  await crm.store.create(
    "bookings","fictional-active-booking",{
      id:"fictional-active-booking",
      engagementId,
      status:"scheduled"
    }
  );

  expect(await inspect(crm))
    .toMatchObject({
      activeAppointmentDependency:true
    });
});

test("unknown appointment command status remains protected",async()=>{

  const crm=await fixture();

  await crm.store.create(
    "appointment-association-commands",
    "fictional-unknown-command",{
      id:"fictional-unknown-command",
      contactId,
      engagementId,
      status:"unexpected-state"
    }
  );

  expect(await inspect(crm))
    .toMatchObject({
      activeAppointmentDependency:true
    });
});
