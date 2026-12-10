"use strict";

const {
  MemoryStore
}=require("./storage");

const {
  COLLECTION,
  REQUEST_TTL_MS,
  enqueueAuthRequest,
  claimAuthRequest,
  finishAuthRequest,
  processAuthRequest
}=require("./prospectAuthRequests");

const now=Date.parse(
  "2026-12-07T01:25:00Z"
);

const request={
  email:"fictional@example.test",
  propertyId:"virginia"
};

async function fixture(){
  const crm={
    scope:"rental-staging",
    store:new MemoryStore()
  };

  const dispatch=jest.fn(
    async()=>{}
  );

  const reserve=jest.fn(
    async()=>({allowed:true})
  );

  async function enqueue(
    input=request,options={}
  ){
    return enqueueAuthRequest(
      crm,input,{
        now,
        humanVerified:true,
        dispatch,
        reserve,
        ...options
      }
    );
  }

  async function create(){
    await enqueue();

    return dispatch.mock.calls[0][0]
      .requestId;
  }

  return {
    crm,dispatch,reserve,enqueue,create
  };
}

test("public submission does not perform contact identity lookup",async()=>{
  const f=await fixture();

  f.crm.store.get=jest.fn(
    async()=>{
      throw Error("Unexpected identity lookup");
    }
  );

  expect(await f.enqueue())
    .toEqual({accepted:true});

  expect(f.crm.store.get)
    .not.toHaveBeenCalled();

  expect(f.dispatch)
    .toHaveBeenCalledTimes(1);
});

test("known and unknown emails follow identical dispatch contract",async()=>{
  const f=await fixture();

  expect(await f.enqueue())
    .toEqual({accepted:true});

  expect(await f.enqueue({
    ...request,
    email:"unknown@example.test"
  })).toEqual({accepted:true});

  expect(f.dispatch)
    .toHaveBeenCalledTimes(2);

  for(const [payload] of
    f.dispatch.mock.calls){

    expect(Object.keys(payload))
      .toEqual(["requestId"]);

    expect(payload.requestId)
      .toMatch(/^par_[a-f0-9]{64}$/);
  }
});

test("human verification is required before queueing",async()=>{
  const f=await fixture();

  await f.enqueue(request,{
    humanVerified:false
  });

  expect(f.reserve)
    .not.toHaveBeenCalled();

  expect(f.dispatch)
    .not.toHaveBeenCalled();
});

test("distributed rate limit prevents request creation",async()=>{
  const f=await fixture();

  f.reserve.mockResolvedValue({
    allowed:false
  });

  expect(await f.enqueue())
    .toEqual({accepted:true});

  expect(await f.crm.store.list(
    COLLECTION
  )).toEqual([]);
});

test("provider dispatch receives no email or authentication token",async()=>{
  const f=await fixture();

  await f.enqueue();

  const payload=JSON.stringify(
    f.dispatch.mock.calls
  );

  expect(payload)
    .not.toContain(request.email);

  expect(payload)
    .not.toContain("token");
});

test("concurrent workers cannot claim the same request",async()=>{
  const f=await fixture();

  const id=await f.create();

  const claims=await Promise.all([
    claimAuthRequest(
      f.crm,id,{now}
    ),
    claimAuthRequest(
      f.crm,id,{now}
    )
  ]);

  expect(claims.filter(Boolean))
    .toHaveLength(1);
});

test("claimed request immediately removes durable recipient identity",async()=>{
  const f=await fixture();

  const id=await f.create();

  const claim=await claimAuthRequest(
    f.crm,id,{now}
  );

  expect(claim.request.email)
    .toBe(request.email);

  const stored=await f.crm.store.get(
    COLLECTION,id
  );

  expect(stored.value.status)
    .toBe("processing");

  expect(JSON.stringify(stored.value))
    .not.toContain(request.email);
});

test("expired request cannot issue authentication email",async()=>{
  const f=await fixture();

  const id=await f.create();

  const authenticate=jest.fn();

  const result=await processAuthRequest(
    f.crm,id,{
      clock:()=>now+REQUEST_TTL_MS+1,
      authenticate
    }
  );

  expect(result.status)
    .toBe("unchanged");

  expect(authenticate)
    .not.toHaveBeenCalled();

  const row=await f.crm.store.get(
    COLLECTION,id
  );

  expect(row.value.status)
    .toBe("expired");

  expect(JSON.stringify(row.value))
    .not.toContain(request.email);
});

test("duplicate task delivery cannot send another authentication email",async()=>{
  const f=await fixture();

  const id=await f.create();

  const authenticate=jest.fn(
    async()=>{}
  );

  const options={
    clock:()=>now,
    authenticate
  };

  expect((await processAuthRequest(
    f.crm,id,options
  )).status).toBe("processed");

  expect((await processAuthRequest(
    f.crm,id,options
  )).status).toBe("unchanged");

  expect(authenticate)
    .toHaveBeenCalledTimes(1);
});

test("ambiguous delivery outcome does not automatically retry email",async()=>{
  const f=await fixture();

  const id=await f.create();

  const authenticate=jest.fn(
    async()=>{
      throw Error("Fictional delivery timeout");
    }
  );

  const options={
    clock:()=>now,
    authenticate
  };

  expect((await processAuthRequest(
    f.crm,id,options
  )).status).toBe("delivery-uncertain");

  expect((await processAuthRequest(
    f.crm,id,options
  )).status).toBe("unchanged");

  expect(authenticate)
    .toHaveBeenCalledTimes(1);
});

test("incorrect claim cannot complete request",async()=>{
  const f=await fixture();

  const id=await f.create();

  await claimAuthRequest(
    f.crm,id,{now}
  );

  expect(await finishAuthRequest(
    f.crm,id,
    "pac_"+"a".repeat(48),{now}
  )).toBe(false);
});

test("queue outage does not disclose authentication identity outcome",async()=>{
  const f=await fixture();

  f.dispatch.mockRejectedValue(
    Error("Fictional queue outage")
  );

  expect(await f.enqueue())
    .toEqual({accepted:true});
});

test("invalid request reference is rejected",async()=>{
  const f=await fixture();

  await expect(claimAuthRequest(
    f.crm,"invalid",{now}
  )).rejects.toMatchObject({
    status:400
  });
});

test("claimed request preserves original creation timestamp",async()=>{

  const f=await fixture();

  const id=await f.create();

  const claim=await claimAuthRequest(
    f.crm,id,{
      now:now+2000
    }
  );

  expect(claim.requestCreatedAt)
    .toBe(now);
});

test("worker forwards original request time rather than processing time",async()=>{

  const f=await fixture();

  const id=await f.create();

  const authenticate=jest.fn(
    async()=>{}
  );

  await processAuthRequest(
    f.crm,id,{
      clock:()=>now+5000,
      authenticate
    }
  );

  expect(authenticate)
    .toHaveBeenCalledWith(
      request,{
        now:now+5000,
        requestCreatedAt:now
      }
    );
});
