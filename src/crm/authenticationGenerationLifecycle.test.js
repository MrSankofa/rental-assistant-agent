"use strict";

const {
  MemoryStore,
  StoreConflict
}=require("./storage");

const {CRM}=require("./workflows");

const {
  readAuthenticationGeneration
}=require("./authenticationGeneration");

const {
  enqueueAuthRequest,
  claimAuthRequest,
  processAuthRequest
}=require("./prospectAuthRequests");

const {
  issueReturnLink,
  exchangeReturnLink
}=require("./prospectIdentity");

const scope="rental-staging";

const email="fictional@example.test";

const contactId="c_"+"a".repeat(40);
const engagementId="e_"+"b".repeat(40);

const now=Date.parse(
  "2026-12-11T17:00:00Z"
);

function workspace(enabled=true){

  const store=new MemoryStore({
    scope,
    dependencyCoordination:enabled,
    authenticationGenerationCoordination:enabled
  });

  return new CRM(store,scope);
}

async function fixture(){

  const crm=workspace();

  await crm.store.create(
    "contacts",contactId,{
      id:contactId,
      scope,
      name:"Fictional Authentication Prospect",
      email,
      phone:"",
      identityEpoch:"original-epoch"
    }
  );

  await crm.store.create(
    "engagements",engagementId,{
      id:engagementId,
      scope,
      contactId,
      domain:"rental",
      targetId:"virginia",
      stage:"CONTACT_CAPTURED"
    }
  );

  return crm;
}

async function enqueue(crm,value=email){

  const dispatched=[];

  const response=await enqueueAuthRequest(
    crm,{
      email:value,
      propertyId:"virginia"
    },{
      now,
      humanVerified:true,
      reserve:async()=>({allowed:true}),
      dispatch:async task=>
        dispatched.push(task)
    }
  );

  return {
    response,
    dispatched,
    requestId:
      dispatched[0]?.requestId
  };
}

async function rotate(crm){

  const contact=await crm.store.get(
    "contacts",contactId
  );

  await crm.store.replace(
    "contacts",contactId,{
      ...contact.value,
      identityEpoch:
        require("crypto")
          .randomBytes(20)
          .toString("hex")
    },contact.version
  );
}

async function issue(crm,provenance){

  return issueReturnLink(
    crm.store,{
      contactId,
      engagementId,
      email
    },{
      clock:()=>now+1000,
      requestCreatedAt:now,
      requestAuthenticationGeneration:
        provenance
    }
  );
}

test("queued request captures original generation",async()=>{

  const crm=await fixture();

  const expected=
    await readAuthenticationGeneration(
      crm,email
    );

  const request=await enqueue(crm);

  expect(request.response)
    .toEqual({accepted:true});

  expect(request.dispatched)
    .toEqual([
      {requestId:request.requestId}
    ]);

  const row=await crm.store.get(
    "prospect-auth-requests",
    request.requestId
  );

  expect(
    row.value.authenticationGeneration
  ).toEqual(expected);
});

test("unknown identities use the same opaque queue contract",async()=>{

  const crm=workspace();

  const request=await enqueue(crm);

  expect(request.response)
    .toEqual({accepted:true});

  const row=await crm.store.get(
    "prospect-auth-requests",
    request.requestId
  );

  expect(
    row.value.authenticationGeneration
  ).toEqual(
    await readAuthenticationGeneration(
      crm,email
    )
  );

  expect(
    row.value.authenticationGeneration.generation
  ).toBeNull();

  expect(request.dispatched)
    .toEqual([
      {requestId:request.requestId}
    ]);
});

test("generation capture does not read prospect records",async()=>{

  const crm=await fixture();

  const get=crm.store.get.bind(
    crm.store
  );

  const reads=[];

  crm.store.get=async(
    collection,id
  )=>{

    reads.push(collection);

    return get(collection,id);
  };

  const request=await enqueue(crm);

  expect(request.requestId)
    .toBeDefined();

  expect(reads).not.toContain(
    "contacts"
  );

  expect(reads).not.toContain(
    "contactidentities"
  );

  expect(reads).not.toContain(
    "engagements"
  );
});

test("generation change during enqueue prevents stale queue commit",async()=>{

  const crm=await fixture();

  const commit=
    crm.store.commit.bind(crm.store);

  let injected=false;

  crm.store.commit=async(
    writes,options
  )=>{

    if(!injected &&
       writes.some(write=>
         write.collection===
           "prospect-auth-requests" &&
         write.operation==="create"
       )){

      injected=true;

      await rotate(crm);
    }

    return commit(writes,options);
  };

  const request=await enqueue(crm);

  expect(injected).toBe(true);

  expect(request.response)
    .toEqual({accepted:true});

  expect(request.dispatched)
    .toHaveLength(0);

  expect(
    await crm.store.list(
      "prospect-auth-requests"
    )
  ).toHaveLength(0);
});

test("claim preserves provenance in memory but scrubs stored request",async()=>{

  const crm=await fixture();

  const request=await enqueue(crm);

  const generation=
    await readAuthenticationGeneration(
      crm,email
    );

  const claim=await claimAuthRequest(
    crm,request.requestId,{
      now:now+100
    }
  );

  expect(
    claim.requestAuthenticationGeneration
  ).toEqual(generation);

  const row=await crm.store.get(
    "prospect-auth-requests",
    request.requestId
  );

  expect(row.value.email)
    .toBeUndefined();

  expect(
    row.value.authenticationGeneration
  ).toBeUndefined();

  expect(row.value.status)
    .toBe("processing");
});

test("worker processing forwards original generation",async()=>{

  const crm=await fixture();

  const request=await enqueue(crm);

  const expected=
    await readAuthenticationGeneration(
      crm,email
    );

  const authenticate=jest.fn(
    async()=>({})
  );

  await processAuthRequest(
    crm,request.requestId,{
      clock:()=>now+100,
      authenticate
    }
  );

  expect(authenticate)
    .toHaveBeenCalledWith(
      {
        email,
        propertyId:"virginia"
      },
      expect.objectContaining({
        requestCreatedAt:now,
        requestAuthenticationGeneration:
          expected
      })
    );
});

test("fresh generation permits authentication issuance",async()=>{

  const crm=await fixture();

  const current=
    await readAuthenticationGeneration(
      crm,email
    );

  const link=await issue(
    crm,current
  );

  expect(link.token)
    .toEqual(expect.any(String));

  const session=
    await exchangeReturnLink(
      crm.store,link.token,{
        clock:()=>now+2000
      }
    );

  expect(session.sessionToken)
    .toEqual(expect.any(String));
});

test("old generation cannot issue link even when timestamp passes",async()=>{

  const crm=await fixture();

  const previous=
    await readAuthenticationGeneration(
      crm,email
    );

  await rotate(crm);

  await expect(
    issue(crm,previous)
  ).rejects.toHaveProperty(
    "status",409
  );

  expect(
    await crm.store.list("returnlinks")
  ).toHaveLength(0);
});

test("generation cannot be omitted for coordinated queued issuance",async()=>{

  const crm=await fixture();

  await expect(
    issue(crm,undefined)
  ).rejects.toHaveProperty(
    "status",409
  );

  expect(
    await crm.store.list("returnlinks")
  ).toHaveLength(0);
});

test("another identity generation cannot authorize issuance",async()=>{

  const crm=await fixture();

  const unrelated=
    await readAuthenticationGeneration(
      crm,"different@example.test"
    );

  await expect(
    issue(crm,unrelated)
  ).rejects.toHaveProperty(
    "status",409
  );
});

test("generation change during link commit rejects issuance atomically",async()=>{

  const crm=await fixture();

  const previous=
    await readAuthenticationGeneration(
      crm,email
    );

  const commit=
    crm.store.commit.bind(crm.store);

  let injected=false;

  crm.store.commit=async(
    writes,options
  )=>{

    if(!injected &&
       writes.some(write=>
         write.collection==="returnlinks" &&
         write.operation==="create"
       )){

      injected=true;

      await rotate(crm);
    }

    return commit(writes,options);
  };

  await expect(
    issue(crm,previous)
  ).rejects.toHaveProperty(
    "status",409
  );

  expect(injected)
    .toBe(true);

  expect(
    await crm.store.list("returnlinks")
  ).toHaveLength(0);
});

test("generation guard does not rotate generation during issuance",async()=>{

  const crm=await fixture();

  const before=
    await readAuthenticationGeneration(
      crm,email
    );

  await issue(crm,before);

  expect(
    await readAuthenticationGeneration(
      crm,email
    )
  ).toEqual(before);
});

test("legacy queue behavior remains unchanged with coordination disabled",async()=>{

  const crm=workspace(false);

  const request=await enqueue(crm);

  const row=await crm.store.get(
    "prospect-auth-requests",
    request.requestId
  );

  expect(
    row.value.authenticationGeneration
  ).toBeUndefined();
});

test("atomic version assertion preserves metadata version",async()=>{

  const crm=await fixture();

  const current=
    await readAuthenticationGeneration(
      crm,email
    );

  await crm.store.commit([
    {
      operation:"create",
      collection:"tasks",
      id:"fictional-task",
      value:{id:"fictional-task"}
    }
  ],{
    authenticationGenerationGuard:{
      email,
      expected:current
    }
  });

  expect(
    await readAuthenticationGeneration(
      crm,email
    )
  ).toEqual(current);
});

test("stale atomic generation guard rejects unrelated write",async()=>{

  const crm=await fixture();

  const previous=
    await readAuthenticationGeneration(
      crm,email
    );

  await rotate(crm);

  await expect(
    crm.store.commit([
      {
        operation:"create",
        collection:"tasks",
        id:"fictional-task",
        value:{id:"fictional-task"}
      }
    ],{
      authenticationGenerationGuard:{
        email,
        expected:previous
      }
    })
  ).rejects.toBeInstanceOf(
    StoreConflict
  );

  expect(
    await crm.store.get(
      "tasks","fictional-task"
    )
  ).toBeNull();
});

test("legacy pending requests cannot bypass enabled generation enforcement",async()=>{

  const crm=workspace(false);

  const request=await enqueue(crm);

  crm.store.authenticationGenerationCoordination=true;

  crm.store.dependencyCoordination=true;

  const authenticate=jest.fn();

  await processAuthRequest(
    crm,request.requestId,{
      clock:()=>now+100,
      authenticate
    }
  );

  expect(authenticate)
    .not.toHaveBeenCalled();
});
