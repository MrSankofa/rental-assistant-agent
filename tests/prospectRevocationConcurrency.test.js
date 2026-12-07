"use strict";

const crypto=require("crypto");

const {
  MemoryStore,
  StoreConflict
}=require("../src/crm/storage");

const {
  issueReturnLink,
  exchangeReturnLink,
  revokeSession,
  getProspectContext
}=require("../src/crm/prospectIdentity");

async function fixture(){

  const store=new MemoryStore();

  const contactId="c_"+"a".repeat(40);
  const engagementId="e_"+"b".repeat(40);
  const email="fictional@example.test";

  await store.create("contacts",contactId,{
    id:contactId,
    email,
    name:"Fictional Prospect"
  });

  await store.create(
    "engagements",engagementId,{
      id:engagementId,
      contactId,
      domain:"rental",
      targetId:"ziegler",
      stage:"CONTACT_CAPTURED"
    }
  );

  const link=await issueReturnLink(
    store,{contactId,engagementId,email}
  );

  const session=await exchangeReturnLink(
    store,link.token
  );

  const sessionId="ps_"+crypto
    .createHash("sha256")
    .update(session.sessionToken)
    .digest("hex");

  return {store,session,sessionId};

}

test("revocation retries after a concurrent session update",async()=>{

  const f=await fixture();

  const replace=f.store.replace.bind(f.store);

  let attempts=0;

  f.store.replace=async(...args)=>{

    attempts++;

    if(attempts===1){

      const row=await f.store.get(
        "prospectsessions",f.sessionId
      );

      await replace(
        "prospectsessions",
        f.sessionId,
        row.value,
        row.version
      );

      throw new StoreConflict();

    }

    return replace(...args);

  };

  await expect(revokeSession(
    f.store,f.session.sessionToken
  )).resolves.toBe(true);

  expect(attempts).toBe(2);

  await expect(getProspectContext(
    f.store,f.session.sessionToken
  )).rejects.toMatchObject({status:401});

});

test("unresolved conflicts cannot report successful revocation",async()=>{

  const f=await fixture();

  f.store.replace=jest.fn(async()=>{

    throw new StoreConflict();

  });

  await expect(revokeSession(
    f.store,f.session.sessionToken
  )).rejects.toMatchObject({status:503});

  expect(f.store.replace)
    .toHaveBeenCalledTimes(5);

});

test("repeated sign-out is idempotent",async()=>{

  const f=await fixture();

  expect(await revokeSession(
    f.store,f.session.sessionToken
  )).toBe(true);

  expect(await revokeSession(
    f.store,f.session.sessionToken
  )).toBe(true);

  await expect(getProspectContext(
    f.store,f.session.sessionToken
  )).rejects.toMatchObject({status:401});

});

test("concurrently removed session is safely treated as absent",async()=>{

  const f=await fixture();

  f.store.replace=async()=>{

    const row=await f.store.get(
      "prospectsessions",f.sessionId
    );

    await f.store.commit([{
      operation:"delete",
      collection:"prospectsessions",
      id:f.sessionId,
      expectedVersion:row.version
    }]);

    throw new StoreConflict();

  };

  expect(await revokeSession(
    f.store,f.session.sessionToken
  )).toBe(false);

  await expect(getProspectContext(
    f.store,f.session.sessionToken
  )).rejects.toMatchObject({status:401});

});
