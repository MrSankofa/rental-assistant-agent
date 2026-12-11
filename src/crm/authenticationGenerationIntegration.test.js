"use strict";

const {
  MemoryStore,
  StoreConflict
}=require("./storage");

const {CRM}=require("./workflows");

const {
  COLLECTION,
  readAuthenticationGeneration
}=require("./authenticationGeneration");

const {
  createManualProspect
}=require("./manualProspects");

const {
  inspectContactIdentities,
  manageContactIdentity
}=require("./alternateContactIdentities");

const {
  correctPrimaryIdentity
}=require("./primaryIdentityCorrection");

const {
  suspendPrimaryIdentity,
  restorePrimaryIdentity
}=require("./contactIdentitySuspension");

const scope="rental-staging";

const actor=
  "staff:accounts.google.com:123456789";

const email="original@example.test";

const replacement="replacement@example.test";

const contactId=
  "c_"+"a".repeat(40);

function workspace(enabled=true){

  const store=new MemoryStore({
    dependencyCoordination:enabled,
    authenticationGenerationCoordination:enabled,
    scope
  });

  return new CRM(store,scope);
}

async function fixture(){

  const crm=workspace();

  await crm.store.create(
    "contacts",contactId,{
      id:contactId,
      scope,
      email,
      name:"Fictional Prospect",
      identityEpoch:"initial-epoch"
    }
  );

  return crm;
}

async function generation(crm,value=email){

  return readAuthenticationGeneration(
    crm,value
  );
}

async function change(crm,patch){

  const row=await crm.store.get(
    "contacts",contactId
  );

  await crm.store.replace(
    "contacts",contactId,{
      ...row.value,
      ...patch
    },row.version
  );
}

test("contact creation establishes authentication generation",async()=>{

  const crm=await fixture();

  expect(
    (await generation(crm)).generation
  ).toMatch(/^[a-f0-9]{40}$/);
});

test("disabled coordination preserves legacy behavior",async()=>{

  const crm=workspace(false);

  await crm.store.create(
    "contacts",contactId,{
      id:contactId,
      email
    }
  );

  expect(
    (await generation(crm)).generation
  ).toBeNull();
});

test("email correction rotates both identities atomically",async()=>{

  const crm=await fixture();

  const before=await generation(crm);

  await change(crm,{
    email:replacement
  });

  expect(
    (await generation(crm)).generation
  ).not.toBe(before.generation);

  expect(
    (await generation(
      crm,replacement
    )).generation
  ).toMatch(/^[a-f0-9]{40}$/);
});

test("unrelated name update preserves authentication generation",async()=>{

  const crm=await fixture();

  const before=await generation(crm);

  await change(crm,{
    name:"Fictional Updated Name"
  });

  expect(
    await generation(crm)
  ).toEqual(before);
});

test("equivalent normalized email preserves generation",async()=>{

  const crm=await fixture();

  const before=await generation(crm);

  await change(crm,{
    email:" Original@Example.Test "
  });

  expect(
    await generation(crm)
  ).toEqual(before);
});

test("identity epoch rotation invalidates pending authentication",async()=>{

  const crm=await fixture();

  const before=await generation(crm);

  await change(crm,{
    identityEpoch:"next-epoch"
  });

  expect(
    (await generation(crm)).generation
  ).not.toBe(before.generation);
});

test("authentication boundary changes rotate generation",async()=>{

  const crm=await fixture();

  const before=await generation(crm);

  await change(crm,{
    authenticationNotBefore:
      "2026-12-11T12:00:00Z"
  });

  expect(
    (await generation(crm)).generation
  ).not.toBe(before.generation);
});

test("contact archive and restoration rotate generation",async()=>{

  const crm=await fixture();

  const before=await generation(crm);

  await change(crm,{
    archivedAt:"2026-12-11T12:00:00Z"
  });

  const archived=await generation(crm);

  expect(archived.generation)
    .not.toBe(before.generation);

  await change(crm,{
    archivedAt:null
  });

  expect(
    (await generation(crm)).generation
  ).not.toBe(archived.generation);
});

test("contact deletion preserves a rotated generation tombstone",async()=>{

  const crm=await fixture();

  const before=await generation(crm);

  const row=await crm.store.get(
    "contacts",contactId
  );

  await crm.store.commit([{
    operation:"delete",
    collection:"contacts",
    id:contactId,
    expectedVersion:row.version
  }]);

  expect(await crm.store.get(
    "contacts",contactId
  )).toBeNull();

  expect(
    (await generation(crm)).generation
  ).not.toBe(before.generation);
});

test("failed contact mutation never rotates generation",async()=>{

  const crm=await fixture();

  const before=await generation(crm);

  await expect(
    crm.store.replace(
      "contacts",contactId,{
        id:contactId,
        email:replacement
      },"stale-version"
    )
  ).rejects.toBeInstanceOf(
    StoreConflict
  );

  expect(
    await generation(crm)
  ).toEqual(before);

  expect(
    (await generation(
      crm,replacement
    )).generation
  ).toBeNull();
});

test("a conflicting batch preserves both contact and generation",async()=>{

  const crm=await fixture();

  const before=await generation(crm);

  const row=await crm.store.get(
    "contacts",contactId
  );

  await expect(
    crm.store.commit([
      {
        operation:"replace",
        collection:"contacts",
        id:contactId,
        expectedVersion:row.version,
        value:{
          ...row.value,
          email:replacement
        }
      },
      {
        operation:"delete",
        collection:"tasks",
        id:"nonexistent-task",
        expectedVersion:"stale"
      }
    ])
  ).rejects.toBeInstanceOf(
    StoreConflict
  );

  expect(
    await generation(crm)
  ).toEqual(before);

  expect(await crm.store.get(
    "contacts",contactId
  )).toEqual(row);
});

test("unrelated task mutations preserve authentication generation",async()=>{

  const crm=await fixture();

  const before=await generation(crm);

  await crm.store.create(
    "tasks","fictional-task",{
      id:"fictional-task",
      contactId
    }
  );

  expect(
    await generation(crm)
  ).toEqual(before);
});

test("direct generation writes are rejected in coordinated mode",async()=>{

  const crm=await fixture();

  const before=await generation(crm);

  await expect(
    crm.store.replace(
      COLLECTION,
      before.id,{
        id:before.id,
        generation:"invalid"
      },
      before.version
    )
  ).rejects.toThrow(
    "Authentication generations are storage-managed"
  );

  expect(
    await generation(crm)
  ).toEqual(before);
});

async function manualFixture(){

  const crm=workspace();

  const lead=await createManualProspect(
    crm,{
      name:"Fictional Generation Prospect",
      email,
      phone:"",
      source:"Zillow",
      externalReference:"",
      targetId:"virginia",
      interest:"Fictional integration test",
      notes:"",
      recordingConfirmed:true
    },{actor}
  );

  return {crm,lead};
}

test("actual manual prospect creation establishes generation",async()=>{

  const {crm}=await manualFixture();

  expect(
    (await generation(crm)).generation
  ).toMatch(/^[a-f0-9]{40}$/);
});

test("actual suspension and restoration rotate authentication generation",async()=>{

  const {crm,lead}=await manualFixture();

  const first=await generation(crm);

  const row=await crm.store.get(
    "contacts",lead.contactId
  );

  await suspendPrimaryIdentity(
    crm,lead.contactId,{
      type:"email",
      expectedVersion:row.version,
      reason:"Fictional suspension",
      confirmed:true
    },{actor}
  );

  const suspended=await generation(crm);

  expect(suspended.generation)
    .not.toBe(first.generation);

  const suspendedRow=await crm.store.get(
    "contacts",lead.contactId
  );

  await restorePrimaryIdentity(
    crm,lead.contactId,{
      type:"email",
      expectedVersion:suspendedRow.version,
      reason:"Fictional restoration",
      confirmed:true
    },{actor}
  );

  expect(
    (await generation(crm)).generation
  ).not.toBe(suspended.generation);
});

test("actual primary correction rotates old and replacement generations",async()=>{

  const {crm,lead}=await manualFixture();

  const before=await generation(crm);

  const inspection=
    await inspectContactIdentities(
      crm,lead.contactId,{actor}
    );

  const selected=inspection.identities.find(
    record=>record.primary &&
      record.type==="email"
  );

  await correctPrimaryIdentity(
    crm,lead.contactId,{
      action:"correct",
      identityId:selected.id,
      expectedVersion:inspection.version,
      value:replacement,
      reason:"Fictional correction",
      confirmed:true
    },{actor}
  );

  expect(
    (await generation(crm)).generation
  ).not.toBe(before.generation);

  expect(
    (await generation(
      crm,replacement
    )).generation
  ).toMatch(/^[a-f0-9]{40}$/);
});

test("adding a matching-only identity does not rotate the primary generation",async()=>{

  const {crm,lead}=await manualFixture();

  const before=await generation(crm);

  const inspection=
    await inspectContactIdentities(
      crm,lead.contactId,{actor}
    );

  await manageContactIdentity(
    crm,lead.contactId,{
      action:"add",
      type:"email",
      value:replacement,
      purpose:"personal",
      expectedVersion:inspection.version,
      confirmed:true,
      reason:"Fictional alternate identity"
    },{actor}
  );

  expect(
    await generation(crm)
  ).toEqual(before);
});

test("actual alternate promotion rotates both primary generations",async()=>{

  const {crm,lead}=await manualFixture();

  const before=await generation(crm);

  const inspection=
    await inspectContactIdentities(
      crm,lead.contactId,{actor}
    );

  const added=await manageContactIdentity(
    crm,lead.contactId,{
      action:"add",
      type:"email",
      value:replacement,
      purpose:"personal",
      expectedVersion:inspection.version,
      confirmed:true,
      reason:"Fictional alternate identity"
    },{actor}
  );

  const current=
    await inspectContactIdentities(
      crm,lead.contactId,{actor}
    );

  await manageContactIdentity(
    crm,lead.contactId,{
      action:"make-primary",
      identityId:added.identityId,
      expectedVersion:current.version,
      confirmed:true,
      reason:"Fictional primary promotion"
    },{actor}
  );

  expect(
    (await generation(crm)).generation
  ).not.toBe(before.generation);

  expect(
    (await generation(
      crm,replacement
    )).generation
  ).toMatch(/^[a-f0-9]{40}$/);
});
