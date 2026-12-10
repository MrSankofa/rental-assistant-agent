"use strict";

const {CRM}=require("./workflows");
const {MemoryStore}=require("./storage");

const {
  legacyContactId
}=require("./canonicalIdentityRelease");

const {
  inspectContactIdentities
}=require("./alternateContactIdentities");

const {
  inspectIdentityCorrection,
  executeIdentityCorrection
}=require("./identityCorrectionService");

const actor="staff:accounts.google.com:123456789";

const now=new Date(
  "2026-12-09T21:05:00.000Z"
);

async function fixture(){
  const crm=new CRM(
    new MemoryStore(),
    "rental-staging"
  );

  const email="incorrect@example.test";

  const contactId=legacyContactId(
    crm.scope,{
      type:"email",
      value:email
    }
  );

  const engagementId="e_"+"a".repeat(40);

  await crm.store.create(
    "contacts",contactId,{
      id:contactId,
      scope:crm.scope,
      name:"Fictional Correction Prospect",
      email,
      phone:"",
      preferredChannel:"email",
      identityEpoch:"original-epoch",
      consent:{
        recording:true,
        email:true,
        sms:false
      }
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

  const inventory=await inspectContactIdentities(
    crm,contactId,{actor}
  );

  const identityId=inventory.identities.find(
    identity=>identity.primary
  ).id;

  async function inspect(overrides={}){
    return inspectIdentityCorrection(
      crm,contactId,{
        identityId,
        action:"correct",
        ...overrides
      },{actor,now}
    );
  }

  async function execute(overrides={}){
    const row=await crm.store.get(
      "contacts",contactId
    );

    return executeIdentityCorrection(
      crm,contactId,{
        identityId,
        action:"correct",
        value:"corrected@example.test",
        reason:"Correct fictional contact information",
        expectedVersion:row.version,
        confirmed:true,
        ...overrides
      },{actor,now}
    );
  }

  return {
    crm,
    contactId,
    engagementId,
    identityId,
    inspect,
    execute
  };
}

test("inspection exposes selected identity and current version",async()=>{
  const f=await fixture();

  const result=await f.inspect();

  expect(result.contactId).toBe(f.contactId);

  expect(result.version).toEqual(
    expect.any(String)
  );

  expect(result.identity).toMatchObject({
    id:f.identityId,
    primary:true,
    type:"email"
  });
});

test("inspection never modifies contact or rental records",async()=>{
  const f=await fixture();

  const before=await f.crm.store.get(
    "contacts",f.contactId
  );

  await f.inspect();

  expect(await f.crm.store.get(
    "contacts",f.contactId
  )).toEqual(before);

  expect(await f.crm.store.list(
    "audits"
  )).toHaveLength(0);
});

test("inspection discloses that real database execution is unavailable",async()=>{
  const f=await fixture();

  const result=await f.inspect();

  expect(result.execution.productionEnabled)
    .toBe(false);

  expect(result.execution.firestoreEnabled)
    .toBe(false);
});

test("inspection reports the incomplete dependency coverage blocker",async()=>{
  const f=await fixture();

  const result=await f.inspect();

  expect(result.dependencies.coverageComplete)
    .toBe(false);

  expect(result.blockers).toContainEqual(
    expect.objectContaining({
      code:"DEPENDENCY_COVERAGE_INCOMPLETE"
    })
  );
});

test("every returned blocker includes a resolution action",async()=>{
  const f=await fixture();

  const result=await f.inspect();

  expect(result.blockers.length)
    .toBeGreaterThan(0);

  for(const blocker of result.blockers){
    expect(blocker.resolutionAction)
      .toEqual(expect.any(String));

    expect(blocker.resolutionAction.length)
      .toBeGreaterThan(0);
  }
});

test("inspection identifies a protected active appointment",async()=>{
  const f=await fixture();

  await f.crm.store.create(
    "bookings","fictional-booking",{
      id:"fictional-booking",
      engagementId:f.engagementId,
      status:"scheduled"
    }
  );

  const result=await f.inspect();

  expect(result.dependencies.activeAppointmentDependency)
    .toBe(true);

  expect(result.observations).toContainEqual(
    expect.objectContaining({
      collection:"bookings",
      recordId:"fictional-booking"
    })
  );
});

test("inspection rejects unknown identity",async()=>{
  const f=await fixture();

  await expect(f.inspect({
    identityId:"ci_"+"b".repeat(40)
  })).rejects.toHaveProperty("status",404);
});

test("inspection rejects unauthorized staff identity",async()=>{
  const f=await fixture();

  await expect(inspectIdentityCorrection(
    f.crm,f.contactId,{
      identityId:f.identityId,
      action:"correct"
    },{actor:"prospect",now}
  )).rejects.toHaveProperty("status",403);
});

test("inspection rejects unsupported operations",async()=>{
  const f=await fixture();

  await expect(f.inspect({
    action:"force-delete"
  })).rejects.toHaveProperty("status",400);
});

test("primary deletion requires replacement rather than deletion",async()=>{
  const f=await fixture();

  const result=await f.inspect({
    action:"delete-incorrect"
  });

  expect(result.blockers).toContainEqual(
    expect.objectContaining({
      code:"PRIMARY_REPLACEMENT_REQUIRED"
    })
  );
});

test("execution dispatches existing primary correction transaction",async()=>{
  const f=await fixture();

  await f.execute();

  const row=await f.crm.store.get(
    "contacts",f.contactId
  );

  expect(row.value.email)
    .toBe("corrected@example.test");

  expect(row.value.consent.email)
    .toBe(false);
});

test("execution cannot bypass stale contact version",async()=>{
  const f=await fixture();

  await expect(f.execute({
    expectedVersion:"stale"
  })).rejects.toHaveProperty("status",409);
});

test("execution cannot bypass confirmation",async()=>{
  const f=await fixture();

  await expect(f.execute({
    confirmed:false
  })).rejects.toHaveProperty("status",400);
});

test("execution refuses a non-MemoryStore database",async()=>{
  const f=await fixture();

  const underlying=f.crm.store;

  f.crm.store={
    databaseId:"rental-email-staging",
    get:underlying.get.bind(underlying),
    list:underlying.list.bind(underlying),
    commit:jest.fn()
  };

  await expect(f.execute())
    .rejects.toHaveProperty("status",409);

  expect(f.crm.store.commit)
    .not.toHaveBeenCalled();
});

test("execution does not allow primary identity deletion",async()=>{
  const f=await fixture();

  const row=await f.crm.store.get(
    "contacts",f.contactId
  );

  await expect(executeIdentityCorrection(
    f.crm,f.contactId,{
      action:"delete-incorrect",
      identityId:f.identityId,
      expectedVersion:row.version,
      confirmed:true,
      reason:"Fictional deletion test"
    },{actor,now}
  )).rejects.toHaveProperty("status",409);
});
