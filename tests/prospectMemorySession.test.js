"use strict";

const {
  MemoryStore
}=require("../src/crm/storage");

const {
  issueReturnLink,
  exchangeReturnLink,
  revokeSession,
  getProspectAuthorizationRows
}=require("../src/crm/prospectIdentity");

const {
  loadConversation,
  appendConversation
}=require("../src/crm/prospectConversation");

const {
  loadProspectMemory
}=require("../src/crm/prospectMemory");

const contactId="c_"+"a".repeat(40);
const engagementId="e_"+"b".repeat(40);
const email="fictional@example.test";

async function fixture(){
  const store=new MemoryStore();

  await store.create("contacts",contactId,{
    id:contactId,
    email,
    name:"Fictional Prospect"
  });

  await store.create("engagements",engagementId,{
    id:engagementId,
    contactId,
    domain:"rental",
    targetId:"virginia",
    stage:"CONTACT_CAPTURED"
  });

  const link=await issueReturnLink(
    store,{contactId,engagementId,email}
  );

  const session=await exchangeReturnLink(
    store,link.token
  );

  const authorizationRows=
    await getProspectAuthorizationRows(
      store,session.sessionToken
    );

  const loadedMemory=await loadProspectMemory(
    store,authorizationRows.engagementRow.value
  );

  const history=await loadConversation(
    store,engagementId
  );

  const pair=[
    {role:"user",content:"I prefer room 2B."},
    {role:"assistant",content:"Understood."}
  ];

  async function save(){
    return appendConversation(
      store,engagementId,history.version,pair,{
        engagementRow:authorizationRows.engagementRow,
        authorizationRows,
        loadedMemory
      }
    );
  }

  return {
    store,session,save,authorizationRows
  };
}

test("conversation and preference commit together",async()=>{
  const f=await fixture();

  await f.save();

  expect((await loadConversation(
    f.store,engagementId
  )).turns).toHaveLength(2);

  expect((await loadProspectMemory(
    f.store,f.authorizationRows.engagementRow.value
  )).facts).toEqual({
    roomInterest:"2B"
  });
});

test("session revoked during AI request blocks all persistence",async()=>{
  const f=await fixture();

  await revokeSession(
    f.store,f.session.sessionToken
  );

  await expect(f.save())
    .rejects.toMatchObject({status:409});

  expect(await f.store.list(
    "prospectconversations"
  )).toHaveLength(0);

  expect(await f.store.list(
    "prospect-memory"
  )).toHaveLength(0);
});

test("contact identity change blocks pending conversation write",async()=>{
  const f=await fixture();

  const row=await f.store.get(
    "contacts",contactId
  );

  await f.store.replace(
    "contacts",contactId,{
      ...row.value,
      identityEpoch:"changed"
    },row.version
  );

  await expect(f.save())
    .rejects.toMatchObject({status:409});

  expect(await f.store.list(
    "prospect-memory"
  )).toHaveLength(0);
});

test("landlord stage change blocks stale conversation write",async()=>{
  const f=await fixture();

  const row=await f.store.get(
    "engagements",engagementId
  );

  await f.store.replace(
    "engagements",engagementId,{
      ...row.value,
      stage:"TOUR_OFFERED"
    },row.version
  );

  await expect(f.save())
    .rejects.toMatchObject({status:409});

  expect(await f.store.list(
    "prospect-memory"
  )).toHaveLength(0);
});

test("authentication snapshots cannot be reused for competing writes",async()=>{
  const f=await fixture();

  const results=await Promise.allSettled([
    f.save(),
    f.save()
  ]);

  expect(results.filter(
    r=>r.status==="fulfilled"
  )).toHaveLength(1);
});
