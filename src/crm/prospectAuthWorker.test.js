"use strict";

const {
  MemoryStore
}=require("./storage");

const {
  workerEnabled,
  deliverVerifiedAuthentication
}=require("./prospectEmailAuthentication");

const now=Date.parse(
  "2026-12-07T01:25:00Z"
);

const email="fictional@example.test";

function fixture(){
  const store=new MemoryStore();

  store.databaseId="rental-email-staging";

  const crm={
    scope:"rental-staging",
    store
  };

  const env={
    K_SERVICE:"rental-prospect-auth-staging",
    GOOGLE_CLOUD_PROJECT:"altruistic-platform",
    CRM_SCOPE:"rental-staging",
    CRM_DATABASE:"rental-email-staging",
    CRM_BACKEND:"firestore",
    CRM_DELIVERY_MODE:"disabled",
    CRM_PRODUCTION_EMAIL_ENABLED:"false",
    PHASE28_PROSPECT_AUTH_WORKER_ENABLED:"true",
    PHASE28_PROSPECT_AUTH_TEST_DELIVERY:"true",
    PHASE28_PROSPECT_AUTH_EMAIL_DELIVERY_ENABLED:"true",
    PHASE28_AUTH_TEST_RECIPIENT:email,
    PROSPECT_AUTH_RESEND_API_KEY:"re_fictional",
    AUTH_LINK_ORIGIN:
      "https://rental-assistant-staging-mucnnafpaa-ul.a.run.app"
  };

  const contact={
    id:"c_"+"a".repeat(40),
    name:"Fictional Prospect",
    email
  };

  const engagement={
    id:"e_"+"b".repeat(40),
    contactId:contact.id,
    domain:"rental",
    targetId:"virginia",
    stage:"TOUR_OFFERED"
  };

  const loadCandidates=jest.fn(
    async()=>({
      complete:true,
      contacts:[contact],
      engagements:[engagement]
    })
  );

  const issue=jest.fn(
    async()=>({
      token:"a".repeat(43)
    })
  );

  const deliver=jest.fn(
    async()=>({status:"accepted"})
  );

  async function execute(
    input={
      email,
      propertyId:"virginia"
    },
    overrides={}
  ){
    return deliverVerifiedAuthentication(
      crm,input,{
        env,now,
        requestCreatedAt:now-1000,
        loadCandidates,
        issue,deliver,
        ...overrides
      }
    );
  }

  return {
    crm,env,
    contact,engagement,
    loadCandidates,
    issue,deliver,execute
  };
}

test("dedicated staging worker can be independently authorized",()=>{
  const {crm,env}=fixture();

  expect(workerEnabled(crm,env))
    .toBe(true);
});

test("public assistant cannot use private authentication delivery",async()=>{
  const f=fixture();

  f.env.K_SERVICE=
    "rental-assistant-staging";

  await expect(f.execute())
    .rejects.toThrow(
      "Authentication worker not authorized"
    );

  expect(f.deliver)
    .not.toHaveBeenCalled();
});

test("worker does not accept general CRM delivery credential",()=>{
  const f=fixture();

  f.env.RESEND_API_KEY="re_general";

  expect(workerEnabled(
    f.crm,f.env
  )).toBe(false);
});

test("staging worker delivers only to explicitly approved recipient",async()=>{
  const f=fixture();

  await f.execute({
    email:"another@example.test",
    propertyId:"virginia"
  });

  expect(f.loadCandidates)
    .not.toHaveBeenCalled();

  expect(f.deliver)
    .not.toHaveBeenCalled();
});

test("worker issues authentication link only for eligible prospect",async()=>{
  const f=fixture();

  expect(await f.execute())
    .toEqual({accepted:true});

  expect(f.issue)
    .toHaveBeenCalledTimes(1);

  expect(f.issue.mock.calls[0][2])
    .toMatchObject({
      requestCreatedAt:now-1000
    });

  expect(f.deliver)
    .toHaveBeenCalledTimes(1);

  expect(f.deliver.mock.calls[0][0])
    .toMatchObject({
      to:email,
      subject:"Continue your rental inquiry securely"
    });
});

test("archived inquiry cannot receive returning prospect link",async()=>{
  const f=fixture();

  f.engagement.archivedAt=
    new Date(now).toISOString();

  await f.execute();

  expect(f.issue)
    .not.toHaveBeenCalled();
});

test("unknown email does not issue link",async()=>{
  const f=fixture();

  f.loadCandidates.mockResolvedValue({
    complete:true,
    contacts:[],
    engagements:[]
  });

  expect(await f.execute())
    .toEqual({accepted:true});

  expect(f.issue)
    .not.toHaveBeenCalled();

  expect(f.deliver)
    .not.toHaveBeenCalled();
});

test("delivery error remains available to private command processor",async()=>{
  const f=fixture();

  f.deliver.mockRejectedValue(
    Error("Fictional provider timeout")
  );

  await expect(f.execute())
    .rejects.toThrow();

  expect(f.deliver)
    .toHaveBeenCalledTimes(1);
});

test("unapproved authentication link origin is rejected",()=>{
  const f=fixture();

  f.env.AUTH_LINK_ORIGIN=
    "https://untrusted.example.test";

  expect(workerEnabled(
    f.crm,f.env
  )).toBe(false);
});

test("production worker requires separate authorization",()=>{
  const f=fixture();

  f.crm.scope="rental-live";
  f.crm.store.databaseId="rental-leads-prod";

  Object.assign(f.env,{
    K_SERVICE:"rental-prospect-auth-live",
    CRM_SCOPE:"rental-live",
    CRM_DATABASE:"rental-leads-prod",
    AUTH_LINK_ORIGIN:
      "https://rentals.altruisticdevelopment.com"
  });

  expect(workerEnabled(
    f.crm,f.env
  )).toBe(false);

  f.env.PHASE28_PROSPECT_AUTH_WORKER_LIVE_ENABLED=
    "true";

  expect(workerEnabled(
    f.crm,f.env
  )).toBe(true);
});
