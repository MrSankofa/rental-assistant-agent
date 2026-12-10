"use strict";

const {CRM}=require("./workflows");

const {
  MemoryStore,
  StoreConflict
}=require("./storage");

const {
  identityId,
  resolveIdentity
}=require("./contactIdentityRegistry");

const {
  legacyContactId
}=require("./canonicalIdentityRelease");

const {
  issueReturnLink,
  exchangeReturnLink,
  getProspectContext
}=require("./prospectIdentity");

const {
  routeFollowup
}=require("./autonomyPolicy");

const {
  eligibleContact
}=require("./appointmentAssociationCandidates");

const {
  identitySuspended,
  suspendPrimaryIdentity,
  restorePrimaryIdentity
}=require("./contactIdentitySuspension");

const actor="staff:accounts.google.com:123456789";

const now=new Date(
  "2026-12-09T20:45:00Z"
);

async function fixture(){
  const crm=new CRM(
    new MemoryStore(),
    "rental-staging"
  );

  const email="fictional@example.test";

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
      name:"Fictional Suspension Prospect",
      email,
      phone:"",
      identityEpoch:"original-epoch",
      preferredChannel:"email",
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
      targetId:"ziegler",
      stage:"CONTACT_CAPTURED",
      nextAction:"Staff review"
    }
  );

  async function suspend(overrides={}){
    const row=await crm.store.get(
      "contacts",contactId
    );

    return suspendPrimaryIdentity(
      crm,contactId,{
        type:"email",
        expectedVersion:row.version,
        reason:"Incorrect contact information",
        confirmed:true,
        ...overrides
      },{actor,now}
    );
  }

  async function restore(overrides={}){
    const row=await crm.store.get(
      "contacts",contactId
    );

    return restorePrimaryIdentity(
      crm,contactId,{
        type:"email",
        expectedVersion:row.version,
        reason:"Contact information confirmed",
        confirmed:true,
        ...overrides
      },{actor,now}
    );
  }

  return {
    crm,
    contactId,
    engagementId,
    email,
    suspend,
    restore,
    contact:async()=>(
      await crm.store.get(
        "contacts",contactId
      )
    ).value
  };
}

test("suspends primary email",async()=>{
  const f=await fixture();

  await f.suspend();

  expect(identitySuspended(
    await f.contact(),"email"
  )).toBe(true);
});

test("email suspension is independent of phone suspension",async()=>{
  const f=await fixture();

  await f.suspend();

  expect(identitySuspended(
    await f.contact(),"phone"
  )).toBe(false);
});

test("preserves primary contact information",async()=>{
  const f=await fixture();

  await f.suspend();

  expect((await f.contact()).email)
    .toBe(f.email);
});

test("preserves existing consent preferences",async()=>{
  const f=await fixture();

  const before=await f.contact();

  await f.suspend();

  expect((await f.contact()).consent)
    .toEqual(before.consent);
});

test("suspension does not archive the contact",async()=>{
  const f=await fixture();

  await f.suspend();

  expect((await f.contact()).archivedAt)
    .toBeUndefined();
});

test("preserves the complete rental engagement",async()=>{
  const f=await fixture();

  const before=await f.crm.store.get(
    "engagements",f.engagementId
  );

  await f.suspend();

  expect(await f.crm.store.get(
    "engagements",f.engagementId
  )).toEqual(before);
});

test("rotates authentication identity epoch",async()=>{
  const f=await fixture();

  await f.suspend();

  expect((await f.contact()).identityEpoch)
    .not.toBe("original-epoch");
});

test("prevents new return links for suspended email",async()=>{
  const f=await fixture();

  await f.suspend();

  await expect(issueReturnLink(
    f.crm.store,{
      contactId:f.contactId,
      engagementId:f.engagementId,
      email:f.email
    },{clock:()=>now.getTime()}
  )).rejects.toHaveProperty("status",404);
});

test("invalidates previously issued return links",async()=>{
  const f=await fixture();

  const link=await issueReturnLink(
    f.crm.store,{
      contactId:f.contactId,
      engagementId:f.engagementId,
      email:f.email
    },{clock:()=>now.getTime()}
  );

  await f.suspend();

  await expect(exchangeReturnLink(
    f.crm.store,
    link.token,{
      clock:()=>now.getTime()
    }
  )).rejects.toHaveProperty("status",401);
});

test("invalidates existing authenticated sessions",async()=>{
  const f=await fixture();

  const link=await issueReturnLink(
    f.crm.store,{
      contactId:f.contactId,
      engagementId:f.engagementId,
      email:f.email
    },{clock:()=>now.getTime()}
  );

  const session=await exchangeReturnLink(
    f.crm.store,
    link.token,{
      clock:()=>now.getTime()
    }
  );

  await f.suspend();

  await expect(getProspectContext(
    f.crm.store,
    session.sessionToken,{
      clock:()=>now.getTime()
    }
  )).rejects.toHaveProperty("status",403);
});

test("suspended email cannot resolve through legacy identity lookup",async()=>{
  const f=await fixture();

  await f.suspend();

  await expect(resolveIdentity(
    f.crm,{
      type:"email",
      value:f.email
    }
  )).rejects.toHaveProperty("status",409);
});

test("suspended email cannot resolve through registry lookup",async()=>{
  const f=await fixture();

  const id=identityId(
    f.crm.scope,{
      type:"email",
      value:f.email
    }
  );

  await f.crm.store.create(
    "contactidentities",id,{
      id,
      scope:f.crm.scope,
      contactId:f.contactId,
      type:"email",
      revokedAt:null
    }
  );

  await f.suspend();

  await expect(resolveIdentity(
    f.crm,{
      type:"email",
      value:f.email
    }
  )).rejects.toHaveProperty("status",409);
});

test("routes suspended email followup to human review",async()=>{
  const f=await fixture();

  await f.suspend();

  const engagement=(await f.crm.store.get(
    "engagements",f.engagementId
  )).value;

  expect(routeFollowup(
    await f.contact(),engagement
  )).toBe("staff-review");
});

test("suspended email cannot qualify for appointment association",async()=>{
  const f=await fixture();

  await f.suspend();

  expect(eligibleContact(
    f.crm,
    await f.contact(),
    f.email
  )).toBe(false);
});

test("restores identity eligibility through explicit review",async()=>{
  const f=await fixture();

  await f.suspend();
  await f.restore();

  expect(identitySuspended(
    await f.contact(),"email"
  )).toBe(false);
});

test("restoration does not restore previous authentication credentials",async()=>{
  const f=await fixture();

  const link=await issueReturnLink(
    f.crm.store,{
      contactId:f.contactId,
      engagementId:f.engagementId,
      email:f.email
    },{clock:()=>now.getTime()}
  );

  await f.suspend();
  await f.restore();

  await expect(exchangeReturnLink(
    f.crm.store,
    link.token,{
      clock:()=>now.getTime()
    }
  )).rejects.toHaveProperty("status",401);
});

test("restoration does not authorize communication consent",async()=>{
  const f=await fixture();

  const row=await f.crm.store.get(
    "contacts",f.contactId
  );

  await f.crm.store.replace(
    "contacts",f.contactId,{
      ...row.value,
      consent:{
        recording:true,
        email:false,
        sms:false
      },
      doNotContact:true
    },row.version
  );

  await f.suspend();
  await f.restore();

  const contact=await f.contact();

  expect(contact.consent.email).toBe(false);
  expect(contact.doNotContact).toBe(true);
});

test("requires confirmed suspension",async()=>{
  const f=await fixture();

  await expect(f.suspend({
    confirmed:false
  })).rejects.toHaveProperty("status",400);
});

test("requires current contact version",async()=>{
  const f=await fixture();

  await expect(f.suspend({
    expectedVersion:"stale"
  })).rejects.toHaveProperty("status",409);
});

test("cannot suspend a missing primary contact method",async()=>{
  const f=await fixture();

  await expect(f.suspend({
    type:"phone"
  })).rejects.toHaveProperty("status",409);
});

test("rejects unsupported override fields",async()=>{
  const f=await fixture();

  await expect(f.suspend({
    force:true
  })).rejects.toHaveProperty("status",400);
});

test("atomic conflict preserves original contact",async()=>{
  const f=await fixture();

  const before=await f.contact();

  f.crm.store.commit=async()=>{
    throw new StoreConflict();
  };

  await expect(f.suspend())
    .rejects.toHaveProperty("status",409);

  expect(await f.contact())
    .toEqual(before);
});

test("suspension creates an audit record without raw email",async()=>{
  const f=await fixture();

  await f.suspend();

  const audits=await f.crm.store.list(
    "audits"
  );

  expect(audits).toContainEqual(
    expect.objectContaining({
      type:"primary-contact-identity-suspended",
      entityId:f.contactId,
      actor
    })
  );

  expect(JSON.stringify(audits))
    .not.toContain(f.email);
});

test("malformed suspension state fails closed",()=>{
  expect(identitySuspended({
    identitySuspensions:{
      email:"invalid"
    }
  },"email")).toBe(true);
});

test("legacy contacts without suspension remain compatible",()=>{
  expect(identitySuspended({
    email:"fictional@example.test"
  },"email")).toBe(false);
});

test("suspension establishes an authentication eligibility boundary",async()=>{

  const f=await fixture();

  await f.suspend();

  expect((await f.contact())
    .authenticationNotBefore)
    .toBe(now.toISOString());
});

test("restoration rejects authentication queued before restoration",async()=>{

  const f=await fixture();

  await f.suspend();

  const row=await f.crm.store.get(
    "contacts",f.contactId
  );

  const restoredAt=new Date(
    now.getTime()+5000
  );

  await restorePrimaryIdentity(
    f.crm,f.contactId,{
      type:"email",
      expectedVersion:row.version,
      reason:"Fictional restored identity",
      confirmed:true
    },{actor,now:restoredAt}
  );

  expect((await f.contact())
    .authenticationNotBefore)
    .toBe(restoredAt.toISOString());

  await expect(issueReturnLink(
    f.crm.store,{
      contactId:f.contactId,
      engagementId:f.engagementId,
      email:f.email
    },{
      clock:()=>now.getTime()+10000,
      requestCreatedAt:now.getTime()+2000
    }
  )).rejects.toHaveProperty("status",409);

  const fresh=await issueReturnLink(
    f.crm.store,{
      contactId:f.contactId,
      engagementId:f.engagementId,
      email:f.email
    },{
      clock:()=>now.getTime()+10000,
      requestCreatedAt:now.getTime()+6000
    }
  );

  expect(fresh.token).toBeDefined();
});
