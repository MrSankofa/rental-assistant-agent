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

const {
  FirestoreStore
}=require("../crm/storage");

const suspensionEnv={
  ...env,
  K_SERVICE:"rental-assistant-staff-staging",
  GOOGLE_CLOUD_PROJECT:"altruistic-platform",
  CRM_SCOPE:"rental-staging",
  CRM_DATABASE:"rental-email-staging",
  CRM_BACKEND:"firestore",
  CRM_DELIVERY_MODE:"disabled",
  CRM_PRODUCTION_EMAIL_ENABLED:"false",
  PHASE29_IDENTITY_SUSPENSION_ENABLED:"true"
};

async function persistentFixture(){

  const f=await fixture();

  const underlying=f.crm.store;

  // Verify the API authorization contract without
  // contacting any external database. Actual Firestore
  // service behavior was verified separately.

  const store=new FirestoreStore({
    projectId:"altruistic-platform",
    databaseId:"rental-email-staging",
    scope:"rental-staging",
    fetchFn:async()=>{
      throw Error("External access prohibited in unit tests");
    }
  });

  store.get=underlying.get.bind(underlying);
  store.list=underlying.list.bind(underlying);
  store.commit=jest.fn(
    underlying.commit.bind(underlying)
  );

  f.crm.store=store;

  async function request(
    body={},
    overrides={}
  ){

    return f.request(body,{
      env:suspensionEnv,
      ...overrides
    });
  }

  async function operation(
    action,
    overrides={},
    requestOverrides={}
  ){

    const row=await store.get(
      "contacts",f.contactId
    );

    return request({
      action,
      identityId:f.identityId,
      expectedVersion:row.version,
      confirmed:true,
      reason:"Fictional persistent suspension review",
      ...overrides
    },requestOverrides);
  }

  return {
    ...f,store,request,operation
  };
}

test("persistent suspension capability is independent of destructive execution",async()=>{

  const f=await persistentFixture();

  const result=await f.request({},{
    method:"GET"
  });

  expect(result.correctionControls)
    .toMatchObject({
      suspensionExecutionEnabled:true,
      firestoreExecutionEnabled:false,
      isolatedExecutionEnabled:false
    });
});

test("authorized staging Firestore supports suspension and restoration",async()=>{

  const f=await persistentFixture();

  await f.operation("suspend");

  let row=await f.store.get(
    "contacts",f.contactId
  );

  expect(identitySuspended(
    row.value,"email"
  )).toBe(true);

  expect(row.value.email)
    .toBe(f.email);

  expect(row.value.consent.email)
    .toBe(true);

  await f.operation("restore");

  row=await f.store.get(
    "contacts",f.contactId
  );

  expect(identitySuspended(
    row.value,"email"
  )).toBe(false);

  expect(f.store.commit)
    .toHaveBeenCalledTimes(2);
});

test.each([
  ["PHASE29_IDENTITY_SUSPENSION_ENABLED","false"],
  ["K_SERVICE","rental-assistant-staff-live"],
  ["GOOGLE_CLOUD_PROJECT","another-project"],
  ["CRM_SCOPE","rental-live"],
  ["CRM_DATABASE","rental-leads-prod"],
  ["CRM_BACKEND","memory"],
  ["CRM_PRODUCTION_EMAIL_ENABLED","true"],
  ["CRM_DELIVERY_MODE","enabled"],
  ["FIRESTORE_EMULATOR_HOST","127.0.0.1:8789"]
])("persistent suspension rejects invalid configuration %s",async(key,value)=>{

  const f=await persistentFixture();

  const invalid={
    ...suspensionEnv,
    [key]:value
  };

  await expect(f.operation(
    "suspend",{},{
      env:invalid
    }
  )).rejects.toHaveProperty("status",409);

  expect(f.store.commit)
    .not.toHaveBeenCalled();
});

test("suspension release cannot authorize destructive correction",async()=>{

  const f=await persistentFixture();

  await expect(f.operation(
    "correct",{
      value:"replacement@example.test"
    }
  )).rejects.toHaveProperty("status",409);

  await expect(f.operation(
    "delete-incorrect"
  )).rejects.toHaveProperty("status",409);

  expect(f.store.commit)
    .not.toHaveBeenCalled();
});

test("persistent suspension rejects real staging recipient",async()=>{

  const f=await persistentFixture();

  const row=await f.store.get(
    "contacts",f.contactId
  );

  await f.store.commit([{
    operation:"replace",
    collection:"contacts",
    id:f.contactId,
    expectedVersion:row.version,
    value:{
      ...row.value,
      email:"person@example.com"
    }
  }]);

  f.store.commit.mockClear();

  const inventory=await inspectContactIdentities(
    f.crm,f.contactId,{actor}
  );

  await expect(f.operation(
    "suspend",{
      identityId:inventory.identities[0].id
    }
  )).rejects.toHaveProperty("status",409);

  expect(f.store.commit)
    .not.toHaveBeenCalled();
});

test("persistent suspension rejects a non-staging database",async()=>{

  const f=await persistentFixture();

  f.store.databaseId="rental-leads-prod";

  await expect(f.operation(
    "suspend"
  )).rejects.toHaveProperty("status",409);

  expect(f.store.commit)
    .not.toHaveBeenCalled();
});

test("persistent suspension rejects a non-staging CRM scope",async()=>{

  const f=await persistentFixture();

  f.crm.scope="rental-live";

  await expect(f.operation(
    "suspend"
  )).rejects.toHaveProperty("status",409);

  expect(f.store.commit)
    .not.toHaveBeenCalled();
});

describe("Independent suspension release boundary",()=>{

  const independent={
    ...suspensionEnv,
    PHASE29_IDENTITY_CORRECTION_ENABLED:"false"
  };

  test("persistent suspension works with correction disabled",async()=>{

    const f=await persistentFixture();

    const inventory=await f.request({},{
      method:"GET",
      env:independent
    });

    expect(inventory.correctionControls)
      .toMatchObject({
        inspectionEnabled:false,
        isolatedExecutionEnabled:false,
        firestoreExecutionEnabled:false,
        suspensionExecutionEnabled:true
      });

    await f.operation("suspend",{},{
      env:independent
    });

    const row=await f.store.get(
      "contacts",f.contactId
    );

    expect(identitySuspended(
      row.value,"email"
    )).toBe(true);
  });

  test("independent suspension permits restoration",async()=>{

    const f=await persistentFixture();

    await f.operation("suspend",{},{
      env:independent
    });

    await f.operation("restore",{},{
      env:independent
    });

    const row=await f.store.get(
      "contacts",f.contactId
    );

    expect(identitySuspended(
      row.value,"email"
    )).toBe(false);
  });

  test.each([
    "correct",
    "delete-incorrect",
    "inspect-correction"
  ])("suspension cannot authorize %s",async action=>{

    const f=await persistentFixture();

    await expect(f.operation(
      action,{},{
        env:independent
      }
    )).rejects.toHaveProperty("status",404);

    expect(f.store.commit)
      .not.toHaveBeenCalled();
  });

  test("disabled suspension and correction expose no capability",async()=>{

    const f=await persistentFixture();

    const inventory=await f.request({},{
      method:"GET",
      env:{
        ...independent,
        PHASE29_IDENTITY_SUSPENSION_ENABLED:"false"
      }
    });

    expect(inventory.correctionControls)
      .toBeUndefined();
  });

  async function phoneFixture(
    phone="+12025550100"
  ){

    const f=await persistentFixture();

    const row=await f.store.get(
      "contacts",f.contactId
    );

    await f.store.commit([{
      operation:"replace",
      collection:"contacts",
      id:f.contactId,
      expectedVersion:row.version,
      value:{
        ...row.value,
        phone,
        consent:{
          ...row.value.consent,
          sms:true
        }
      }
    }]);

    const inventory=await inspectContactIdentities(
      f.crm,f.contactId,{actor}
    );

    const identity=inventory.identities.find(
      identity=>
        identity.type==="phone" &&
        identity.primary
    );

    expect(identity).toBeDefined();

    f.store.commit.mockClear();

    return {
      ...f,
      phone,
      phoneIdentityId:identity.id
    };
  }

  test("fictional phone suspends independently of email",async()=>{

    const f=await phoneFixture();

    const before=await f.store.get(
      "contacts",f.contactId
    );

    await f.operation("suspend",{
      identityId:f.phoneIdentityId
    },{
      env:independent
    });

    const after=await f.store.get(
      "contacts",f.contactId
    );

    expect(identitySuspended(
      after.value,"phone"
    )).toBe(true);

    expect(identitySuspended(
      after.value,"email"
    )).toBe(false);

    expect(after.value.email)
      .toBe(before.value.email);

    expect(after.value.phone)
      .toBe(before.value.phone);

    expect(after.value.consent)
      .toEqual(before.value.consent);
  });

  test("fictional phone restoration preserves consent",async()=>{

    const f=await phoneFixture();

    const before=await f.store.get(
      "contacts",f.contactId
    );

    await f.operation("suspend",{
      identityId:f.phoneIdentityId
    });

    await f.operation("restore",{
      identityId:f.phoneIdentityId
    });

    const after=await f.store.get(
      "contacts",f.contactId
    );

    expect(identitySuspended(
      after.value,"phone"
    )).toBe(false);

    expect(after.value.consent)
      .toEqual(before.value.consent);
  });

  test("email and phone suspension states remain independent",async()=>{

    const f=await phoneFixture();

    await f.operation("suspend");

    await f.operation("suspend",{
      identityId:f.phoneIdentityId
    });

    await f.operation("restore",{
      identityId:f.phoneIdentityId
    });

    const row=await f.store.get(
      "contacts",f.contactId
    );

    expect(identitySuspended(
      row.value,"email"
    )).toBe(true);

    expect(identitySuspended(
      row.value,"phone"
    )).toBe(false);
  });

  test("rejects phones outside approved staging range",async()=>{

    const f=await phoneFixture(
      "+13135550100"
    );

    await expect(f.operation("suspend",{
      identityId:f.phoneIdentityId
    })).rejects.toHaveProperty("status",409);

    expect(f.store.commit)
      .not.toHaveBeenCalled();
  });

  test("phone suspension requires current contact version",async()=>{

    const f=await phoneFixture();

    await expect(f.operation("suspend",{
      identityId:f.phoneIdentityId,
      expectedVersion:"stale"
    })).rejects.toHaveProperty("status",409);

    expect(f.store.commit)
      .not.toHaveBeenCalled();
  });

  test("GET projects suspended phone independently",async()=>{

    const f=await phoneFixture();

    await f.operation("suspend",{
      identityId:f.phoneIdentityId
    });

    const result=await f.request({},{
      method:"GET",
      env:independent
    });

    expect(result.identities).toContainEqual(
      expect.objectContaining({
        id:f.phoneIdentityId,
        type:"phone",
        suspended:true
      })
    );

    expect(result.identities).toContainEqual(
      expect.objectContaining({
        id:f.identityId,
        type:"email",
        suspended:false
      })
    );
  });

});
