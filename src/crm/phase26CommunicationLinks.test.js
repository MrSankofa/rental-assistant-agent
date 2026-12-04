"use strict";

const {CRM}=require("./workflows");
const {MemoryStore}=require("./storage");

const {
  listCustomTemplates,
  saveCustomTemplate,
  deleteCustomTemplate
}=require("./customCommunicationTemplates");

const {
  createStaffProspectLink
}=require("./staffProspectLinks");

const {
  createManualProspect
}=require("./manualProspects");

const {
  exchangeReturnLink,
  getProspectContext
}=require("./prospectIdentity");

const {editContact}=require("./contactEditing");

const actor="staff:accounts.google.com:123456789";

const template={
  action:"create",
  platform:"Facebook Marketplace",
  title:"Rental introduction",
  message:"Thank you for your rental inquiry.",
  confirmed:true
};

const env={
  PHASE26_PERSONALIZED_LINKS_ENABLED:"true"
};

async function fixture(){
  const crm=new CRM(
    new MemoryStore(),"rental-live"
  );

  const lead=await createManualProspect(crm,{
    name:"Fictional Link Prospect",
    email:"link-test@example.test",
    phone:"",
    targetId:"virginia",
    source:"Facebook Marketplace",
    interest:"Detroit room inquiry",
    recordingConfirmed:true
  },{actor});

  return {crm,lead};
}

test("creates lists edits and removes custom templates",async()=>{
  const {crm}=await fixture();

  const result=await saveCustomTemplate(
    crm,template,{actor}
  );

  let [row]=await listCustomTemplates(
    crm,{actor}
  );

  expect(row.id).toBe(result.id);

  await saveCustomTemplate(crm,{
    ...template,
    action:"update",
    id:row.id,
    expectedVersion:row.version,
    message:"Updated response"
  },{actor});

  [row]=await listCustomTemplates(
    crm,{actor}
  );

  expect(row.message).toBe("Updated response");

  await deleteCustomTemplate(crm,{
    id:row.id,
    expectedVersion:row.version,
    confirmed:true
  },{actor});

  expect(await listCustomTemplates(
    crm,{actor}
  )).toEqual([]);
});

test("rejects stale template update",async()=>{
  const {crm}=await fixture();

  const result=await saveCustomTemplate(
    crm,template,{actor}
  );

  await expect(saveCustomTemplate(crm,{
    ...template,
    action:"update",
    id:result.id,
    expectedVersion:"stale"
  },{actor})).rejects.toHaveProperty(
    "status",409
  );
});

test.each([
  "https://rentals.altruisticdevelopment.com/",
  "{{prospectLink}}"
])("Airbnb rejects external handoff: %s",async message=>{
  const {crm}=await fixture();

  await expect(saveCustomTemplate(crm,{
    ...template,
    platform:"Airbnb",
    message
  },{actor})).rejects.toHaveProperty(
    "status",400
  );
});

test("template management requires verified staff",async()=>{
  const {crm}=await fixture();

  await expect(saveCustomTemplate(
    crm,template,{actor:"staff"}
  )).rejects.toHaveProperty("status",403);
});

test("issues a branded single-use personalized link",async()=>{
  const {crm,lead}=await fixture();

  const link=await createStaffProspectLink(
    crm,lead.engagementId,
    {confirmed:true},{actor,env}
  );

  const url=new URL(link.url);

  expect(url.origin).toBe(
    "https://rentals.altruisticdevelopment.com"
  );

  const raw=new URLSearchParams(
    url.hash.slice(1)
  ).get("resume");

  const session=await exchangeReturnLink(
    crm.store,raw
  );

  expect(await getProspectContext(
    crm.store,session.sessionToken
  )).toMatchObject({
    propertyId:"virginia",
    engagementId:lead.engagementId
  });

  await expect(exchangeReturnLink(
    crm.store,raw
  )).rejects.toHaveProperty("status",401);

  expect(JSON.stringify(
    await crm.store.list("audits")
  )).not.toContain(raw);
});

test("recipient change invalidates existing link and session",async()=>{
  const {crm,lead}=await fixture();

  async function issue(){
    const link=await createStaffProspectLink(
      crm,lead.engagementId,
      {confirmed:true},{actor,env}
    );

    return new URLSearchParams(
      new URL(link.url).hash.slice(1)
    ).get("resume");
  }

  const session=await exchangeReturnLink(
    crm.store,await issue()
  );

  const unused=await issue();

  const row=await crm.store.get(
    "contacts",lead.contactId
  );

  await editContact(crm,lead.contactId,{
    email:"updated-link@example.test",
    confirmed:true,
    expectedVersion:row.version
  },{actor});

  await expect(exchangeReturnLink(
    crm.store,unused
  )).rejects.toHaveProperty("status",401);

  await expect(getProspectContext(
    crm.store,session.sessionToken
  )).rejects.toHaveProperty("status",403);
});

test("personalized links remain feature gated",async()=>{
  const {crm,lead}=await fixture();

  await expect(createStaffProspectLink(
    crm,lead.engagementId,
    {confirmed:true},{actor}
  )).rejects.toHaveProperty("status",403);
});

test("archived inquiry cannot receive a personalized link",async()=>{
  const {crm,lead}=await fixture();

  const row=await crm.store.get(
    "engagements",lead.engagementId
  );

  await crm.store.replace(
    "engagements",lead.engagementId,{
      ...row.value,
      archivedAt:new Date().toISOString()
    },row.version
  );

  await expect(createStaffProspectLink(
    crm,lead.engagementId,
    {confirmed:true},{actor,env}
  )).rejects.toHaveProperty("status",409);
});

test("reusable templates reject private prospect links",async()=>{
  const {crm}=await fixture();

  await expect(saveCustomTemplate(crm,{
    ...template,
    message:
      "https://rentals.altruisticdevelopment.com/#resume=fictional-private-token"
  },{actor})).rejects.toHaveProperty(
    "status",400
  );
});

test("reusable templates accept personalized link placeholders",async()=>{
  const {crm}=await fixture();

  const result=await saveCustomTemplate(
    crm,{
      ...template,
      message:"Continue your inquiry: {{prospectLink}}"
    },{actor}
  );

  expect(result.saved).toBe(true);
});
