"use strict";

const {MemoryStore}=require("../src/crm/storage");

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
  loadProspectMemory,
  prepareMemoryWrite
}=require("../src/crm/prospectMemory");

const contactId="c_"+"a".repeat(40);
const engagementId="e_"+"b".repeat(40);

const initialEmail="first@example.test";

async function authenticate(store,email){

  const link=await issueReturnLink(
    store,{
      contactId,
      engagementId,
      email
    }
  );

  const session=await exchangeReturnLink(
    store,link.token
  );

  return {
    session,
    rows:await getProspectAuthorizationRows(
      store,session.sessionToken
    )
  };

}

async function readPrivate(store,rows){

  return {
    history:await loadConversation(
      store,engagementId,{
        authorizationRows:rows
      }
    ),
    memory:await loadProspectMemory(
      store,rows.engagementRow.value,{
        contact:rows.contactRow.value
      }
    )
  };

}

async function save(store,rows,message){

  const {history,memory}=await readPrivate(
    store,rows
  );

  return appendConversation(
    store,
    engagementId,
    history.version,
    [
      {role:"user",content:message},
      {role:"assistant",content:"Understood."}
    ],
    {
      authorizationRows:rows,
      engagementRow:rows.engagementRow,
      loadedMemory:memory
    }
  );

}

async function fixture(){

  const store=new MemoryStore();

  await store.create(
    "contacts",contactId,{
      id:contactId,
      name:"Fictional Prospect",
      email:initialEmail
    }
  );

  await store.create(
    "engagements",engagementId,{
      id:engagementId,
      contactId,
      domain:"rental",
      targetId:"virginia",
      stage:"CONTACT_CAPTURED"
    }
  );

  return {
    store,
    ...await authenticate(
      store,initialEmail
    )
  };

}

test("ordinary reauthentication preserves private memory",async()=>{

  const f=await fixture();

  await save(
    f.store,f.rows,
    "I prefer room 2B."
  );

  await revokeSession(
    f.store,f.session.sessionToken
  );

  const next=await authenticate(
    f.store,initialEmail
  );

  const result=await readPrivate(
    f.store,next.rows
  );

  expect(result.history.turns)
    .toHaveLength(2);

  expect(result.memory.facts)
    .toEqual({roomInterest:"2B"});

});

test("identity correction prevents access to previous private context",async()=>{

  const f=await fixture();

  await save(
    f.store,f.rows,
    "I prefer room 2B."
  );

  const contact=await f.store.get(
    "contacts",contactId
  );

  await f.store.replace(
    "contacts",contactId,{
      ...contact.value,
      email:"corrected@example.test",
      identityEpoch:"corrected-identity"
    },contact.version
  );

  await expect(
    getProspectAuthorizationRows(
      f.store,f.session.sessionToken
    )
  ).rejects.toMatchObject({status:403});

  const next=await authenticate(
    f.store,"corrected@example.test"
  );

  const result=await readPrivate(
    f.store,next.rows
  );

  expect(result.history.turns).toEqual([]);
  expect(result.memory.facts).toEqual({});

  await save(
    f.store,next.rows,
    "I prefer Spanish."
  );

  const current=await getProspectAuthorizationRows(
    f.store,next.session.sessionToken
  );

  const fresh=await readPrivate(
    f.store,current
  );

  expect(fresh.history.turns).toEqual([
    {
      role:"user",
      content:"I prefer Spanish."
    },
    {
      role:"assistant",
      content:"Understood."
    }
  ]);

  expect(fresh.memory.facts)
    .toEqual({preferredLanguage:"es"});

});

test("archive and restoration do not restore previous private memory",async()=>{

  const f=await fixture();

  await save(
    f.store,f.rows,
    "I prefer room 2B."
  );

  let engagement=await f.store.get(
    "engagements",engagementId
  );

  await f.store.replace(
    "engagements",engagementId,{
      ...engagement.value,
      archivedAt:new Date().toISOString(),
      sessionEpoch:"archive-epoch"
    },engagement.version
  );

  await expect(
    authenticate(f.store,initialEmail)
  ).rejects.toMatchObject({status:404});

  engagement=await f.store.get(
    "engagements",engagementId
  );

  await f.store.replace(
    "engagements",engagementId,{
      ...engagement.value,
      archivedAt:null,
      sessionEpoch:"restore-epoch"
    },engagement.version
  );

  const restored=await authenticate(
    f.store,initialEmail
  );

  const result=await readPrivate(
    f.store,restored.rows
  );

  expect(result.history.turns).toEqual([]);
  expect(result.memory.facts).toEqual({});

});

test("legacy records without ownership binding are not exposed",async()=>{

  const f=await fixture();

  await appendConversation(
    f.store,engagementId,null,[
      {
        role:"user",
        content:"Legacy private conversation"
      },
      {
        role:"assistant",
        content:"Legacy response"
      }
    ]
  );

  const write=prepareMemoryWrite(
    f.rows.engagementRow.value,
    {facts:{},version:null},
    "I prefer room 2A."
  );

  await f.store.commit([write]);

  const result=await readPrivate(
    f.store,f.rows
  );

  expect(result.history.turns).toEqual([]);
  expect(result.memory.facts).toEqual({});

});

test("new authenticated history does not append to legacy private turns",async()=>{

  const f=await fixture();

  await appendConversation(
    f.store,engagementId,null,[
      {role:"user",content:"Legacy private content"},
      {role:"assistant",content:"Legacy reply"}
    ]
  );

  const turns=await save(
    f.store,f.rows,
    "I prefer room 2B."
  );

  expect(turns).toEqual([
    {role:"user",content:"I prefer room 2B."},
    {role:"assistant",content:"Understood."}
  ]);

});

test("identity change during AI processing blocks persistence",async()=>{

  const f=await fixture();

  const previous=await readPrivate(
    f.store,f.rows
  );

  const contact=await f.store.get(
    "contacts",contactId
  );

  await f.store.replace(
    "contacts",contactId,{
      ...contact.value,
      identityEpoch:"replacement-identity"
    },contact.version
  );

  await expect(appendConversation(
    f.store,
    engagementId,
    previous.history.version,
    [
      {role:"user",content:"I prefer room 2B."},
      {role:"assistant",content:"Understood."}
    ],
    {
      authorizationRows:f.rows,
      engagementRow:f.rows.engagementRow,
      loadedMemory:previous.memory
    }
  )).rejects.toMatchObject({status:409});

  expect(await f.store.list(
    "prospectconversations"
  )).toHaveLength(0);

  expect(await f.store.list(
    "prospect-memory"
  )).toHaveLength(0);

});
