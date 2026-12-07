"use strict";

const {MemoryStore}=require("./storage");

const {
  reserveAuthRequest,
  WINDOW_MS,
  GLOBAL_LIMIT
}=require("./prospectAuthLimiter");

const EMAIL="fictional@example.test";

function fixture(){
  return {
    scope:"rental-staging",
    store:new MemoryStore()
  };
}

test("permits three requests per email per hour",async()=>{
  const crm=fixture();

  for(let i=0;i<3;i++){
    expect(await reserveAuthRequest(
      crm,EMAIL,{now:1000}
    )).toEqual({allowed:true});
  }

  expect(await reserveAuthRequest(
    crm,EMAIL,{now:1000}
  )).toEqual({allowed:false});
});

test("rate limit resets after the window",async()=>{
  const crm=fixture();

  for(let i=0;i<3;i++){
    await reserveAuthRequest(
      crm,EMAIL,{now:1000}
    );
  }

  expect(await reserveAuthRequest(
    crm,EMAIL,{now:1000+WINDOW_MS}
  )).toEqual({allowed:true});
});

test("global ceiling applies across different emails",async()=>{
  const crm=fixture();

  for(let i=0;i<GLOBAL_LIMIT;i++){
    expect(await reserveAuthRequest(
      crm,"fictional"+i+"@example.test",{
        now:1000
      }
    )).toEqual({allowed:true});
  }

  expect(await reserveAuthRequest(
    crm,"additional@example.test",{
      now:1000
    }
  )).toEqual({allowed:false});
});

test("concurrent requests cannot exceed the email limit",async()=>{
  const crm=fixture();

  const results=await Promise.all(
    Array.from({length:12},()=>
      reserveAuthRequest(
        crm,EMAIL,{now:1000}
      )
    )
  );

  expect(results.filter(r=>r.allowed))
    .toHaveLength(3);
});

test("denied email requests do not consume global quota",async()=>{
  const crm=fixture();

  for(let i=0;i<3;i++){
    await reserveAuthRequest(
      crm,EMAIL,{now:1000}
    );
  }

  for(let i=0;i<10;i++){
    await reserveAuthRequest(
      crm,EMAIL,{now:1000}
    );
  }

  const records=await crm.store.list(
    "prospect-auth-limits"
  );

  expect(records).toHaveLength(2);

  expect(records.every(r=>r.count===3))
    .toBe(true);
});

test("rate limit records contain no raw email address",async()=>{
  const crm=fixture();

  await reserveAuthRequest(
    crm,EMAIL,{now:1000}
  );

  expect(JSON.stringify(
    await crm.store.list("prospect-auth-limits")
  )).not.toContain(EMAIL);
});

test("rejects invalid scope",async()=>{
  const crm=fixture();
  crm.scope="unapproved";

  await expect(reserveAuthRequest(
    crm,EMAIL
  )).rejects.toThrow();
});

test("rejects malformed email",async()=>{
  await expect(reserveAuthRequest(
    fixture(),"not-an-email"
  )).rejects.toThrow();
});

test("storage failure does not authorize requests",async()=>{
  const crm=fixture();

  crm.store.commit=async()=>{
    throw Error("Unavailable");
  };

  await expect(reserveAuthRequest(
    crm,EMAIL
  )).rejects.toThrow();
});
