"use strict";

const {CRM}=require("./workflows");
const {MemoryStore}=require("./storage");

const {
  exchangeReturnLink,
  getProspectContext
}=require("./prospectIdentity");

const {
  enabled,
  requestProspectAuthentication,
  AUTH_LINK_TTL_MS
}=require("./prospectEmailAuthentication");

const email="fictional-auth@example.test";

const now=Date.parse(
  "2026-12-06T23:00:00Z"
);

async function fixture(scope="rental-staging"){
  const live=scope==="rental-live";

  const store=new MemoryStore();

  store.databaseId=live
    ?"rental-leads-prod"
    :"rental-email-staging";

  const crm=new CRM(store,scope);

  const env={
    K_SERVICE:live
      ?"rental-assistant-live-candidate"
      :"rental-assistant-staging",
    GOOGLE_CLOUD_PROJECT:"altruistic-platform",
    CRM_SCOPE:scope,
    CRM_DATABASE:store.databaseId,
    CRM_BACKEND:"firestore",
    CRM_DELIVERY_MODE:"disabled",
    CRM_PRODUCTION_EMAIL_ENABLED:"false",
    CRM_REAL_INTAKE_ENABLED:live?"true":"false",
    PROSPECT_SESSION_ENABLED:"true",
    PUBLIC_ORIGIN:
      "https://rental-assistant-live-candidate-mucnnafpaa-ul.a.run.app",
    PHASE28_PROSPECT_EMAIL_AUTH_ENABLED:"true",
    PHASE28_PROSPECT_EMAIL_AUTH_LIVE_ENABLED:"true",
    PHASE28_PROSPECT_AUTH_EMAIL_DELIVERY_ENABLED:"true",
    PHASE28_PROSPECT_AUTH_TEST_DELIVERY:"true",
    PHASE28_AUTH_TEST_RECIPIENT:email,
    PROSPECT_AUTH_RESEND_API_KEY:"re_fictional_test"
  };

  const lead=await crm.intake({
    name:"Fictional Authentication Prospect",
    email,
    preferredChannel:"email",
    domain:"rental",
    targetId:"virginia",
    source:"fictional-test",
    interest:"Rental inquiry",
    consent:{
      recording:true,
      email:false,
      sms:false
    }
  },{origin:"staff"});

  const deliver=jest.fn(async()=>({
    status:"accepted",
    provider:"resend",
    providerId:"fictional-message"
  }));

  async function run(input={},options={}){
    return requestProspectAuthentication(crm,{
      email,
      propertyId:"virginia",
      ...input
    },{
      env,
      now,
      humanVerified:true,
      deliver,
      ...options
    });
  }

  return {
    crm,store,lead,env,deliver,run
  };
}

test("feature disabled by default",async()=>{
  const f=await fixture();

  delete f.env.PHASE28_PROSPECT_EMAIL_AUTH_ENABLED;

  expect(enabled(f.crm,f.env)).toBe(false);

  expect(await f.run()).toEqual({accepted:true});
  expect(f.deliver).not.toHaveBeenCalled();
});

test("requires independently verified human request",async()=>{
  const f=await fixture();

  expect(await f.run({},{
    humanVerified:false
  })).toEqual({accepted:true});

  expect(f.deliver).not.toHaveBeenCalled();
});

test("matching prospect receives existing return-link format",async()=>{
  const f=await fixture();

  expect(await f.run()).toEqual({accepted:true});

  expect(f.deliver).toHaveBeenCalledTimes(1);

  const message=f.deliver.mock.calls[0][0];

  expect(message.to).toBe(email);

  const url=message.text.split("\n")
    .find(line=>line.startsWith("https://"));

  const fragment=new URLSearchParams(
    new URL(url).hash.slice(1)
  );

  const token=[...fragment.values()][0];

  const session=await exchangeReturnLink(
    f.store,token,{
      clock:()=>now+1000
    }
  );

  const context=await getProspectContext(
    f.store,session.sessionToken,{
      clock:()=>now+2000
    }
  );

  expect(context.engagementId)
    .toBe(f.lead.engagementId);

  expect(context.propertyId).toBe("virginia");

  expect(JSON.stringify(
    await f.store.list("returnlinks")
  )).not.toContain(token);
});

test("authentication link expires after 30 minutes",async()=>{
  const f=await fixture();

  await f.run();

  const records=await f.store.list(
    "returnlinks"
  );

  expect(records).toHaveLength(1);

  expect(Date.parse(records[0].expiresAt))
    .toBe(now+AUTH_LINK_TTL_MS);
});

test("unknown identity has same response as known identity",async()=>{
  const f=await fixture("rental-live");

  const unknown=await f.run({
    email:"unknown@example.test"
  });

  expect(f.deliver).not.toHaveBeenCalled();

  const known=await f.run();

  expect(known).toEqual(unknown);
});

test("wrong property does not deliver an authentication link",async()=>{
  const f=await fixture();

  expect(await f.run({
    propertyId:"ziegler"
  })).toEqual({accepted:true});

  expect(f.deliver).not.toHaveBeenCalled();
});

test("staging cannot send to arbitrary recipients",async()=>{
  const f=await fixture();

  await f.run({
    email:"different@example.test"
  });

  expect(f.deliver).not.toHaveBeenCalled();
});

test("production requires separate authorization",async()=>{
  const f=await fixture("rental-live");

  delete f.env.PHASE28_PROSPECT_EMAIL_AUTH_LIVE_ENABLED;

  await f.run();

  expect(f.deliver).not.toHaveBeenCalled();
});

test("authentication does not enable general email delivery",async()=>{
  const f=await fixture();

  f.env.CRM_PRODUCTION_EMAIL_ENABLED="true";

  await f.run();

  expect(f.deliver).not.toHaveBeenCalled();
});

test("authentication requires dedicated delivery authorization",async()=>{
  const f=await fixture();

  delete f.env.PHASE28_PROSPECT_AUTH_EMAIL_DELIVERY_ENABLED;

  await f.run();

  expect(f.deliver).not.toHaveBeenCalled();
});

test("rejects private staff service",async()=>{
  const f=await fixture();

  f.env.K_SERVICE="rental-assistant-staff-staging";

  await f.run();

  expect(f.deliver).not.toHaveBeenCalled();
});

test("rate limited requests do not create links",async()=>{
  const f=await fixture();

  for(let i=0;i<5;i++){
    await f.run();
  }

  expect(f.deliver).toHaveBeenCalledTimes(3);

  expect(await f.store.list("returnlinks"))
    .toHaveLength(3);
});

test("archived prospect cannot request authentication",async()=>{
  const f=await fixture();

  const row=await f.store.get(
    "engagements",f.lead.engagementId
  );

  await f.store.replace(
    "engagements",f.lead.engagementId,{
      ...row.value,
      archivedAt:new Date(now).toISOString()
    },row.version
  );

  await f.run();

  expect(f.deliver).not.toHaveBeenCalled();
});

test("superseded prospect cannot request authentication",async()=>{
  const f=await fixture();

  const row=await f.store.get(
    "engagements",f.lead.engagementId
  );

  await f.store.replace(
    "engagements",f.lead.engagementId,{
      ...row.value,
      supersededBy:"fictional-replacement"
    },row.version
  );

  await f.run();

  expect(f.deliver).not.toHaveBeenCalled();
});

test("provider errors do not reveal identity or credentials",async()=>{
  const f=await fixture();

  f.deliver.mockRejectedValue(
    Error("Private provider error")
  );

  expect(await f.run()).toEqual({accepted:true});
});

test("branded production authentication uses canonical branded origin",async()=>{
  const f=await fixture("rental-live");

  f.env.PHASE26_BRANDED_DOMAIN_ENABLED="true";

  await f.run();

  const message=f.deliver.mock.calls[0][0];

  expect(message.text).toContain(
    "https://rentals.altruisticdevelopment.com/"
  );
});
