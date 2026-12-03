"use strict";

const {CRM}=require("./workflows");
const {MemoryStore}=require("./storage");

const {
  detroitReconciliationEnabled,
  markDetroitTourOffered
}=require("./detroitTourLifecycle");

const env={
  K_SERVICE:"rental-assistant-live-candidate",
  GOOGLE_CLOUD_PROJECT:"altruistic-platform",
  CRM_BACKEND:"firestore",
  CRM_SCOPE:"rental-live",
  CRM_DATABASE:"rental-leads-prod",
  CRM_PUBLIC_INTAKE_ENABLED:"true",
  CRM_REAL_INTAKE_ENABLED:"true",
  PHASE26_DYNAMIC_INVENTORY_ENABLED:"true",
  PHASE26_DETROIT_SCHEDULING_ENABLED:"true",
  PHASE26_DETROIT_RECONCILIATION_ENABLED:"true"
};

async function fixture(overrides={}){
  const crm=new CRM(
    new MemoryStore(),
    "rental-live"
  );

  const validated={
    name:"Fictional Detroit Prospect",
    email:"fictional-detroit@example.test",
    preferredChannel:"email",
    domain:"rental",
    targetId:"virginia",
    source:"fictional-phase26",
    interest:"Tour inquiry",
    consent:{
      recording:true,
      email:false,
      sms:false
    },
    ...overrides
  };

  await crm.intake(validated,{origin:"public"});

  const [engagement]=await crm.listEngagements();

  return {crm,validated,engagement};
}

test("eligible Detroit intake advances to TOUR_OFFERED",async()=>{
  const f=await fixture();

  expect(await markDetroitTourOffered({
    env,...f
  })).toBe(true);

  expect(
    (await f.crm.history(f.engagement.id)).stage
  ).toBe("TOUR_OFFERED");
});

test("repeat inquiry preserves offered stage",async()=>{
  const f=await fixture();

  expect(await markDetroitTourOffered({
    env,...f
  })).toBe(true);

  expect(await markDetroitTourOffered({
    env,...f
  })).toBe(true);
});

test("disabled reconciliation leaves inquiry unchanged",async()=>{
  const f=await fixture();

  expect(await markDetroitTourOffered({
    ...f,
    env:{
      ...env,
      PHASE26_DETROIT_RECONCILIATION_ENABLED:"false"
    }
  })).toBe(false);

  expect(
    (await f.crm.history(f.engagement.id)).stage
  ).toBe("CONTACT_CAPTURED");
});

test("phone-only inquiry does not claim email reconciliation",async()=>{
  const f=await fixture();

  expect(await markDetroitTourOffered({
    env,...f,
    validated:{
      ...f.validated,email:""
    }
  })).toBe(false);

  expect(
    (await f.crm.history(f.engagement.id)).stage
  ).toBe("CONTACT_CAPTURED");
});

test("non-tour inquiry does not advance",async()=>{
  const f=await fixture({
    interest:"General property question"
  });

  expect(await markDetroitTourOffered({
    env,...f
  })).toBe(false);
});

test("scheduled prospect cannot be rewound",async()=>{
  const f=await fixture();

  await markDetroitTourOffered({
    env,...f
  });

  await f.crm.transition(
    f.engagement.id,
    {stage:"TOUR_SCHEDULED"},
    "calendar-verified"
  );

  expect(await markDetroitTourOffered({
    env,...f
  })).toBe(false);

  expect(
    (await f.crm.history(f.engagement.id)).stage
  ).toBe("TOUR_SCHEDULED");
});

test.each([
  {CRM_DATABASE:"rental-email-staging"},
  {CRM_SCOPE:"rental-staging"},
  {K_SERVICE:"rental-assistant-staging"},
  {CRM_STAFF_ENABLED:"true"},
  {FIRESTORE_EMULATOR_HOST:"localhost:8080"}
])("reconciliation fails closed for %j",changes=>{
  expect(
    detroitReconciliationEnabled({
      ...env,...changes
    })
  ).toBe(false);
});
