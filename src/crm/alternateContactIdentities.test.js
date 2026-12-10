"use strict";

const crypto=require("crypto");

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
  inspectContactIdentities,
  manageContactIdentity,
  resolveReconciliationIdentity
}=require("./alternateContactIdentities");

const actor="staff:accounts.google.com:123456789";
const now=new Date("2026-12-09T19:20:00Z");

function legacyId(scope,value){
  return "c_"+crypto.createHash("sha256")
    .update(scope+"|"+value)
    .digest("hex").slice(0,40);
}

async function fixture(scope="rental-live"){
  const crm=new CRM(new MemoryStore(),scope);

  const email="relay@example.test";
  const contactId=legacyId(scope,email);

  await crm.store.create("contacts",contactId,{
    id:contactId,
    scope,
    name:"Fictional Identity Prospect",
    email,
    phone:"",
    identityEpoch:"original-identity-epoch",
    preferredChannel:"email",
    consent:{
      recording:true,
      email:true,
      sms:false
    }
  });

  const engagementId="e_"+"a".repeat(40);

  await crm.store.create("engagements",engagementId,{
    id:engagementId,
    contactId,
    scope,
    domain:"rental",
    targetId:"virginia",
    stage:"TOUR_SCHEDULED"
  });

  async function inspect(){
    return inspectContactIdentities(
      crm,contactId,{actor}
    );
  }

  async function change(input){
    const current=await inspect();

    return manageContactIdentity(
      crm,contactId,{
        confirmed:true,
        expectedVersion:current.version,
        reason:"Confirmed fictional contact information",
        ...input
      },{actor,now}
    );
  }

  async function add(
    value="personal@example.test",
    type="email"
  ){
    return change({
      action:"add",
      type,
      value,
      purpose:"personal"
    });
  }

  return {
    crm,
    contactId,
    engagementId,
    inspect,
    change,
    add,
    contact:()=>crm.store.get(
      "contacts",contactId
    )
  };
}

test("legacy primary identity is visible",async()=>{
  const f=await fixture();

  expect((await f.inspect()).identities)
    .toContainEqual(expect.objectContaining({
      type:"email",
      value:"relay@example.test",
      primary:true
    }));
});

test("adds alternate email without changing primary",async()=>{
  const f=await fixture();

  await f.add();

  const result=await f.inspect();

  expect(result.identities)
    .toContainEqual(expect.objectContaining({
      value:"personal@example.test",
      primary:false,
      retiredAt:null
    }));

  expect((await f.contact()).value.email)
    .toBe("relay@example.test");
});

test("alternate identity preserves consent and epoch",async()=>{
  const f=await fixture();

  const before=(await f.contact()).value;

  await f.add();

  const after=(await f.contact()).value;

  expect(after.consent).toEqual(before.consent);
  expect(after.identityEpoch).toBe(before.identityEpoch);
});

test("supports multiple alternate phone identities",async()=>{
  const f=await fixture();

  await f.add("3135550100","phone");
  await f.add("+1 (313) 555-0101","phone");

  const phones=(await f.inspect()).identities
    .filter(identity=>identity.type==="phone");

  expect(phones.map(identity=>identity.value))
    .toEqual(expect.arrayContaining([
      "+13135550100",
      "+13135550101"
    ]));
});

test("alternate email is available for reconciliation",async()=>{
  const f=await fixture();

  await f.add();

  expect(await resolveReconciliationIdentity(
    f.crm,{
      type:"email",
      value:"PERSONAL@example.test"
    }
  )).toMatchObject({
    contactId:f.contactId
  });
});

test("matching-only identity cannot resolve through public registry",async()=>{
  const f=await fixture();

  await f.add();

  await expect(resolveIdentity(f.crm,{
    type:"email",
    value:"personal@example.test"
  })).rejects.toHaveProperty("status",409);
});

test("primary selection preserves the canonical contact",async()=>{
  const f=await fixture();

  await f.add();

  const identity=(await f.inspect()).identities
    .find(row=>row.value==="personal@example.test");

  await f.change({
    action:"make-primary",
    identityId:identity.id
  });

  const contact=(await f.contact()).value;

  expect(contact.id).toBe(f.contactId);
  expect(contact.email).toBe("personal@example.test");

  expect((await f.crm.store.get(
    "engagements",f.engagementId
  )).value).toMatchObject({
    contactId:f.contactId,
    stage:"TOUR_SCHEDULED"
  });
});

test("primary selection resets consent and rotates identity epoch",async()=>{
  const f=await fixture();

  await f.add();

  const identity=(await f.inspect()).identities
    .find(row=>row.value==="personal@example.test");

  await f.change({
    action:"make-primary",
    identityId:identity.id
  });

  const contact=(await f.contact()).value;

  expect(contact.consent.email).toBe(false);
  expect(contact.consent.recording).toBe(true);
  expect(contact.preferredChannel).toBe("none");

  expect(contact.identityEpoch)
    .not.toBe("original-identity-epoch");
});

test("previous primary remains reconciliation-only",async()=>{
  const f=await fixture();

  await f.add();

  const identity=(await f.inspect()).identities
    .find(row=>row.value==="personal@example.test");

  await f.change({
    action:"make-primary",
    identityId:identity.id
  });

  expect(await resolveReconciliationIdentity(
    f.crm,{
      type:"email",
      value:"relay@example.test"
    }
  )).toMatchObject({
    contactId:f.contactId
  });

  await expect(resolveIdentity(f.crm,{
    type:"email",
    value:"relay@example.test"
  })).rejects.toHaveProperty("status",409);

  expect(await resolveIdentity(f.crm,{
    type:"email",
    value:"personal@example.test"
  })).toMatchObject({
    contactId:f.contactId
  });
});

test("retires alternate identity without deleting contact",async()=>{
  const f=await fixture();

  await f.add();

  const identity=(await f.inspect()).identities
    .find(row=>row.value==="personal@example.test");

  await f.change({
    action:"retire",
    identityId:identity.id
  });

  expect((await f.inspect()).identities)
    .toContainEqual(expect.objectContaining({
      id:identity.id,
      retiredAt:now.toISOString()
    }));

  await expect(resolveReconciliationIdentity(
    f.crm,{
      type:"email",
      value:"personal@example.test"
    }
  )).rejects.toHaveProperty("status",409);

  expect(await f.contact()).not.toBeNull();
});

test("cannot retire the primary identity directly",async()=>{
  const f=await fixture();

  const primary=(await f.inspect()).identities[0];

  await expect(f.change({
    action:"retire",
    identityId:primary.id
  })).rejects.toHaveProperty("status",409);
});

test("rejects email owned by another contact",async()=>{
  const f=await fixture();

  const email="personal@example.test";
  const id=legacyId(f.crm.scope,email);

  await f.crm.store.create("contacts",id,{
    id,email,
    name:"Another Fictional Prospect"
  });

  await expect(f.add(email))
    .rejects.toHaveProperty("status",409);
});

test("rejects equivalent legacy phone owned by another contact",async()=>{
  const f=await fixture();

  const phone="3135550100";
  const id=legacyId(f.crm.scope,phone);

  await f.crm.store.create("contacts",id,{
    id,phone,
    name:"Another Fictional Prospect"
  });

  await expect(f.add("+13135550100","phone"))
    .rejects.toHaveProperty("status",409);
});

test("rejects conflicting legacy registry ownership",async()=>{
  const f=await fixture();

  const otherId="c_"+"b".repeat(40);

  const phone="3135550100";

  await f.crm.store.create("contacts",otherId,{
    id:otherId,
    phone
  });

  const id=identityId(f.crm.scope,{
    type:"phone",value:phone
  });

  await f.crm.store.create("contactidentities",id,{
    id,
    scope:f.crm.scope,
    type:"phone",
    contactId:otherId,
    revokedAt:null
  });

  await expect(f.add("+13135550100","phone"))
    .rejects.toHaveProperty("status",409);
});

test("requires fresh contact version",async()=>{
  const f=await fixture();

  await expect(f.change({
    action:"add",
    type:"email",
    value:"personal@example.test",
    purpose:"personal",
    expectedVersion:"stale"
  })).rejects.toHaveProperty("status",409);
});

test("atomic conflict leaves identity records unchanged",async()=>{
  const f=await fixture();

  const before=await f.contact();

  f.crm.store.commit=async()=>{
    throw new StoreConflict();
  };

  await expect(f.add())
    .rejects.toHaveProperty("status",409);

  expect(await f.contact()).toEqual(before);

  expect(await f.crm.store.list("contactidentities"))
    .toHaveLength(0);
});

test("identity addition records audit without raw address",async()=>{
  const f=await fixture();

  await f.add();

  const audits=await f.crm.store.list("audits");

  expect(audits).toContainEqual(
    expect.objectContaining({
      type:"contact-identity-managed",
      entityId:f.contactId,
      actor
    })
  );

  expect(JSON.stringify(audits))
    .not.toContain("personal@example.test");
});

test("requires verified staff authorization",async()=>{
  const f=await fixture();

  await expect(inspectContactIdentities(
    f.crm,f.contactId,{actor:"prospect"}
  )).rejects.toHaveProperty("status",403);
});

test("rejects identity operations on archived contacts",async()=>{
  const f=await fixture();
  const row=await f.contact();

  await f.crm.store.replace(
    "contacts",f.contactId,{
      ...row.value,
      archivedAt:now.toISOString()
    },row.version
  );

  await expect(f.inspect())
    .rejects.toHaveProperty("status",409);
});

test("listing relay cannot be promoted to primary",async()=>{
  const f=await fixture();

  await f.change({
    action:"add",
    type:"email",
    value:"second-relay@example.test",
    purpose:"listing-relay"
  });

  const identity=(await f.inspect()).identities
    .find(row=>row.value==="second-relay@example.test");

  await expect(f.change({
    action:"make-primary",
    identityId:identity.id
  })).rejects.toHaveProperty("status",409);
});

test("legacy contact editor cannot bypass managed identities",async()=>{
  const {editContact}=require("./contactEditing");

  const f=await fixture();

  await f.add();

  const row=await f.contact();

  await expect(editContact(
    f.crm,f.contactId,{
      email:"replacement@example.test",
      expectedVersion:row.version,
      confirmed:true
    },{actor}
  )).rejects.toHaveProperty("status",409);

  expect((await f.contact()).value.email)
    .toBe("relay@example.test");
});

test("legacy name correction remains available",async()=>{
  const {editContact}=require("./contactEditing");

  const f=await fixture();

  await f.add();

  const row=await f.contact();

  await editContact(
    f.crm,f.contactId,{
      name:"Fictional Corrected Name",
      expectedVersion:row.version,
      confirmed:true
    },{actor}
  );

  const after=await f.contact();

  expect(after.value.name)
    .toBe("Fictional Corrected Name");

  expect(after.value.alternateIdentities)
    .toEqual(row.value.alternateIdentities);
});

test("adding alternate email preserves authentication eligibility boundary",async()=>{

  const f=await fixture();

  const row=await f.contact();

  const originalBoundary=
    "2026-12-08T12:00:00.000Z";

  await f.crm.store.replace(
    "contacts",f.contactId,{
      ...row.value,
      authenticationNotBefore:originalBoundary
    },row.version
  );

  await f.add();

  expect((await f.contact()).value
    .authenticationNotBefore)
    .toBe(originalBoundary);
});

test("primary identity promotion advances authentication boundary",async()=>{

  const f=await fixture();

  const result=await f.add();

  await f.change({
    action:"make-primary",
    identityId:result.identityId
  });

  const row=await f.contact();

  expect(row.value.authenticationNotBefore)
    .toBe(now.toISOString());

  expect(row.value.email)
    .toBe("personal@example.test");
});
