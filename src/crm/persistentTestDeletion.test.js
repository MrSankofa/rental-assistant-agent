"use strict";

const {CRM}=require("./workflows");
const {MemoryStore}=require("./storage");

const {
  createManualProspect
}=require("./manualProspects");

const {
  changeArchiveState
}=require("./prospectArchive");

const {
  previewPersistentDeletion,
  deletePersistentTestProspect
}=require("./persistentTestDeletion");

const actor="staff:accounts.google.com:123456789";

async function fixture(){
  const crm=new CRM(
    new MemoryStore(),"rental-live"
  );

  const input={
    name:"Phase26 Manual Test",
    email:"reusable-test@example.test",
    phone:"",
    source:"Facebook Marketplace",
    externalReference:"reusable-test-001",
    targetId:"virginia",
    interest:"Test inquiry",
    recordingConfirmed:true
  };

  const lead=await createManualProspect(
    crm,input,{actor}
  );

  const row=await crm.store.get(
    "engagements",lead.engagementId
  );

  await changeArchiveState(
    crm,lead.engagementId,{
      action:"archive",
      confirmed:true,
      reason:"Test cleanup",
      expectedVersion:row.version
    },{actor}
  );

  const preview=async()=>
    previewPersistentDeletion(
      crm,lead.engagementId,{actor}
    );

  const remove=async(p,patch={})=>
    deletePersistentTestProspect(
      crm,lead.engagementId,{
        confirmed:true,
        permanentDeletionConfirmed:true,
        confirmationText:"DELETE PROSPECT",
        email:input.email,
        fingerprint:p.fingerprint,
        ...patch
      },{actor}
    );

  return {crm,input,lead,preview,remove};
}

test("deleted test identity can be reused",async()=>{
  const f=await fixture();

  const p=await f.preview();

  expect(p.executionEnabled).toBe(true);

  expect((await f.remove(p)).deleted).toBe(true);

  expect(await f.crm.store.get(
    "contacts",f.lead.contactId
  )).toBeNull();

  for(const doc of p.documents){
    expect(await f.crm.store.get(
      doc.collection,doc.id
    )).toBeNull();
  }

  const next=await createManualProspect(
    f.crm,f.input,{actor}
  );

  expect(next.contactCreated).toBe(true);
  expect(next.engagementCreated).toBe(true);
});

test("incorrect email blocks deletion",async()=>{
  const f=await fixture();

  await expect(f.remove(
    await f.preview(),{
      email:"incorrect@example.test"
    }
  )).rejects.toMatchObject({
    status:400,
    message:
      "The confirmation email does not match the selected prospect"
  });

  expect(await f.crm.store.get(
    "contacts",f.lead.contactId
  )).not.toBeNull();

  expect(await f.crm.store.get(
    "engagements",f.lead.engagementId
  )).not.toBeNull();
});

test("explicit permanent deletion attestation is required",async()=>{
  const f=await fixture();

  await expect(f.remove(
    await f.preview(),{
      permanentDeletionConfirmed:false
    }
  )).rejects.toHaveProperty("status",400);
});

test("communication consent alone does not block deletion",async()=>{
  const f=await fixture();

  const row=await f.crm.store.get(
    "contacts",f.lead.contactId
  );

  await f.crm.store.replace(
    "contacts",f.lead.contactId,{
      ...row.value,
      consent:{
        recording:true,
        email:true,
        sms:false
      }
    },row.version
  );

  expect((await f.preview()).executionEnabled)
    .toBe(true);
});

test("automation task dependencies block deletion",async()=>{
  const f=await fixture();

  await f.crm.store.create(
    "tasks","fictional-task-001",{
      id:"fictional-task-001",
      engagementId:f.lead.engagementId,
      status:"cancelled"
    }
  );

  expect((await f.preview()).executionEnabled)
    .toBe(false);
});

test("ordinary prospect names are eligible for deletion",async()=>{
  const f=await fixture();

  const row=await f.crm.store.get(
    "contacts",f.lead.contactId
  );

  await f.crm.store.replace(
    "contacts",f.lead.contactId,{
      ...row.value,
      name:"Ordinary Rental Inquiry"
    },row.version
  );

  expect((await f.preview()).executionEnabled)
    .toBe(true);
});

test("ordinary public inquiry can be deleted and recreated",async()=>{
  const {
    persistAtomicPublicInquiry
  }=require("./atomicPublicIntake");

  const crm=new CRM(
    new MemoryStore(),"rental-live"
  );

  const input={
    contact:{
      name:"Example Rental Prospect",
      email:"public-reuse@example.test",
      phone:"",
      preferredChannel:"email"
    },
    targetId:"virginia",
    source:"website",
    interest:"General property question",
    consent:{
      recording:true,
      email:true,
      sms:false
    }
  };

  await persistAtomicPublicInquiry(crm,input);

  const [engagement]=await crm.listEngagements();

  const row=await crm.store.get(
    "engagements",engagement.id
  );

  await changeArchiveState(
    crm,engagement.id,{
      action:"archive",
      confirmed:true,
      reason:"Owner requested removal",
      expectedVersion:row.version
    },{actor}
  );

  const preview=await previewPersistentDeletion(
    crm,engagement.id,{actor}
  );

  expect(preview.executionEnabled).toBe(true);

  await deletePersistentTestProspect(
    crm,engagement.id,{
      confirmed:true,
      permanentDeletionConfirmed:true,
      confirmationText:"DELETE PROSPECT",
      email:input.contact.email,
      fingerprint:preview.fingerprint
    },{actor}
  );

  expect(await crm.store.get(
    "contacts",engagement.contactId
  )).toBeNull();

  expect(await crm.store.get(
    "engagements",engagement.id
  )).toBeNull();

  expect(await crm.store.list(
    "contactidentities"
  )).toHaveLength(0);

  await persistAtomicPublicInquiry(crm,input);

  const recreated=await crm.store.get(
    "engagements",engagement.id
  );

  expect(recreated.value.stage)
    .toBe("CONTACT_CAPTURED");

  expect(recreated.value.archivedAt)
    .toBeFalsy();
});

test("shared contact blocks destructive deletion",async()=>{
  const f=await fixture();

  await createManualProspect(
    f.crm,{
      ...f.input,
      targetId:"ziegler"
    },{actor}
  );

  const preview=await f.preview();

  expect(preview.executionEnabled).toBe(false);

  expect(preview.blockers).toContain(
    "Contact is shared by another engagement"
  );

  await expect(f.remove(preview))
    .rejects.toHaveProperty("status",409);
});

describe("Phase26I coordinated external cleanup",()=>{

  let previousFlag;

  beforeEach(()=>{
    previousFlag=
      process.env.PHASE26_COORDINATED_CLEANUP_ENABLED;

    process.env.PHASE26_COORDINATED_CLEANUP_ENABLED=
      "true";
  });

  afterEach(()=>{
    if(previousFlag===undefined){
      delete process.env.PHASE26_COORDINATED_CLEANUP_ENABLED;
    }else{
      process.env.PHASE26_COORDINATED_CLEANUP_ENABLED=
        previousFlag;
    }
  });

  async function externalFixture(status="cancelled",
    crmSyncStatus="completed"){

    const f=await fixture();

    const {bookingId}=require("./calendlyBookings");

    const inviteeId=
      "https://api.calendly.com/scheduled_events/fictional-event/invitees/fictional-invitee";

    const id=bookingId(inviteeId);

    await f.crm.store.create("bookings",id,{
      id,
      provider:"calendly",
      providerInviteeId:inviteeId,
      propertyId:"virginia",
      engagementId:f.lead.engagementId,
      status,
      crmSyncStatus
    });

    const row=await f.crm.store.get(
      "engagements",f.lead.engagementId
    );

    await f.crm.store.replace(
      "engagements",f.lead.engagementId,{
        ...row.value,
        stage:"TOUR_CANCELLED",
        history:[
          {stage:"TOUR_OFFERED"},
          {stage:"TOUR_CANCELLED"}
        ]
      },row.version
    );

    return {...f,id,inviteeId};
  }

  test("historical offers do not prevent archiving a closed inquiry",async()=>{

    const f=await externalFixture();

    const row=await f.crm.store.get(
      "engagements",f.lead.engagementId
    );

    await f.crm.store.replace(
      "engagements",f.lead.engagementId,{
        ...row.value,
        archivedAt:null
      },row.version
    );

    const next=await f.crm.store.get(
      "engagements",f.lead.engagementId
    );

    const result=await changeArchiveState(
      f.crm,f.lead.engagementId,{
        action:"archive",
        expectedVersion:next.version,
        confirmed:true,
        reason:"Closed external appointment"
      },{actor}
    );

    expect(result.archived).toBe(true);
  });

  test("deletion detaches a reconciled cancelled appointment",async()=>{

    const f=await externalFixture();

    const p=await f.preview();

    expect(p.blockers).toEqual([]);
    expect(p.executionEnabled).toBe(true);
    expect(p.retainedBookings).toHaveLength(1);

    const result=await f.remove(p);

    expect(result.deleted).toBe(true);
    expect(result.retainedBookingCount).toBe(1);

    expect(await f.crm.store.get(
      "contacts",f.lead.contactId
    )).toBeNull();

    expect(await f.crm.store.get(
      "engagements",f.lead.engagementId
    )).toBeNull();

    const booking=await f.crm.store.get(
      "bookings",f.id
    );

    expect(booking.value).toMatchObject({
      deletedProspectMarker:true,
      engagementId:null,
      status:"cancelled"
    });

    const {processBooking}=
      require("./calendlyBookings");

    const replay=await processBooking(
      f.crm,{
        type:"created",
        inviteeId:f.inviteeId,
        engagementId:f.lead.engagementId,
        email:f.input.email,
        propertyId:"virginia",
        startsAt:"2027-01-01T15:00:00Z",
        endsAt:"2027-01-01T15:30:00Z"
      }
    );

    expect(replay.status).toBe("duplicate");

    expect(await f.crm.store.get(
      "engagements",f.lead.engagementId
    )).toBeNull();
  });

  test.each([
    ["scheduled","completed"],
    ["cancelled","pending"],
    ["cancelled","requires-review"]
  ])("unresolved booking remains protected: %s %s",
    async(status,sync)=>{

      const f=await externalFixture(status,sync);

      const p=await f.preview();

      expect(p.executionEnabled).toBe(false);

      await expect(f.remove(p))
        .rejects.toHaveProperty("status",409);

      expect(await f.crm.store.get(
        "bookings",f.id
      )).not.toBeNull();
    }
  );

  test("release flag disabled retains historical safeguards",async()=>{

    const f=await externalFixture();

    delete process.env.PHASE26_COORDINATED_CLEANUP_ENABLED;

    expect((await f.preview()).executionEnabled)
      .toBe(false);
  });

  test("changed booking invalidates deletion preview",async()=>{

    const f=await externalFixture();

    const preview=await f.preview();

    const booking=await f.crm.store.get(
      "bookings",f.id
    );

    await f.crm.store.replace(
      "bookings",f.id,{
        ...booking.value,
        updatedAt:"2027-01-01T00:00:00Z"
      },booking.version
    );

    await expect(f.remove(preview))
      .rejects.toHaveProperty("status",409);

    expect(await f.crm.store.get(
      "contacts",f.lead.contactId
    )).not.toBeNull();
  });
});

describe("Phase26I private dependency cleanup",()=>{

  let previousFlag;

  beforeEach(()=>{
    previousFlag=
      process.env.PHASE26_COORDINATED_CLEANUP_ENABLED;

    process.env.PHASE26_COORDINATED_CLEANUP_ENABLED=
      "true";
  });

  afterEach(()=>{
    if(previousFlag===undefined){
      delete process.env.PHASE26_COORDINATED_CLEANUP_ENABLED;
    }else{
      process.env.PHASE26_COORDINATED_CLEANUP_ENABLED=
        previousFlag;
    }
  });

  async function changeState(f,action){

    const row=await f.crm.store.get(
      "engagements",f.lead.engagementId
    );

    return changeArchiveState(
      f.crm,f.lead.engagementId,{
        action,
        confirmed:true,
        expectedVersion:row.version,
        reason:"Coordinated cleanup acceptance"
      },{actor}
    );
  }

  test("archive and restore invalidate old links and sessions",async()=>{

    const f=await fixture();

    await changeState(f,"restore");

    const {
      issueReturnLink,
      exchangeReturnLink,
      getProspectContext
    }=require("./prospectIdentity");

    const issue=()=>issueReturnLink(
      f.crm.store,{
        contactId:f.lead.contactId,
        engagementId:f.lead.engagementId,
        email:f.input.email
      }
    );

    const first=await issue();

    const session=await exchangeReturnLink(
      f.crm.store,first.token
    );

    const unused=await issue();

    await changeState(f,"archive");
    await changeState(f,"restore");

    await expect(getProspectContext(
      f.crm.store,session.sessionToken
    )).rejects.toHaveProperty("status",403);

    await expect(exchangeReturnLink(
      f.crm.store,unused.token
    )).rejects.toHaveProperty("status",401);

    const fresh=await issue();

    expect((await exchangeReturnLink(
      f.crm.store,fresh.token
    )).sessionToken).toBeTruthy();
  });

  test("deletion removes private sessions and conversation records",async()=>{

    const f=await fixture();

    await changeState(f,"restore");

    const {
      issueReturnLink,
      exchangeReturnLink,
      getProspectContext
    }=require("./prospectIdentity");

    const {
      appendConversation
    }=require("./prospectConversation");

    const issued=await issueReturnLink(
      f.crm.store,{
        contactId:f.lead.contactId,
        engagementId:f.lead.engagementId,
        email:f.input.email
      }
    );

    const session=await exchangeReturnLink(
      f.crm.store,issued.token
    );

    const engagementRow=await f.crm.store.get(
      "engagements",f.lead.engagementId
    );

    await appendConversation(
      f.crm.store,
      f.lead.engagementId,
      null,[
        {role:"user",content:"Is the rental available?"},
        {role:"assistant",content:"I can help with availability."}
      ],{engagementRow}
    );

    await changeState(f,"archive");

    const preview=await f.preview();

    expect(preview.executionEnabled).toBe(true);

    expect(preview.counts.returnlinks).toBe(1);
    expect(preview.counts.prospectsessions).toBe(1);
    expect(preview.counts.prospectconversations).toBe(1);

    expect((await f.remove(preview)).deleted)
      .toBe(true);

    for(const collection of [
      "returnlinks",
      "prospectsessions",
      "prospectconversations"
    ]){
      expect(await f.crm.store.list(collection))
        .toHaveLength(0);
    }

    await expect(getProspectContext(
      f.crm.store,session.sessionToken
    )).rejects.toHaveProperty("status",401);
  });

  test("in-flight conversation cannot recreate deleted prospect history",async()=>{

    const f=await fixture();

    await changeState(f,"restore");

    const row=await f.crm.store.get(
      "engagements",f.lead.engagementId
    );

    await changeState(f,"archive");

    await f.remove(await f.preview());

    const {
      appendConversation
    }=require("./prospectConversation");

    await expect(appendConversation(
      f.crm.store,
      f.lead.engagementId,
      null,[
        {role:"user",content:"Hello"},
        {role:"assistant",content:"Welcome"}
      ],{engagementRow:row}
    )).rejects.toHaveProperty("status",409);

    expect(await f.crm.store.list(
      "prospectconversations"
    )).toHaveLength(0);
  });

  test("resolved non-delivered tasks can be removed",async()=>{

    const f=await fixture();

    await f.crm.store.create(
      "tasks","resolved-cleanup-task",{
        id:"resolved-cleanup-task",
        engagementId:f.lead.engagementId,
        recipientContactId:f.lead.contactId,
        status:"cancelled",
        delivery:{status:"not-sent"}
      }
    );

    const preview=await f.preview();

    expect(preview.executionEnabled).toBe(true);

    expect((await f.remove(preview)).deleted)
      .toBe(true);

    expect(await f.crm.store.list("tasks"))
      .toHaveLength(0);
  });

  test.each([
    {status:"pending-approval"},
    {status:"completed",delivery:{status:"sent"}},
    {status:"completed",delivery:{status:"sending"}}
  ])("unresolved delivery remains protected: %j",
    async patch=>{

      const f=await fixture();

      await f.crm.store.create(
        "tasks","protected-cleanup-task",{
          id:"protected-cleanup-task",
          engagementId:f.lead.engagementId,
          ...patch
        }
      );

      expect((await f.preview()).executionEnabled)
        .toBe(false);
    }
  );
});
