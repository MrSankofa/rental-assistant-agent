"use strict";

const {
  CRM
}=require("../src/crm/workflows");

const {
  MemoryStore
}=require("../src/crm/storage");

const {
  createManualProspect
}=require("../src/crm/manualProspects");

const {
  editContact
}=require("../src/crm/contactEditing");

const {
  changeArchiveState
}=require("../src/crm/prospectArchive");

const {
  inspectDeletion
}=require("../src/crm/prospectDeletion");

const {
  executeTestDeletion
}=require("../src/crm/prospectDeletionExecution");

const {
  issueReturnLink,
  exchangeReturnLink,
  getProspectAuthorizationRows
}=require("../src/crm/prospectIdentity");

const {
  loadConversation,
  appendConversation
}=require("../src/crm/prospectConversation");

const {
  memoryId,
  loadProspectMemory
}=require("../src/crm/prospectMemory");

const actor="staff:accounts.google.com:123456789";

const originalEmail="private-memory@example.test";

const originalCleanup=
  process.env.PHASE26_COORDINATED_CLEANUP_ENABLED;

afterEach(()=>{

  if(originalCleanup===undefined){

    delete process.env
      .PHASE26_COORDINATED_CLEANUP_ENABLED;

  }else{

    process.env.PHASE26_COORDINATED_CLEANUP_ENABLED=
      originalCleanup;

  }

});

async function fixture(){

  const crm=new CRM(
    new MemoryStore(),"rental-staging"
  );

  async function create(
    email=originalEmail,
    targetId="virginia"
  ){

    return createManualProspect(crm,{
      name:"Fictional Private Memory Prospect",
      email,
      phone:"",
      source:"Zillow",
      targetId,
      interest:"General inquiry",
      recordingConfirmed:true
    },{actor});

  }

  const lead=await create();

  async function authenticate(
    email=originalEmail,
    prospect=lead
  ){

    const link=await issueReturnLink(
      crm.store,{
        contactId:prospect.contactId,
        engagementId:prospect.engagementId,
        email
      }
    );

    return exchangeReturnLink(
      crm.store,link.token
    );

  }

  async function read(session,prospect=lead){

    const rows=await getProspectAuthorizationRows(
      crm.store,session.sessionToken
    );

    const history=await loadConversation(
      crm.store,prospect.engagementId,{
        authorizationRows:rows
      }
    );

    const memory=await loadProspectMemory(
      crm.store,rows.engagementRow.value,{
        contact:rows.contactRow.value
      }
    );

    return {rows,history,memory};

  }

  async function save(
    session,message,prospect=lead
  ){

    const {
      rows,history,memory
    }=await read(session,prospect);

    return appendConversation(
      crm.store,
      prospect.engagementId,
      history.version,
      [
        {role:"user",content:message},
        {role:"assistant",content:"Understood."}
      ],
      {
        engagementRow:rows.engagementRow,
        authorizationRows:rows,
        loadedMemory:memory
      }
    );

  }

  async function edit(changes){

    const row=await crm.store.get(
      "contacts",lead.contactId
    );

    return editContact(
      crm,lead.contactId,{
        ...changes,
        confirmed:true,
        expectedVersion:row.version
      },{actor}
    );

  }

  async function archive(action){

    const row=await crm.store.get(
      "engagements",lead.engagementId
    );

    return changeArchiveState(
      crm,lead.engagementId,{
        action,
        confirmed:true,
        reason:"Fictional privacy acceptance",
        expectedVersion:row.version
      },{actor}
    );

  }

  const session=await authenticate();

  await save(
    session,"I prefer room 2B."
  );

  return {
    crm,lead,session,
    create,authenticate,read,save,edit,archive
  };

}

test("actual email correction invalidates historical private memory",async()=>{

  const f=await fixture();

  await f.edit({
    email:"corrected-memory@example.test"
  });

  await expect(f.read(f.session))
    .rejects.toMatchObject({status:403});

  const corrected=await f.authenticate(
    "corrected-memory@example.test"
  );

  const context=await f.read(corrected);

  expect(context.history.turns).toEqual([]);
  expect(context.memory.facts).toEqual({});

});

test("actual phone correction invalidates historical private memory",async()=>{

  const f=await fixture();

  await f.edit({
    phone:"+1 (313) 555-0100"
  });

  await expect(f.read(f.session))
    .rejects.toMatchObject({status:403});

  const context=await f.read(
    await f.authenticate()
  );

  expect(context.history.turns).toEqual([]);
  expect(context.memory.facts).toEqual({});

});

test("name-only correction preserves private memory",async()=>{

  const f=await fixture();

  await f.edit({
    name:"Fictional Corrected Name"
  });

  const context=await f.read(
    await f.authenticate()
  );

  expect(context.history.turns)
    .toHaveLength(2);

  expect(context.memory.facts)
    .toEqual({roomInterest:"2B"});

});

test("actual archive and restore prevents old memory restoration",async()=>{

  const f=await fixture();

  await f.archive("archive");

  await expect(f.read(f.session))
    .rejects.toMatchObject({status:403});

  await expect(f.authenticate())
    .rejects.toMatchObject({status:404});

  await f.archive("restore");

  const context=await f.read(
    await f.authenticate()
  );

  expect(context.history.turns).toEqual([]);
  expect(context.memory.facts).toEqual({});

  expect(context.rows.engagementRow.value.stage)
    .toBe("CONTACT_CAPTURED");

});

test("archival of one property preserves another engagement's private memory",async()=>{

  const f=await fixture();

  const other=await f.create(
    originalEmail,"ziegler"
  );

  expect(other.contactId)
    .toBe(f.lead.contactId);

  const session=await f.authenticate(
    originalEmail,other
  );

  await f.save(
    session,
    "My preferred move-in date is January 15, 2027.",
    other
  );

  await f.archive("archive");

  const context=await f.read(
    session,other
  );

  expect(context.history.turns)
    .toHaveLength(2);

  expect(context.memory.facts).toEqual({
    preferredMoveInDate:"2027-01-15"
  });

});

test("coordinated deletion preview includes only owned structured memory",async()=>{

  process.env.PHASE26_COORDINATED_CLEANUP_ENABLED=
    "true";

  const f=await fixture();

  const other=await f.create(
    "unrelated-memory@example.test",
    "ziegler"
  );

  const session=await f.authenticate(
    "unrelated-memory@example.test",other
  );

  await f.save(
    session,"I prefer Spanish.",other
  );

  await f.archive("archive");

  const preview=await inspectDeletion(
    f.crm,f.lead.engagementId,{
      actor,
      allowAnyProspect:true
    }
  );

  const memoryDocuments=preview.documents.filter(
    doc=>doc.collection==="prospect-memory"
  );

  expect(memoryDocuments).toHaveLength(1);

  expect(memoryDocuments[0].id)
    .toBe(memoryId(f.lead.engagementId));

  expect(memoryDocuments[0].id)
    .not.toBe(memoryId(other.engagementId));

  expect(await f.crm.store.get(
    "prospect-memory",
    memoryId(other.engagementId)
  )).not.toBeNull();

});

test("ordinary test deletion cannot silently bypass private memory dependencies",async()=>{

  const f=await fixture();

  await f.archive("archive");

  const preview=await inspectDeletion(
    f.crm,f.lead.engagementId,{actor}
  );

  expect(preview.previewEligible).toBe(false);

  expect(preview.blockers).toContain(
    "Protected prospect dependency requires review: prospect-memory"
  );

});

test("persistent deletion remains disabled",async()=>{

  const f=await fixture();

  f.crm.store={...f.crm.store};

  await expect(executeTestDeletion(
    f.crm,f.lead.engagementId,{},
    {actor}
  )).rejects.toMatchObject({status:403});

});
