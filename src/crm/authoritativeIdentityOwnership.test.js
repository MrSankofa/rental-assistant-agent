"use strict";

const {CRM}=require("./workflows");

const {
  MemoryStore
}=require("./storage");

const {
  identityId,
  resolveIdentity
}=require("./contactIdentityRegistry");

const {
  legacyContactId,
  releasedIdentityContactId,
  buildLegacyReleaseMarker,
  inspectLegacyIdentityRelease
}=require("./canonicalIdentityRelease");

const scope="rental-staging";
const actor="staff:accounts.google.com:123456789";
const at="2026-12-11T20:00:00.000Z";

function fixture(){
  return new CRM(new MemoryStore(),scope);
}

async function addContact(crm,id,fields={}){
  await crm.store.create("contacts",id,{
    id,
    scope,
    name:"Fictional Prospect",
    email:"",
    phone:"",
    ...fields
  });
}

async function claim(crm,identity,contactId){
  const id=identityId(scope,identity);

  await crm.store.create("contactidentities",id,{
    id,
    scope,
    contactId,
    type:identity.type,
    source:"",
    matchingOnly:false,
    revokedAt:null
  });
}

async function releaseFixture(crm,identity){
  const oldId=legacyContactId(scope,identity);

  const marker=buildLegacyReleaseMarker({
    scope,
    contactId:oldId,
    identity,
    actor,
    at
  });

  await addContact(crm,oldId,{
    email:"replacement@example.test",
    releasedLegacyIdentities:[marker]
  });

  return {oldId,marker};
}

describe("Authoritative exact-key ownership",()=>{

  test.each([
    {type:"email",value:"owner@example.test"},
    {type:"phone",value:"+12025550100"}
  ])("rejects registry and legacy disagreement for $type",
    async identity=>{

      const crm=fixture();

      const oldId=legacyContactId(scope,identity);
      const otherId="c_"+"a".repeat(40);

      await addContact(crm,oldId,{
        [identity.type]:identity.value
      });

      await addContact(crm,otherId,{
        [identity.type]:identity.value
      });

      await claim(crm,identity,otherId);

      await expect(resolveIdentity(crm,identity))
        .rejects.toHaveProperty("status",409);
    }
  );

  test.each([
    {type:"email",value:"owner@example.test"},
    {type:"phone",value:"+12025550100"}
  ])("accepts agreeing registry and legacy owner for $type",
    async identity=>{

      const crm=fixture();
      const id=legacyContactId(scope,identity);

      await addContact(crm,id,{
        [identity.type]:identity.value
      });

      await claim(crm,identity,id);

      expect(await resolveIdentity(crm,identity))
        .toEqual({
          contactId:id,
          origin:"registry"
        });
    }
  );

  test("rejects a competing archived deterministic owner",
    async()=>{

      const crm=fixture();

      const identity={
        type:"email",
        value:"archived@example.test"
      };

      const legacy=legacyContactId(scope,identity);
      const other="c_"+"b".repeat(40);

      await addContact(crm,legacy,{
        email:identity.value,
        archivedAt:at
      });

      await addContact(crm,other,{
        email:identity.value
      });

      await claim(crm,identity,other);

      await expect(resolveIdentity(crm,identity))
        .rejects.toHaveProperty("status",409);
    }
  );

  test("rejects malformed competing deterministic owner",
    async()=>{

      const crm=fixture();

      const identity={
        type:"email",
        value:"malformed@example.test"
      };

      const legacy=legacyContactId(scope,identity);
      const other="c_"+"c".repeat(40);

      await addContact(crm,legacy,{
        id:"c_"+"d".repeat(40),
        email:identity.value
      });

      await addContact(crm,other,{
        email:identity.value
      });

      await claim(crm,identity,other);

      await expect(resolveIdentity(crm,identity))
        .rejects.toHaveProperty("status",409);
    }
  );

});

describe("Historical release and current ownership",()=>{

  const identity={
    type:"email",
    value:"released@example.test"
  };

  test("valid release permits a different current owner",
    async()=>{

      const crm=fixture();

      const {oldId}=await releaseFixture(
        crm,identity
      );

      const newId=releasedIdentityContactId(
        scope,identity
      );

      await addContact(crm,newId,{
        email:identity.value
      });

      await claim(crm,identity,newId);

      const before=await crm.store.get(
        "contacts",oldId
      );

      expect(await resolveIdentity(crm,identity))
        .toEqual({
          contactId:newId,
          origin:"registry"
        });

      expect(await crm.store.get("contacts",oldId))
        .toEqual(before);

      // Allocation authorization remains stricter.
      await expect(
        inspectLegacyIdentityRelease(crm,identity)
      ).rejects.toHaveProperty("status",409);
    }
  );

  test("malformed release cannot be hidden by registry",
    async()=>{

      const crm=fixture();

      const {oldId,marker}=await releaseFixture(
        crm,identity
      );

      const row=await crm.store.get(
        "contacts",oldId
      );

      await crm.store.replace(
        "contacts",oldId,{
          ...row.value,
          releasedLegacyIdentities:[{
            ...marker,
            releasedBy:"unknown"
          }]
        },row.version
      );

      const newId=releasedIdentityContactId(
        scope,identity
      );

      await addContact(crm,newId,{
        email:identity.value
      });

      await claim(crm,identity,newId);

      await expect(resolveIdentity(crm,identity))
        .rejects.toHaveProperty("status",409);
    }
  );

  test("release cannot hide retained alternate ownership",
    async()=>{

      const crm=fixture();

      const {oldId}=await releaseFixture(
        crm,identity
      );

      const row=await crm.store.get(
        "contacts",oldId
      );

      await crm.store.replace(
        "contacts",oldId,{
          ...row.value,
          alternateIdentities:[{
            id:identityId(scope,identity),
            ...identity,
            primary:false,
            purpose:"historical",
            retiredAt:null
          }]
        },row.version
      );

      const newId=releasedIdentityContactId(
        scope,identity
      );

      await addContact(crm,newId,{
        email:identity.value
      });

      await claim(crm,identity,newId);

      await expect(resolveIdentity(crm,identity))
        .rejects.toHaveProperty("status",409);
    }
  );

  test("unclaimed released identity remains unclaimed",
    async()=>{

      const crm=fixture();

      await releaseFixture(crm,identity);

      expect(await resolveIdentity(crm,identity))
        .toBeNull();
    }
  );

});
