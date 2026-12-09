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

const {
  correctUnusedAlternateIdentity
}=require("./alternateIdentityCorrection");

const actor="staff:accounts.google.com:123456789";

const now=new Date(
  "2026-12-09T20:30:00Z"
);

function contactIdFor(scope,value){
  return "c_"+crypto.createHash("sha256")
    .update(scope+"|"+value)
    .digest("hex").slice(0,40);
}

async function fixture(scope="rental-staging"){
  const crm=new CRM(new MemoryStore(),scope);

  const email="primary@example.test";

  const contactId=contactIdFor(
    scope,email
  );

  const engagementId="e_"+"a".repeat(40);

  await crm.store.create(
    "contacts",contactId,{
      id:contactId,
      scope,
      name:"Fictional Correction Prospect",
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
      scope,
      domain:"rental",
      targetId:"virginia",
      stage:"CONTACT_CAPTURED"
    }
  );

  async function inspect(){
    return inspectContactIdentities(
      crm,contactId,{actor}
    );
  }

  async function add({
    type="email",
    value="typo@example.test",
    purpose="personal"
  }={}){
    const inspection=await inspect();

    return manageContactIdentity(
      crm,contactId,{
        action:"add",
        type,
        value,
        purpose,
        confirmed:true,
        reason:"Fictional alternate identity",
        expectedVersion:inspection.version
      },{actor,now}
    );
  }

  async function change(input){
    const inspection=await inspect();

    return correctUnusedAlternateIdentity(
      crm,contactId,{
        confirmed:true,
        reason:"Incorrectly entered contact method",
        expectedVersion:inspection.version,
        ...input
      },{actor,now}
    );
  }

  return {
    crm,
    contactId,
    engagementId,
    inspect,
    add,
    change
  };
}

test("corrects an unused alternate email atomically",async()=>{
  const f=await fixture();

  const added=await f.add();

  await f.change({
    action:"correct",
    identityId:added.identityId,
    value:"correct@example.test"
  });

  const inspection=await f.inspect();

  expect(inspection.identities)
    .toContainEqual(expect.objectContaining({
      value:"correct@example.test",
      primary:false
    }));

  expect(inspection.identities.some(
    record=>record.value==="typo@example.test"
  )).toBe(false);

  expect(await resolveReconciliationIdentity(
    f.crm,{
      type:"email",
      value:"typo@example.test"
    }
  )).toBeNull();

  expect(await resolveReconciliationIdentity(
    f.crm,{
      type:"email",
      value:"correct@example.test"
    }
  )).toMatchObject({
    contactId:f.contactId
  });
});

test("deletes an unused erroneous email",async()=>{
  const f=await fixture();

  const added=await f.add();

  await f.change({
    action:"delete-incorrect",
    identityId:added.identityId
  });

  expect((await f.inspect()).identities)
    .toHaveLength(1);

  expect(await f.crm.store.get(
    "contactidentities",added.identityId
  )).toBeNull();

  expect(await f.crm.store.get(
    "contacts",f.contactId
  )).not.toBeNull();

  expect(await f.crm.store.get(
    "engagements",f.engagementId
  )).not.toBeNull();
});

test("releases ownership for another legitimate contact",async()=>{
  const f=await fixture();

  const added=await f.add();

  await f.change({
    action:"delete-incorrect",
    identityId:added.identityId
  });

  const email="typo@example.test";

  const otherId=contactIdFor(
    f.crm.scope,email
  );

  await f.crm.store.create(
    "contacts",otherId,{
      id:otherId,
      scope:f.crm.scope,
      name:"Fictional Legitimate Owner",
      email
    }
  );

  expect(await resolveIdentity(
    f.crm,{type:"email",value:email}
  )).toMatchObject({
    contactId:otherId
  });
});

test("corrected identity remains matching-only",async()=>{
  const f=await fixture();

  const added=await f.add();

  await f.change({
    action:"correct",
    identityId:added.identityId,
    value:"correct@example.test"
  });

  await expect(resolveIdentity(
    f.crm,{
      type:"email",
      value:"correct@example.test"
    }
  )).rejects.toHaveProperty("status",409);
});

test("preserves primary contact consent and identity epoch",async()=>{
  const f=await fixture();

  const added=await f.add();

  const before=await f.crm.store.get(
    "contacts",f.contactId
  );

  await f.change({
    action:"delete-incorrect",
    identityId:added.identityId
  });

  const after=await f.crm.store.get(
    "contacts",f.contactId
  );

  expect(after.value.email)
    .toBe(before.value.email);

  expect(after.value.consent)
    .toEqual(before.value.consent);

  expect(after.value.identityEpoch)
    .toBe(before.value.identityEpoch);
});

test("preserves the complete rental engagement",async()=>{
  const f=await fixture();

  const added=await f.add();

  const before=await f.crm.store.get(
    "engagements",f.engagementId
  );

  await f.change({
    action:"delete-incorrect",
    identityId:added.identityId
  });

  expect(await f.crm.store.get(
    "engagements",f.engagementId
  )).toEqual(before);
});

test("rejects correction to an existing contact identity",async()=>{
  const f=await fixture();

  const added=await f.add();

  await expect(f.change({
    action:"correct",
    identityId:added.identityId,
    value:"primary@example.test"
  })).rejects.toHaveProperty("status",409);
});

test("rejects correction to another contact's address",async()=>{
  const f=await fixture();

  const added=await f.add();

  const email="owned@example.test";

  const otherId=contactIdFor(
    f.crm.scope,email
  );

  await f.crm.store.create(
    "contacts",otherId,{
      id:otherId,
      scope:f.crm.scope,
      email
    }
  );

  await expect(f.change({
    action:"correct",
    identityId:added.identityId,
    value:email
  })).rejects.toHaveProperty("status",409);

  expect(await f.crm.store.get(
    "contactidentities",added.identityId
  )).not.toBeNull();
});

test("rejects stale contact version",async()=>{
  const f=await fixture();

  const added=await f.add();

  await expect(f.change({
    action:"delete-incorrect",
    identityId:added.identityId,
    expectedVersion:"stale-version"
  })).rejects.toHaveProperty("status",409);
});

test("rejects primary identity deletion",async()=>{
  const f=await fixture();

  const primary=(await f.inspect())
    .identities.find(row=>row.primary);

  await expect(f.change({
    action:"delete-incorrect",
    identityId:primary.id
  })).rejects.toHaveProperty("status",409);
});

test("primary correction requires dedicated coordination",async()=>{
  const f=await fixture();

  const primary=(await f.inspect())
    .identities.find(row=>row.primary);

  await expect(f.change({
    action:"correct",
    identityId:primary.id,
    value:"replacement@example.test"
  })).rejects.toHaveProperty("status",409);
});

test("protects historical identities",async()=>{
  const f=await fixture();

  const added=await f.add({
    purpose:"historical"
  });

  await expect(f.change({
    action:"delete-incorrect",
    identityId:added.identityId
  })).rejects.toHaveProperty("status",409);
});

test("protects listing-platform identities",async()=>{
  const f=await fixture();

  const added=await f.add({
    purpose:"listing-relay"
  });

  await expect(f.change({
    action:"delete-incorrect",
    identityId:added.identityId
  })).rejects.toHaveProperty("status",409);
});

test("rejects a missing identity registry record",async()=>{
  const f=await fixture();

  const added=await f.add();

  const row=await f.crm.store.get(
    "contactidentities",added.identityId
  );

  await f.crm.store.commit([{
    operation:"delete",
    collection:"contactidentities",
    id:added.identityId,
    expectedVersion:row.version
  }]);

  await expect(f.change({
    action:"delete-incorrect",
    identityId:added.identityId
  })).rejects.toHaveProperty("status",409);
});

test("rejects registry ownership inconsistency",async()=>{
  const f=await fixture();

  const added=await f.add();

  const row=await f.crm.store.get(
    "contactidentities",added.identityId
  );

  await f.crm.store.replace(
    "contactidentities",
    added.identityId,{
      ...row.value,
      contactId:"c_"+"b".repeat(40)
    },row.version
  );

  await expect(f.change({
    action:"delete-incorrect",
    identityId:added.identityId
  })).rejects.toHaveProperty("status",409);
});

test("rejects identity that is not matching-only",async()=>{
  const f=await fixture();

  const added=await f.add();

  const row=await f.crm.store.get(
    "contactidentities",added.identityId
  );

  await f.crm.store.replace(
    "contactidentities",
    added.identityId,{
      ...row.value,
      matchingOnly:false
    },row.version
  );

  await expect(f.change({
    action:"delete-incorrect",
    identityId:added.identityId
  })).rejects.toHaveProperty("status",409);
});

test("releases equivalent phone registry representations",async()=>{
  const f=await fixture();

  const added=await f.add({
    type:"phone",
    value:"3135550100"
  });

  await f.change({
    action:"delete-incorrect",
    identityId:added.identityId
  });

  for(const value of [
    "+13135550100",
    "13135550100",
    "3135550100"
  ]){
    expect(await f.crm.store.get(
      "contactidentities",
      identityId(f.crm.scope,{
        type:"phone",value
      })
    )).toBeNull();
  }
});

test("rejects active appointment dependencies",async()=>{
  const f=await fixture();

  const added=await f.add();

  await f.crm.store.create(
    "bookings","fictional-booking",{
      id:"fictional-booking",
      engagementId:f.engagementId,
      status:"scheduled",
      provider:"calendly"
    }
  );

  await expect(f.change({
    action:"delete-incorrect",
    identityId:added.identityId
  })).rejects.toHaveProperty("status",409);
});

test("rejects unresolved delivery dependencies",async()=>{
  const f=await fixture();

  const added=await f.add();

  await f.crm.store.create(
    "tasks","fictional-delivery",{
      id:"fictional-delivery",
      engagementId:f.engagementId,
      status:"delivery-reserved",
      delivery:{status:"reserved"}
    }
  );

  await expect(f.change({
    action:"correct",
    identityId:added.identityId,
    value:"correct@example.test"
  })).rejects.toHaveProperty("status",409);
});

test("rejects incomplete dependency collection scans",async()=>{
  const f=await fixture();

  const added=await f.add();

  const original=f.crm.store.list.bind(
    f.crm.store
  );

  f.crm.store.list=async(collection,limit)=>{
    if(collection==="bookings"){
      throw Error("Storage unavailable");
    }

    return original(collection,limit);
  };

  await expect(f.change({
    action:"delete-incorrect",
    identityId:added.identityId
  })).rejects.toHaveProperty("status",409);
});

test("atomic conflict preserves original identity",async()=>{
  const f=await fixture();

  const added=await f.add();

  const before=await f.crm.store.get(
    "contacts",f.contactId
  );

  f.crm.store.commit=async()=>{
    throw new StoreConflict();
  };

  await expect(f.change({
    action:"correct",
    identityId:added.identityId,
    value:"correct@example.test"
  })).rejects.toHaveProperty("status",409);

  expect(await f.crm.store.get(
    "contacts",f.contactId
  )).toEqual(before);

  expect(await f.crm.store.get(
    "contactidentities",added.identityId
  )).not.toBeNull();
});

test("audit does not store erroneous raw identity",async()=>{
  const f=await fixture();

  const added=await f.add();

  await f.change({
    action:"delete-incorrect",
    identityId:added.identityId
  });

  const audits=await f.crm.store.list(
    "audits"
  );

  expect(audits).toContainEqual(
    expect.objectContaining({
      type:"incorrect-contact-identity-removed",
      entityId:f.contactId,
      actor
    })
  );

  expect(JSON.stringify(audits))
    .not.toContain("typo@example.test");
});

test("production execution remains disabled",async()=>{
  const f=await fixture("rental-live");

  const added=await f.add();

  await expect(f.change({
    action:"delete-incorrect",
    identityId:added.identityId
  })).rejects.toHaveProperty("status",409);
});

test("non-memory storage execution remains disabled",async()=>{
  const f=await fixture();

  const added=await f.add();

  const original=f.crm.store;

  f.crm.store={
    get:original.get.bind(original),
    list:original.list.bind(original),
    commit:original.commit.bind(original)
  };

  await expect(f.change({
    action:"delete-incorrect",
    identityId:added.identityId
  })).rejects.toHaveProperty("status",409);
});
