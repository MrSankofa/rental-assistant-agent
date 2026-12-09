"use strict";

const crypto=require("crypto");

const {
  CRM
}=require("./workflows");

const {
  MemoryStore
}=require("./storage");

const {
  identityId
}=require("./contactIdentityRegistry");

const {
  legacyContactId,
  releasedIdentityContactId,
  buildLegacyReleaseMarker,
  inspectLegacyIdentityRelease
}=require("./canonicalIdentityRelease");

const scope="rental-staging";

const actor="staff:accounts.google.com:123456789";

const at="2026-12-09T20:30:00.000Z";

const original={
  type:"email",
  value:"incorrect@example.test"
};

const replacement={
  type:"email",
  value:"correct@example.test"
};

async function fixture(){
  const crm=new CRM(new MemoryStore(),scope);

  const id=legacyContactId(
    scope,original
  );

  const marker=buildLegacyReleaseMarker({
    scope,
    contactId:id,
    identity:original,
    actor,
    at
  });

  const contact={
    id,
    scope,
    name:"Fictional Corrected Prospect",
    email:replacement.value,
    phone:"",
    releasedLegacyIdentities:[marker]
  };

  await crm.store.create(
    "contacts",id,contact
  );

  return {
    crm,
    id,
    marker,
    contact
  };
}

test("preserves existing deterministic ID calculation",()=>{
  const expected="c_"+crypto
    .createHash("sha256")
    .update(scope+"|"+original.value)
    .digest("hex").slice(0,40);

  expect(legacyContactId(scope,original))
    .toBe(expected);
});

test("released identity receives a distinct allocation key",()=>{
  expect(releasedIdentityContactId(
    scope,original
  )).not.toBe(legacyContactId(
    scope,original
  ));
});

test("allocation key is deterministic",()=>{
  expect(releasedIdentityContactId(
    scope,original
  )).toBe(releasedIdentityContactId(
    scope,original
  ));
});

test("allocation key is scope-specific",()=>{
  expect(releasedIdentityContactId(
    "rental-live",original
  )).not.toBe(releasedIdentityContactId(
    "rental-staging",original
  ));
});

test("release marker does not store raw incorrect address",()=>{
  const marker=buildLegacyReleaseMarker({
    scope,
    contactId:legacyContactId(
      scope,original
    ),
    identity:original,
    actor,
    at
  });

  expect(marker.identityId)
    .toBe(identityId(scope,original));

  expect(JSON.stringify(marker))
    .not.toContain(original.value);
});

test("rejects invalid staff identity",()=>{
  expect(()=>buildLegacyReleaseMarker({
    scope,
    contactId:legacyContactId(
      scope,original
    ),
    identity:original,
    actor:"prospect",
    at
  })).toThrow();
});

test("rejects release marker for unrelated canonical ID",()=>{
  expect(()=>buildLegacyReleaseMarker({
    scope,
    contactId:"c_"+"a".repeat(40),
    identity:original,
    actor,
    at
  })).toThrow();
});

test("recognizes explicit legacy identity release",async()=>{
  const f=await fixture();

  expect(await inspectLegacyIdentityRelease(
    f.crm,original
  )).toEqual({
    released:true,
    previousContactId:f.id,
    allocationId:releasedIdentityContactId(
      scope,original
    )
  });
});

test("missing legacy contact is not a released identity",async()=>{
  const crm=new CRM(new MemoryStore(),scope);

  expect(await inspectLegacyIdentityRelease(
    crm,original
  )).toEqual({
    released:false
  });
});

test("ordinary primary identity is not released",async()=>{
  const f=await fixture();

  const row=await f.crm.store.get(
    "contacts",f.id
  );

  await f.crm.store.replace(
    "contacts",f.id,{
      ...row.value,
      email:original.value,
      releasedLegacyIdentities:[]
    },row.version
  );

  expect(await inspectLegacyIdentityRelease(
    f.crm,original
  )).toEqual({
    released:false
  });
});

test("legacy mismatch without release marker fails closed",async()=>{
  const f=await fixture();

  const row=await f.crm.store.get(
    "contacts",f.id
  );

  await f.crm.store.replace(
    "contacts",f.id,{
      ...row.value,
      releasedLegacyIdentities:[]
    },row.version
  );

  await expect(inspectLegacyIdentityRelease(
    f.crm,original
  )).rejects.toHaveProperty("status",409);
});

test("release marker cannot override current primary identity",async()=>{
  const f=await fixture();

  const row=await f.crm.store.get(
    "contacts",f.id
  );

  await f.crm.store.replace(
    "contacts",f.id,{
      ...row.value,
      email:original.value
    },row.version
  );

  await expect(inspectLegacyIdentityRelease(
    f.crm,original
  )).rejects.toHaveProperty("status",409);
});

test("release marker cannot override an existing registry claim",async()=>{
  const f=await fixture();

  const id=identityId(scope,original);

  await f.crm.store.create(
    "contactidentities",id,{
      id,
      scope,
      contactId:f.id,
      type:"email",
      revokedAt:null
    }
  );

  await expect(inspectLegacyIdentityRelease(
    f.crm,original
  )).rejects.toHaveProperty("status",409);
});

test("malformed release marker fails closed",async()=>{
  const f=await fixture();

  const row=await f.crm.store.get(
    "contacts",f.id
  );

  await f.crm.store.replace(
    "contacts",f.id,{
      ...row.value,
      releasedLegacyIdentities:[{
        ...f.marker,
        releasedBy:"unknown"
      }]
    },row.version
  );

  await expect(inspectLegacyIdentityRelease(
    f.crm,original
  )).rejects.toHaveProperty("status",409);
});

test("release marker cannot override alternate identity ownership",async()=>{
  const f=await fixture();

  const row=await f.crm.store.get(
    "contacts",f.id
  );

  await f.crm.store.replace(
    "contacts",f.id,{
      ...row.value,
      alternateIdentities:[{
        id:identityId(scope,original),
        ...original,
        primary:false,
        purpose:"historical",
        retiredAt:null
      }]
    },row.version
  );

  await expect(inspectLegacyIdentityRelease(
    f.crm,original
  )).rejects.toHaveProperty("status",409);
});

test("inspection does not mutate the original contact",async()=>{
  const f=await fixture();

  const before=await f.crm.store.get(
    "contacts",f.id
  );

  await inspectLegacyIdentityRelease(
    f.crm,original
  );

  expect(await f.crm.store.get(
    "contacts",f.id
  )).toEqual(before);
});
