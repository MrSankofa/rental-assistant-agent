"use strict";

jest.mock("./productionDeliveryGate",()=>({
  authorizeProductionEmail:jest.fn(
    ()=>({allowed:true})
  )
}));

const {
  MemoryStore
}=require("./storage");

const {
  reserveProductionEmail
}=require("./productionDeliveryOutbox");

const {
  authorizeProductionEmail
}=require("./productionDeliveryGate");

const contactId="c_"+"a".repeat(40);
const engagementId="e_"+"b".repeat(40);
const taskId="fictional-delivery-task";

const env={
  CRM_DATABASE:"rental-leads-prod",
  CRM_SCOPE:"rental-live"
};

async function fixture(){
  const store=new MemoryStore();

  store.databaseId="rental-leads-prod";

  const crm={
    scope:"rental-live",
    store
  };

  await store.create("contacts",contactId,{
    id:contactId,
    email:"original@example.test",
    consent:{
      recording:true,
      email:true
    }
  });

  await store.create("engagements",engagementId,{
    id:engagementId,
    contactId,
    domain:"rental",
    targetId:"virginia",
    stage:"CONTACT_CAPTURED"
  });

  await store.create("tasks",taskId,{
    id:taskId,
    engagementId,
    status:"ready-for-automatic-delivery",
    channel:"email",
    messagePurpose:"routine-rental-followup",
    draft:"Fictional delivery coordination test"
  });

  return {crm,store};
}

beforeEach(()=>{
  authorizeProductionEmail.mockReset();

  authorizeProductionEmail.mockReturnValue({
    allowed:true
  });
});

test("reservation atomically coordinates contact engagement and task",async()=>{
  const {crm,store}=await fixture();

  const contactBefore=await store.get(
    "contacts",contactId
  );

  const engagementBefore=await store.get(
    "engagements",engagementId
  );

  const result=await reserveProductionEmail(
    crm,taskId,{env}
  );

  expect(result.reserved).toBe(true);

  const contactAfter=await store.get(
    "contacts",contactId
  );

  const engagementAfter=await store.get(
    "engagements",engagementId
  );

  expect(contactAfter.value)
    .toEqual(contactBefore.value);

  expect(engagementAfter.value)
    .toEqual(engagementBefore.value);

  expect(contactAfter.version)
    .not.toBe(contactBefore.version);

  expect(engagementAfter.version)
    .not.toBe(engagementBefore.version);

  expect((await store.get(
    "tasks",taskId
  )).value.delivery.status)
    .toBe("reserved");
});

test("recipient correction prevents stale reservation",async()=>{
  const {crm,store}=await fixture();

  const originalCommit=store.commit.bind(store);

  store.commit=async writes=>{
    const current=await store.get(
      "contacts",contactId
    );

    await store.replace(
      "contacts",contactId,{
        ...current.value,
        email:"corrected@example.test",
        consent:{
          ...current.value.consent,
          email:false
        }
      },current.version
    );

    return originalCommit(writes);
  };

  expect(await reserveProductionEmail(
    crm,taskId,{env}
  )).toEqual({
    reserved:false,
    reason:"concurrent-claim"
  });

  expect((await store.get(
    "tasks",taskId
  )).value.status)
    .toBe("ready-for-automatic-delivery");

  expect((await store.get(
    "contacts",contactId
  )).value.email)
    .toBe("corrected@example.test");
});

test("concurrent engagement change prevents stale reservation",async()=>{
  const {crm,store}=await fixture();

  const originalCommit=store.commit.bind(store);

  store.commit=async writes=>{
    const current=await store.get(
      "engagements",engagementId
    );

    await store.replace(
      "engagements",engagementId,{
        ...current.value,
        archivedAt:new Date().toISOString()
      },current.version
    );

    return originalCommit(writes);
  };

  expect(await reserveProductionEmail(
    crm,taskId,{env}
  )).toEqual({
    reserved:false,
    reason:"concurrent-claim"
  });

  expect((await store.get(
    "tasks",taskId
  )).value.delivery)
    .toBeUndefined();
});

test("concurrent task cancellation is preserved",async()=>{
  const {crm,store}=await fixture();

  const originalCommit=store.commit.bind(store);

  store.commit=async writes=>{
    const current=await store.get(
      "tasks",taskId
    );

    await store.replace(
      "tasks",taskId,{
        ...current.value,
        status:"cancelled"
      },current.version
    );

    return originalCommit(writes);
  };

  expect(await reserveProductionEmail(
    crm,taskId,{env}
  )).toEqual({
    reserved:false,
    reason:"concurrent-claim"
  });

  expect((await store.get(
    "tasks",taskId
  )).value.status)
    .toBe("cancelled");
});

test("delivery policy rejection does not modify protected records",async()=>{
  const {crm,store}=await fixture();

  const before=await store.get(
    "contacts",contactId
  );

  authorizeProductionEmail.mockReturnValue({
    allowed:false,
    reason:"consent-not-established"
  });

  expect(await reserveProductionEmail(
    crm,taskId,{env}
  )).toEqual({
    reserved:false,
    reason:"consent-not-established"
  });

  expect(await store.get(
    "contacts",contactId
  )).toEqual(before);

  expect((await store.get(
    "tasks",taskId
  )).value.delivery)
    .toBeUndefined();
});
