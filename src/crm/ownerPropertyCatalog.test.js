"use strict";

const {CRM}=require("./workflows");
const {MemoryStore}=require("./storage");

const {
  listCatalog,
  saveCatalogRecord,
  assignProspectUnit
}=require("./ownerPropertyCatalog");

const actor="staff:accounts.google.com:123456789";

const property={
  action:"create",
  kind:"property",
  label:"Additional Detroit Property",
  address:"Fictional address",
  description:"Controlled catalog acceptance",
  rentCents:120000,
  moveInStatus:"available",
  confirmed:true
};

function fixture(){
  return new CRM(new MemoryStore(),"rental-live");
}

test("creates property without enabling public routing",async()=>{
  const crm=fixture();

  const result=await saveCatalogRecord(
    crm,property,{actor}
  );

  expect(result.published).toBe(false);

  const catalog=await listCatalog(crm,{actor});

  expect(catalog.records).toHaveLength(1);
  expect(catalog.existingOfferings).toHaveLength(3);

  expect(catalog.records[0]).toMatchObject({
    published:false,
    acceptingInquiries:false,
    acceptingTourRequests:false,
    acceptingApplications:false
  });
});

test("creates a room under a new property",async()=>{
  const crm=fixture();

  const parent=await saveCatalogRecord(
    crm,property,{actor}
  );

  await saveCatalogRecord(crm,{
    ...property,
    kind:"unit",
    parentId:parent.id,
    label:"Room 1A",
    rentCents:60000
  },{actor});

  expect((await listCatalog(crm,{actor})).records)
    .toHaveLength(2);
});

test("rejects nonexistent parent property",async()=>{
  const crm=fixture();

  await expect(saveCatalogRecord(crm,{
    ...property,
    kind:"unit",
    parentId:"pcat_"+"a".repeat(40)
  },{actor})).rejects.toHaveProperty(
    "status",409
  );
});

test("updates catalog pricing and availability",async()=>{
  const crm=fixture();

  const created=await saveCatalogRecord(
    crm,property,{actor}
  );

  const [row]=(await listCatalog(crm,{actor})).records;

  await saveCatalogRecord(crm,{
    ...property,
    action:"update",
    id:created.id,
    expectedVersion:row.version,
    rentCents:130000,
    moveInStatus:"future",
    availableFrom:"2027-01-01"
  },{actor});

  expect((await listCatalog(crm,{actor})).records[0])
    .toMatchObject({
      rentCents:130000,
      moveInStatus:"future",
      availableFrom:"2027-01-01"
    });
});

test("requires verified staff",async()=>{
  const crm=fixture();

  await expect(saveCatalogRecord(
    crm,property,{actor:"staff"}
  )).rejects.toHaveProperty("status",403);
});

test("assigns Detroit room without changing contact or stage",async()=>{
  const crm=fixture();

  const id="e_"+"a".repeat(40);

  await crm.store.create("engagements",id,{
    id,
    domain:"rental",
    targetId:"virginia",
    stage:"CONTACT_CAPTURED",
    contactId:"c_"+"b".repeat(40)
  });

  const row=await crm.store.get("engagements",id);

  await assignProspectUnit(crm,id,{
    offeringId:"virginia-2a",
    expectedVersion:row.version,
    confirmed:true
  },{actor});

  expect((await crm.store.get("engagements",id)).value)
    .toMatchObject({
      requestedOfferingId:"virginia-2a",
      stage:"CONTACT_CAPTURED",
      targetId:"virginia"
    });
});

test("rejects room assignment to another property",async()=>{
  const crm=fixture();
  const id="e_"+"a".repeat(40);

  await crm.store.create("engagements",id,{
    id,
    domain:"rental",
    targetId:"ziegler",
    stage:"CONTACT_CAPTURED"
  });

  const row=await crm.store.get("engagements",id);

  await expect(assignProspectUnit(crm,id,{
    offeringId:"virginia-2b",
    expectedVersion:row.version,
    confirmed:true
  },{actor})).rejects.toHaveProperty("status",400);
});
