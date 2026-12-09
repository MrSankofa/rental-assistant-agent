"use strict";

const {CRM}=require("./workflows");

const {
  MemoryStore
}=require("./storage");

const {
  identityId,
  claimIdentity,
  resolveIdentity
}=require("./contactIdentityRegistry");

const {
  legacyContactId
}=require("./canonicalIdentityRelease");

const actor="staff:accounts.google.com:123456789";

const original={
  type:"email",
  value:"original@example.test"
};

async function fixture(){
  const crm=new CRM(
    new MemoryStore(),
    "rental-staging"
  );

  const contactId=legacyContactId(
    crm.scope,original
  );

  await crm.store.create(
    "contacts",contactId,{
      id:contactId,
      scope:crm.scope,
      name:"Fictional Writer Prospect",
      email:original.value,
      phone:"",
      identityEpoch:"original-epoch"
    }
  );

  return {crm,contactId};
}

test("identity claim participates in contact version coordination",async()=>{
  const {crm,contactId}=await fixture();

  const commit=crm.store.commit.bind(
    crm.store
  );

  let operations;

  crm.store.commit=async writes=>{
    operations=writes;

    return commit(writes);
  };

  await claimIdentity(
    crm,original,contactId,{actor}
  );

  expect(operations).toContainEqual(
    expect.objectContaining({
      operation:"replace",
      collection:"contacts",
      id:contactId,
      expectedVersion:expect.any(String)
    })
  );
});

test("stale claim cannot recreate corrected identity ownership",async()=>{
  const {crm,contactId}=await fixture();

  const commit=crm.store.commit.bind(
    crm.store
  );

  let injected=false;

  crm.store.commit=async writes=>{
    if(!injected){
      injected=true;

      const row=await crm.store.get(
        "contacts",contactId
      );

      await crm.store.replace(
        "contacts",contactId,{
          ...row.value,
          email:"corrected@example.test",
          identityEpoch:"corrected-epoch"
        },row.version
      );
    }

    return commit(writes);
  };

  await expect(claimIdentity(
    crm,original,contactId,{actor}
  )).rejects.toHaveProperty("status",409);

  expect(await crm.store.get(
    "contactidentities",
    identityId(crm.scope,original)
  )).toBeNull();

  expect((await crm.store.get(
    "contacts",contactId
  )).value.email)
    .toBe("corrected@example.test");
});

test("cannot claim an identity on a concurrently archived contact",async()=>{
  const {crm,contactId}=await fixture();

  const commit=crm.store.commit.bind(
    crm.store
  );

  let injected=false;

  crm.store.commit=async writes=>{
    if(!injected){
      injected=true;

      const row=await crm.store.get(
        "contacts",contactId
      );

      await crm.store.replace(
        "contacts",contactId,{
          ...row.value,
          archivedAt:
            "2026-12-09T20:30:00.000Z"
        },row.version
      );
    }

    return commit(writes);
  };

  await expect(claimIdentity(
    crm,original,contactId,{actor}
  )).rejects.toHaveProperty("status",409);

  expect(await crm.store.get(
    "contactidentities",
    identityId(crm.scope,original)
  )).toBeNull();
});

test("registry cannot resolve a mismatched primary identity",async()=>{
  const {crm,contactId}=await fixture();

  await claimIdentity(
    crm,original,contactId,{actor}
  );

  const row=await crm.store.get(
    "contacts",contactId
  );

  await crm.store.replace(
    "contacts",contactId,{
      ...row.value,
      email:"corrected@example.test"
    },row.version
  );

  await expect(resolveIdentity(
    crm,original
  )).rejects.toHaveProperty("status",409);
});

test("matching-only identity remains unavailable to general resolution",async()=>{
  const {crm,contactId}=await fixture();

  const alternate={
    type:"email",
    value:"alternate@example.test"
  };

  const id=identityId(
    crm.scope,alternate
  );

  await crm.store.create(
    "contactidentities",id,{
      id,
      contactId,
      scope:crm.scope,
      type:"email",
      matchingOnly:true,
      revokedAt:null
    }
  );

  await expect(resolveIdentity(
    crm,alternate
  )).rejects.toHaveProperty("status",409);
});

test("registry rejects identity on an archived contact",async()=>{
  const {crm,contactId}=await fixture();

  await claimIdentity(
    crm,original,contactId,{actor}
  );

  const row=await crm.store.get(
    "contacts",contactId
  );

  await crm.store.replace(
    "contacts",contactId,{
      ...row.value,
      archivedAt:
        "2026-12-09T20:30:00.000Z"
    },row.version
  );

  await expect(resolveIdentity(
    crm,original
  )).rejects.toHaveProperty("status",409);
});
