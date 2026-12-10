"use strict";

const {CRM}=require("./workflows");
const {MemoryStore}=require("./storage");

const {
  issueReturnLink,
  exchangeReturnLink
}=require("./prospectIdentity");

const now=Date.parse(
  "2026-12-10T20:00:00Z"
);

const email="fictional-boundary@example.test";

async function fixture(boundary){

  const store=new MemoryStore();

  const crm=new CRM(
    store,"rental-staging"
  );

  const lead=await crm.intake({
    name:"Fictional Boundary Prospect",
    email,
    preferredChannel:"email",
    domain:"rental",
    targetId:"virginia",
    source:"fictional-test",
    consent:{
      recording:true,
      email:false,
      sms:false
    }
  },{origin:"staff"});

  if(boundary!==undefined){

    const row=await store.get(
      "contacts",lead.contactId
    );

    await store.replace(
      "contacts",lead.contactId,{
        ...row.value,
        authenticationNotBefore:boundary
      },row.version
    );
  }

  async function issue(options={}){

    return issueReturnLink(store,{
      contactId:lead.contactId,
      engagementId:lead.engagementId,
      email
    },{
      clock:()=>now+10000,
      ...options
    });
  }

  return {crm,store,lead,issue};
}

test("request preceding identity boundary cannot issue link",async()=>{

  const f=await fixture(
    new Date(now+1000).toISOString()
  );

  await expect(f.issue({
    requestCreatedAt:now
  })).rejects.toMatchObject({
    status:409
  });

  expect(await f.store.list(
    "returnlinks"
  )).toHaveLength(0);
});

test("request after identity boundary can issue link",async()=>{

  const f=await fixture(
    new Date(now+1000).toISOString()
  );

  const link=await f.issue({
    requestCreatedAt:now+2000
  });

  expect(link.token).toBeDefined();

  expect(await f.store.list(
    "returnlinks"
  )).toHaveLength(1);
});

test("equal timestamp is conservatively rejected",async()=>{

  const f=await fixture(
    new Date(now).toISOString()
  );

  await expect(f.issue({
    requestCreatedAt:now
  })).rejects.toMatchObject({
    status:409
  });
});

test("future request timestamp cannot issue authentication link",async()=>{

  const f=await fixture();

  await expect(f.issue({
    requestCreatedAt:now+20000
  })).rejects.toMatchObject({
    status:400
  });
});

test("malformed eligibility boundary fails closed",async()=>{

  const f=await fixture(
    "invalid-boundary"
  );

  await expect(f.issue({
    requestCreatedAt:now
  })).rejects.toMatchObject({
    status:409
  });

  expect(await f.store.list(
    "returnlinks"
  )).toHaveLength(0);
});

test("existing contacts without identity boundary remain compatible",async()=>{

  const f=await fixture();

  const link=await f.issue({
    requestCreatedAt:now
  });

  expect(link.token).toBeDefined();
});

test("ordinary trusted return-link creation remains compatible",async()=>{

  const f=await fixture(
    new Date(now).toISOString()
  );

  const link=await f.issue();

  const session=await exchangeReturnLink(
    f.store,link.token,{
      clock:()=>now+11000
    }
  );

  expect(session.sessionToken)
    .toBeDefined();
});

test("concurrent identity boundary update prevents link issuance",async()=>{

  const f=await fixture();

  const original=f.store.commit.bind(
    f.store
  );

  let injected=false;

  f.store.commit=async writes=>{

    if(!injected && writes.some(w=>
      w.collection==="returnlinks" &&
      w.operation==="create"
    )){
      injected=true;

      const row=await f.store.get(
        "contacts",f.lead.contactId
      );

      await f.store.replace(
        "contacts",f.lead.contactId,{
          ...row.value,
          authenticationNotBefore:
            new Date(now+5000).toISOString()
        },row.version
      );
    }

    return original(writes);
  };

  await expect(f.issue({
    requestCreatedAt:now
  })).rejects.toMatchObject({
    status:409
  });

  expect(injected).toBe(true);

  expect(await f.store.list(
    "returnlinks"
  )).toHaveLength(0);
});
