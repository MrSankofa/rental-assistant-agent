"use strict";

const crypto=require("crypto");

const {
  MemoryStore
}=require("./storage");

const {CRM}=require("./workflows");

const {
  manageContactIdentity,
  inspectContactIdentities
}=require("./alternateContactIdentities");

const {
  makeCalendlyCandidateLookup
}=require("./calendlyCandidates");

const {
  makeCalendlyReconciliationLookup,
  reconciliationContactMatches,
  reconciliationIdentityFingerprint
}=require("./calendlyReconciliationIdentity");

const actor=
  "staff:accounts.google.com:123456789";

const scope="rental-staging";

const primary="relay@example.test";
const alternate="personal@example.test";

const hash=value=>crypto
  .createHash("sha256")
  .update(value)
  .digest("hex")
  .slice(0,40);

const contactId=
  "c_"+hash(scope+"|"+primary);

const engagementId=
  "e_"+hash(
    contactId+"|rental|virginia"
  );

async function fixture(){

  const store=new MemoryStore();

  const crm=new CRM(store,scope);

  await store.create(
    "contacts",contactId,{
      id:contactId,
      scope,
      name:"Fictional Zillow Prospect",
      email:primary,
      phone:""
    }
  );

  await store.create(
    "engagements",engagementId,{
      id:engagementId,
      scope,
      contactId,
      domain:"rental",
      targetId:"virginia",
      stage:"TOUR_OFFERED"
    }
  );

  return crm;
}

async function addAlternate(crm){

  const inspection=
    await inspectContactIdentities(
      crm,contactId,{actor}
    );

  return manageContactIdentity(
    crm,contactId,{
      action:"add",
      type:"email",
      value:alternate,
      purpose:"personal",
      expectedVersion:inspection.version,
      confirmed:true,
      reason:"Fictional alternate identity"
    },{actor}
  );
}

function lookup(crm,email,propertyId="virginia"){

  return makeCalendlyReconciliationLookup(
    crm
  )({email,propertyId});
}

test("primary identity remains eligible for reconciliation",async()=>{

  const crm=await fixture();

  const result=await lookup(
    crm,primary
  );

  expect(result.complete).toBe(true);

  expect(result.contacts)
    .toHaveLength(1);

  expect(result.contacts[0].id)
    .toBe(contactId);

  expect(result.engagements[0].id)
    .toBe(engagementId);
});

test("recorded alternate email resolves canonical prospect",async()=>{

  const crm=await fixture();

  await addAlternate(crm);

  const result=await lookup(
    crm,alternate
  );

  expect(result.contacts[0].id)
    .toBe(contactId);

  expect(result.engagements[0].id)
    .toBe(engagementId);

  expect(result.contacts[0].email)
    .toBe(primary);
});

test("alternate reconciliation does not grant authentication access",async()=>{

  const crm=await fixture();

  await addAlternate(crm);

  const result=
    await makeCalendlyCandidateLookup(crm)({
      email:alternate,
      propertyId:"virginia"
    });

  expect(result.contacts)
    .toHaveLength(0);

  expect(result.engagements)
    .toHaveLength(0);
});

test("unknown identity does not create a prospect",async()=>{

  const crm=await fixture();

  const result=await lookup(
    crm,"unknown@example.test"
  );

  expect(result.contacts)
    .toHaveLength(0);

  expect(result.engagements)
    .toHaveLength(0);

  expect(
    await crm.store.list("contacts")
  ).toHaveLength(1);
});

test("alternate identity cannot associate a different property",async()=>{

  const crm=await fixture();

  await addAlternate(crm);

  const result=await lookup(
    crm,alternate,"ziegler"
  );

  expect(result.engagements)
    .toHaveLength(0);
});

test("archived contact is not eligible",async()=>{

  const crm=await fixture();

  await addAlternate(crm);

  const row=await crm.store.get(
    "contacts",contactId
  );

  await crm.store.replace(
    "contacts",contactId,{
      ...row.value,
      archivedAt:new Date().toISOString()
    },row.version
  );

  const result=await lookup(
    crm,alternate
  );

  expect(result.contacts)
    .toHaveLength(0);
});

test("archived engagement is not eligible",async()=>{

  const crm=await fixture();

  await addAlternate(crm);

  const row=await crm.store.get(
    "engagements",engagementId
  );

  await crm.store.replace(
    "engagements",engagementId,{
      ...row.value,
      archivedAt:new Date().toISOString()
    },row.version
  );

  const result=await lookup(
    crm,alternate
  );

  expect(result.engagements)
    .toHaveLength(0);
});

test("suspended email channel blocks reconciliation matching",async()=>{

  const crm=await fixture();

  await addAlternate(crm);

  const row=await crm.store.get(
    "contacts",contactId
  );

  const {
    suspendPrimaryIdentity
  }=require("./contactIdentitySuspension");

  await suspendPrimaryIdentity(
    crm,contactId,{
      type:"email",
      expectedVersion:row.version,
      confirmed:true,
      reason:"Fictional suspended identity"
    },{actor}
  );

  expect(
    (await lookup(crm,alternate)).contacts
  ).toHaveLength(0);
});

test("retired alternate identity cannot resolve a prospect",async()=>{

  const crm=await fixture();

  const added=await addAlternate(crm);

  const current=
    await inspectContactIdentities(
      crm,contactId,{actor}
    );

  await manageContactIdentity(
    crm,contactId,{
      action:"retire",
      identityId:added.identityId,
      expectedVersion:current.version,
      confirmed:true,
      reason:"Fictional retired identity"
    },{actor}
  );

  expect(
    (await lookup(crm,alternate)).contacts
  ).toHaveLength(0);
});

test("conflicting identity ownership fails closed",async()=>{

  const crm=await fixture();

  await addAlternate(crm);

  const otherId="c_"+"f".repeat(40);

  await crm.store.create(
    "contacts",otherId,{
      id:otherId,
      scope,
      name:"Fictional Conflicting Prospect",
      email:alternate
    }
  );

  expect(
    (await lookup(crm,alternate)).contacts
  ).toHaveLength(0);
});

test("contact record validation distinguishes primary and alternate identities",async()=>{

  const crm=await fixture();

  await addAlternate(crm);

  const row=await crm.store.get(
    "contacts",contactId
  );

  expect(
    reconciliationContactMatches(
      crm,row.value,primary
    )
  ).toBe(true);

  expect(
    reconciliationContactMatches(
      crm,row.value,alternate
    )
  ).toBe(true);

  expect(
    reconciliationContactMatches(
      crm,row.value,"unknown@example.test"
    )
  ).toBe(false);
});

test("provider identity fingerprint is stable across normalization",()=>{

  expect(
    reconciliationIdentityFingerprint(
      scope,alternate
    )
  ).toBe(
    reconciliationIdentityFingerprint(
      scope," Personal@Example.Test "
    )
  );
});

test("provider identity fingerprint distinguishes changed invitee email",()=>{

  expect(
    reconciliationIdentityFingerprint(
      scope,primary
    )
  ).not.toBe(
    reconciliationIdentityFingerprint(
      scope,alternate
    )
  );
});

test("provider identity fingerprint does not retain raw email",()=>{

  const fingerprint=
    reconciliationIdentityFingerprint(
      scope,alternate
    );

  expect(fingerprint)
    .toMatch(/^ci_[a-f0-9]{40}$/);

  expect(fingerprint)
    .not.toContain(alternate);
});
