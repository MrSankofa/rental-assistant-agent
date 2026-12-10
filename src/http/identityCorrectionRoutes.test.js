"use strict";

const {CRM}=require("../crm/workflows");

const {
  MemoryStore
}=require("../crm/storage");

const {
  legacyContactId
}=require("../crm/canonicalIdentityRelease");

const {
  inspectContactIdentities
}=require("../crm/alternateContactIdentities");

const {
  identitySuspended
}=require("../crm/contactIdentitySuspension");

const {
  executeIdentityAction
}=require("./contactIdentityRoutes");

const actor="staff:accounts.google.com:123456789";

const env={
  PHASE29_CONTACT_IDENTITIES_ENABLED:"true",
  PHASE26_ANGULAR_STAFF_ENABLED:"true",
  PHASE29_IDENTITY_CORRECTION_ENABLED:"true"
};

async function fixture(){
  const crm=new CRM(
    new MemoryStore(),
    "rental-staging"
  );

  const email="incorrect@example.test";

  const contactId=legacyContactId(
    crm.scope,{type:"email",value:email}
  );

  await crm.store.create(
    "contacts",contactId,{
      id:contactId,
      scope:crm.scope,
      name:"Fictional API Prospect",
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

  const inventory=await inspectContactIdentities(
    crm,contactId,{actor}
  );

  const identityId=inventory.identities.find(
    identity=>identity.primary
  ).id;

  async function request(
    body={},
    overrides={}
  ){
    return executeIdentityAction({
      crm,
      env,
      actor,
      contactId,
      method:"POST",
      readBody:async()=>body,
      ...overrides
    });
  }

  async function operation(
    action,
    overrides={}
  ){
    const row=await crm.store.get(
      "contacts",contactId
    );

    return request({
      action,
      identityId,
      expectedVersion:row.version,
      confirmed:true,
      reason:"Fictional administrative review",
      ...overrides
    });
  }

  return {
    crm,
    email,
    contactId,
    identityId,
    request,
    operation
  };
}

test("GET exposes correction capability when feature is enabled",async()=>{
  const f=await fixture();

  const result=await f.request({},{
    method:"GET"
  });

  expect(result.correctionControls)
    .toMatchObject({
      inspectionEnabled:true,
      isolatedExecutionEnabled:true,
      firestoreExecutionEnabled:false
    });
});

test("existing identity GET remains unchanged without correction gate",async()=>{
  const f=await fixture();

  const result=await f.request({},{
    method:"GET",
    env:{
      ...env,
      PHASE29_IDENTITY_CORRECTION_ENABLED:"false"
    }
  });

  expect(result.correctionControls)
    .toBeUndefined();

  expect(result.identities)
    .toHaveLength(1);
});

test("inspection is available through private identity API",async()=>{
  const f=await fixture();

  const result=await f.request({
    action:"inspect-correction",
    identityId:f.identityId,
    correctionAction:"correct"
  });

  expect(result.identity.id)
    .toBe(f.identityId);

  expect(result.execution.firestoreEnabled)
    .toBe(false);
});

test("inspection cannot contain privilege override fields",async()=>{
  const f=await fixture();

  await expect(f.request({
    action:"inspect-correction",
    identityId:f.identityId,
    correctionAction:"correct",
    force:true
  })).rejects.toHaveProperty("status",400);
});

test("inspection does not modify contact",async()=>{
  const f=await fixture();

  const before=await f.crm.store.get(
    "contacts",f.contactId
  );

  await f.request({
    action:"inspect-correction",
    identityId:f.identityId,
    correctionAction:"correct"
  });

  expect(await f.crm.store.get(
    "contacts",f.contactId
  )).toEqual(before);
});

test("correction actions require independent feature gate",async()=>{
  const f=await fixture();

  await expect(f.request({
    action:"inspect-correction",
    identityId:f.identityId,
    correctionAction:"correct"
  },{
    env:{
      ...env,
      PHASE29_IDENTITY_CORRECTION_ENABLED:"false"
    }
  })).rejects.toHaveProperty("status",404);
});

test("correction inspection requires verified staff actor",async()=>{
  const f=await fixture();

  await expect(f.request({
    action:"inspect-correction",
    identityId:f.identityId,
    correctionAction:"correct"
  },{
    actor:"prospect"
  })).rejects.toHaveProperty("status",403);
});

test("isolated correction uses existing atomic transaction",async()=>{
  const f=await fixture();

  await f.operation("correct",{
    value:"corrected@example.test"
  });

  const row=await f.crm.store.get(
    "contacts",f.contactId
  );

  expect(row.value.email)
    .toBe("corrected@example.test");

  expect(row.value.consent.email)
    .toBe(false);
});

test("staging correction rejects non-fictional replacement",async()=>{
  const f=await fixture();

  await expect(f.operation("correct",{
    value:"person@example.com"
  })).rejects.toHaveProperty("status",400);
});

test("primary identity deletion remains protected",async()=>{
  const f=await fixture();

  await expect(f.operation(
    "delete-incorrect"
  )).rejects.toHaveProperty("status",409);
});

test("isolated suspension preserves contact and consent",async()=>{
  const f=await fixture();

  await f.operation("suspend");

  const row=await f.crm.store.get(
    "contacts",f.contactId
  );

  expect(identitySuspended(
    row.value,"email"
  )).toBe(true);

  expect(row.value.email)
    .toBe(f.email);

  expect(row.value.consent.email)
    .toBe(true);
});

test("isolated restoration does not restore previous epoch",async()=>{
  const f=await fixture();

  await f.operation("suspend");
  await f.operation("restore");

  const row=await f.crm.store.get(
    "contacts",f.contactId
  );

  expect(identitySuspended(
    row.value,"email"
  )).toBe(false);

  expect(row.value.identityEpoch)
    .not.toBe("original-epoch");
});

test("suspension requires explicit confirmation",async()=>{
  const f=await fixture();

  await expect(f.operation("suspend",{
    confirmed:false
  })).rejects.toHaveProperty("status",400);
});

test("suspension rejects unsupported override fields",async()=>{
  const f=await fixture();

  await expect(f.operation("suspend",{
    force:true
  })).rejects.toHaveProperty("status",400);
});

test("suspension requires current contact version",async()=>{
  const f=await fixture();

  await expect(f.operation("suspend",{
    expectedVersion:"stale"
  })).rejects.toHaveProperty("status",409);
});

test.each([
  "correct",
  "delete-incorrect",
  "suspend",
  "restore"
])("persistent execution remains disabled for %s",async action=>{
  const f=await fixture();

  const underlying=f.crm.store;

  f.crm.store={
    databaseId:"rental-email-staging",
    get:underlying.get.bind(underlying),
    list:underlying.list.bind(underlying),
    commit:jest.fn()
  };

  await expect(f.operation(
    action,
    action==="correct"
      ?{value:"corrected@example.test"}
      :{}
  )).rejects.toHaveProperty("status",409);

  expect(f.crm.store.commit)
    .not.toHaveBeenCalled();
});

test("identity inventory explicitly projects unsuspended primary state",async()=>{
  const f=await fixture();

  const result=await f.request({},{
    method:"GET"
  });

  expect(result.identities).toContainEqual(
    expect.objectContaining({
      id:f.identityId,
      primary:true,
      suspended:false
    })
  );
});

test("identity inventory projects suspension after administrative operation",async()=>{
  const f=await fixture();

  await f.operation("suspend");

  const result=await f.request({},{
    method:"GET"
  });

  expect(result.identities).toContainEqual(
    expect.objectContaining({
      id:f.identityId,
      primary:true,
      suspended:true
    })
  );
});

test("identity inventory projects restored state",async()=>{
  const f=await fixture();

  await f.operation("suspend");
  await f.operation("restore");

  const result=await f.request({},{
    method:"GET"
  });

  expect(result.identities).toContainEqual(
    expect.objectContaining({
      id:f.identityId,
      suspended:false
    })
  );
});
