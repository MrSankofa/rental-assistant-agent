"use strict";

const {CRM}=require("./workflows");

const {MemoryStore}=require("./storage");

const {
  createManualProspect
}=require("./manualProspects");

const {
  manageContactIdentity,
  inspectContactIdentities
}=require("./alternateContactIdentities");

const {
  correctUnusedAlternateIdentity
}=require("./alternateIdentityCorrection");

const {
  identityId
}=require("./contactIdentityRegistry");

const actor=
  "staff:accounts.google.com:123456789";

const alternate=
  "fictional-alternate@example.test";

async function fixture(){

  const crm=new CRM(
    new MemoryStore(),
    "rental-staging"
  );

  const lead=await createManualProspect(
    crm,{
      name:"Fictional Retirement Prospect",
      email:"fictional-primary@example.test",
      phone:"",
      source:"Zillow",
      externalReference:"",
      targetId:"virginia",
      interest:"Fictional rental inquiry",
      notes:"",
      recordingConfirmed:true
    },{actor}
  );

  async function contact(){

    return crm.store.get(
      "contacts",lead.contactId
    );
  }

  const first=await contact();

  const added=await manageContactIdentity(
    crm,lead.contactId,{
      action:"add",
      type:"email",
      value:alternate,
      purpose:"personal",
      expectedVersion:first.version,
      confirmed:true,
      reason:"Fictional alternate identity"
    },{actor}
  );

  const selectedId=added.identityId;

  const registryId=identityId(
    crm.scope,{
      type:"email",
      value:alternate
    }
  );

  async function retire(){

    const row=await contact();

    return manageContactIdentity(
      crm,lead.contactId,{
        action:"retire",
        identityId:selectedId,
        expectedVersion:row.version,
        confirmed:true,
        reason:"Fictional retirement"
      },{actor}
    );
  }

  async function correct(
    action="delete-incorrect"
  ){

    const row=await contact();

    return correctUnusedAlternateIdentity(
      crm,lead.contactId,{
        action,
        identityId:selectedId,
        expectedVersion:row.version,
        confirmed:true,
        reason:"Fictional identity correction",
        ...(action==="correct"
          ?{
            value:
              "fictional-replacement@example.test"
          }
          :{})
      },{actor}
    );
  }

  return {
    crm,lead,contact,
    retire,correct,
    selectedId,registryId
  };
}

test.each([
  "correct",
  "delete-incorrect"
])("retired identity rejects permanent operation %s",async action=>{

  const f=await fixture();

  await f.retire();

  const before=await f.contact();

  const registryBefore=
    await f.crm.store.get(
      "contactidentities",
      f.registryId
    );

  await expect(f.correct(action))
    .rejects.toHaveProperty("status",409);

  expect(await f.contact())
    .toEqual(before);

  expect(await f.crm.store.get(
    "contactidentities",
    f.registryId
  )).toEqual(registryBefore);
});

test.each([
  "revokedAt",
  "retiredAt"
])("alternate correction protects registry tombstone %s",async field=>{

  const f=await fixture();

  const registry=await f.crm.store.get(
    "contactidentities",
    f.registryId
  );

  await f.crm.store.replace(
    "contactidentities",
    f.registryId,{
      ...registry.value,
      [field]:new Date().toISOString()
    },registry.version
  );

  const before=await f.contact();

  await expect(f.correct())
    .rejects.toHaveProperty("status",409);

  expect(await f.contact())
    .toEqual(before);

  expect(await f.crm.store.get(
    "contactidentities",
    f.registryId
  )).not.toBeNull();
});

test("eligible unused alternate can still be removed",async()=>{

  const f=await fixture();

  const result=await f.correct();

  expect(result.ownershipReleased)
    .toBe(true);

  expect(await f.crm.store.get(
    "contactidentities",
    f.registryId
  )).toBeNull();

  const inventory=
    await inspectContactIdentities(
      f.crm,f.lead.contactId,{actor}
    );

  expect(inventory.identities.some(
    record=>record.id===f.selectedId
  )).toBe(false);

  expect(inventory.identities.some(
    record=>record.primary
  )).toBe(true);
});
