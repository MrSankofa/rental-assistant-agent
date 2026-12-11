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
  legacyContactId
}=require("./canonicalIdentityRelease");

const {
  phoneIdentityRepresentations
}=require("./phoneIdentityRepresentations");

const {
  suspendPrimaryIdentity,
  restorePrimaryIdentity
}=require("./contactIdentitySuspension");

const scope="rental-staging";
const actor="staff:accounts.google.com:123456789";

const canonical="+12025550100";

const representations=[
  canonical,
  "12025550100",
  "2025550100",
  "(202) 555-0100"
];

function makeCRM(){

  return new CRM(
    new MemoryStore({
      dependencyCoordination:true,
      authenticationGenerationCoordination:true,
      scope
    }),
    scope
  );
}

async function addContact(
  crm,
  phone,
  {registry=true,suspended=false}={}
){

  const contactId=legacyContactId(
    scope,{
      type:"phone",
      value:phone
    }
  );

  await crm.store.create(
    "contacts",contactId,{
      id:contactId,
      scope,
      name:"Fictional Phone Prospect",
      email:"",
      phone,
      identityEpoch:"original-epoch",
      consent:{
        recording:true,
        email:false,
        sms:false
      }
    }
  );

  if(registry){

    const id=identityId(scope,{
      type:"phone",
      value:phone
    });

    await crm.store.create(
      "contactidentities",id,{
        id,
        scope,
        contactId,
        type:"phone",
        matchingOnly:false,
        revokedAt:null
      }
    );
  }

  if(suspended){

    const row=await crm.store.get(
      "contacts",contactId
    );

    await suspendPrimaryIdentity(
      crm,contactId,{
        type:"phone",
        expectedVersion:row.version,
        reason:"Fictional incorrect phone",
        confirmed:true
      },{actor}
    );
  }

  return contactId;
}

const resolve=(crm,value)=>
  resolveIdentity(crm,{
    type:"phone",
    value
  });

describe("Phone representation compatibility",()=>{

  test.each(representations)(
    "enumerates equivalent representations for %s",
    value=>{

      expect(
        phoneIdentityRepresentations(value)
      ).toEqual(
        expect.arrayContaining([
          canonical,
          "12025550100",
          "2025550100"
        ])
      );

      expect(
        phoneIdentityRepresentations(value)
      ).toHaveLength(3);
    }
  );

  test("preserves explicit international representation",()=>{

    expect(
      phoneIdentityRepresentations(
        "+442079460000"
      )
    ).toEqual(["+442079460000"]);
  });

  test("does not change existing identity identifiers",()=>{

    expect(identityId(scope,{
      type:"phone",
      value:canonical
    })).not.toBe(identityId(scope,{
      type:"phone",
      value:"2025550100"
    }));
  });

});

describe.each([
  ["registry",true],
  ["legacy",false]
])("%s phone ownership",(mode,registry)=>{

  test.each(representations)(
    "resolves active canonical owner from %s",
    async value=>{

      const crm=makeCRM();

      const contactId=await addContact(
        crm,canonical,{registry}
      );

      const result=await resolve(crm,value);

      expect(result.contactId).toBe(contactId);
    }
  );

  test.each(representations)(
    "rejects suspended canonical owner from %s",
    async value=>{

      const crm=makeCRM();

      await addContact(
        crm,canonical,{
          registry,
          suspended:true
        }
      );

      await expect(resolve(crm,value))
        .rejects.toHaveProperty("status",409);
    }
  );

  test.each([
    "2025550100",
    "12025550100"
  ])("resolves legacy owner stored as %s",async stored=>{

    const crm=makeCRM();

    const contactId=await addContact(
      crm,stored,{registry}
    );

    expect(
      (await resolve(crm,canonical)).contactId
    ).toBe(contactId);
  });

  test.each([
    "2025550100",
    "12025550100"
  ])("protects suspended legacy owner stored as %s",async stored=>{

    const crm=makeCRM();

    await addContact(
      crm,stored,{
        registry,
        suspended:true
      }
    );

    await expect(
      resolve(crm,canonical)
    ).rejects.toHaveProperty("status",409);
  });

});

describe("Conflicting equivalent phone owners",()=>{

  test("different registry owners fail closed",async()=>{

    const crm=makeCRM();

    await addContact(crm,canonical);

    await addContact(
      crm,"2025550100"
    );

    await expect(
      resolve(crm,canonical)
    ).rejects.toHaveProperty("status",409);
  });

  test("different legacy owners fail closed",async()=>{

    const crm=makeCRM();

    await addContact(
      crm,canonical,{
        registry:false
      }
    );

    await addContact(
      crm,"2025550100",{
        registry:false
      }
    );

    await expect(
      resolve(crm,canonical)
    ).rejects.toHaveProperty("status",409);
  });

  test("mixed registry and legacy owners fail closed",async()=>{

    const crm=makeCRM();

    await addContact(
      crm,canonical
    );

    await addContact(
      crm,"2025550100",{
        registry:false
      }
    );

    await expect(
      resolve(crm,canonical)
    ).rejects.toHaveProperty("status",409);
  });

  test("suspended conflicting representation blocks lookup",async()=>{

    const crm=makeCRM();

    await addContact(
      crm,canonical
    );

    await addContact(
      crm,"2025550100",{
        suspended:true
      }
    );

    await expect(
      resolve(crm,canonical)
    ).rejects.toHaveProperty("status",409);
  });

  test("unclaimed representations remain unclaimed",async()=>{

    const crm=makeCRM();

    expect(
      await resolve(crm,canonical)
    ).toBeNull();
  });

  test("multiple registry keys for same owner remain compatible",async()=>{

    const crm=makeCRM();

    const contactId=await addContact(
      crm,canonical
    );

    for(const value of [
      "2025550100",
      "12025550100"
    ]){

      const id=identityId(scope,{
        type:"phone",
        value
      });

      await crm.store.create(
        "contactidentities",id,{
          id,
          scope,
          type:"phone",
          contactId,
          matchingOnly:false,
          revokedAt:null
        }
      );
    }

    for(const value of representations){

      expect(
        (await resolve(crm,value)).contactId
      ).toBe(contactId);
    }
  });

  test("restoration preserves equivalent phone lookup",async()=>{

    const crm=makeCRM();

    const contactId=await addContact(
      crm,canonical,{
        suspended:true
      }
    );

    const row=await crm.store.get(
      "contacts",contactId
    );

    await restorePrimaryIdentity(
      crm,contactId,{
        type:"phone",
        expectedVersion:row.version,
        reason:"Fictional phone confirmed",
        confirmed:true
      },{actor}
    );

    for(const value of representations){

      expect(
        (await resolve(crm,value)).contactId
      ).toBe(contactId);
    }
  });

});
