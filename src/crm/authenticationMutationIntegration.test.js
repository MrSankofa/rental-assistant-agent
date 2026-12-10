"use strict";

const {CRM}=require("./workflows");
const {MemoryStore}=require("./storage");

const {
  createManualProspect
}=require("./manualProspects");

const {
  editContact
}=require("./contactEditing");

const {
  persistAtomicPublicInquiry
}=require("./atomicPublicIntake");

const {
  issueReturnLink
}=require("./prospectIdentity");

const actor=
  "staff:accounts.google.com:123456789";

const email="fictional-mutation@example.test";

async function fixture(){

  const crm=new CRM(
    new MemoryStore(),
    "rental-staging"
  );

  const lead=await createManualProspect(
    crm,{
      name:"Fictional Mutation Prospect",
      email,
      phone:"",
      source:"Zillow",
      externalReference:"",
      targetId:"virginia",
      interest:"Tour inquiry",
      notes:"",
      recordingConfirmed:true
    },{actor}
  );

  async function contact(){
    return crm.store.get(
      "contacts",lead.contactId
    );
  }

  async function edit(changes){

    const row=await contact();

    return editContact(
      crm,lead.contactId,{
        ...changes,
        expectedVersion:row.version,
        confirmed:true
      },{actor}
    );
  }

  return {crm,lead,contact,edit};
}

test("new manual contact establishes authentication boundary",async()=>{

  const f=await fixture();

  const row=await f.contact();

  expect(row.value.authenticationNotBefore)
    .toBe(row.value.createdAt);
});

test("name correction preserves authentication boundary",async()=>{

  const f=await fixture();

  const before=await f.contact();

  await f.edit({
    name:"Fictional Corrected Name"
  });

  const after=await f.contact();

  expect(after.value.authenticationNotBefore)
    .toBe(before.value.authenticationNotBefore);

  expect(after.value.identityEpoch)
    .toBe(before.value.identityEpoch);
});

test("legacy email change rejects stale authentication",async()=>{

  const f=await fixture();

  const replacement=
    "fictional-replacement@example.test";

  await f.edit({email:replacement});

  const row=await f.contact();

  const boundary=Date.parse(
    row.value.authenticationNotBefore
  );

  expect(Number.isFinite(boundary))
    .toBe(true);

  await expect(issueReturnLink(
    f.crm.store,{
      contactId:f.lead.contactId,
      engagementId:f.lead.engagementId,
      email:replacement
    },{
      clock:()=>boundary+10000,
      requestCreatedAt:boundary-1000
    }
  )).rejects.toHaveProperty("status",409);
});

test("new atomic public contact establishes authentication boundary",async()=>{

  const crm=new CRM(
    new MemoryStore(),
    "rental-staging"
  );

  const input={
    contact:{
      name:"Fictional Public Boundary Prospect",
      email:"fictional-public@example.test",
      phone:"",
      preferredChannel:"none"
    },
    targetId:"virginia",
    source:"website",
    interest:"Tour inquiry",
    consent:{
      recording:true,
      email:false,
      sms:false
    }
  };

  await persistAtomicPublicInquiry(
    crm,input
  );

  const contacts=await crm.store.list(
    "contacts"
  );

  expect(contacts).toHaveLength(1);

  expect(contacts[0].authenticationNotBefore)
    .toBe(contacts[0].createdAt);

  const originalBoundary=
    contacts[0].authenticationNotBefore;

  await persistAtomicPublicInquiry(
    crm,input
  );

  const repeated=await crm.store.list(
    "contacts"
  );

  expect(repeated).toHaveLength(1);

  expect(repeated[0].authenticationNotBefore)
    .toBe(originalBoundary);
});
