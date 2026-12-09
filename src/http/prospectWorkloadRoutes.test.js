"use strict";

jest.mock("../crm/contactResolution",()=>({
  inspectContactResolution:jest.fn(),
  resolveContactWork:jest.fn(),
  returnDeferredProspect:jest.fn()
}));

const service=require("../crm/contactResolution");

const {
  workloadActionsEnabled,
  matchWorkloadPath,
  executeWorkloadAction
}=require("./prospectWorkloadRoutes");

const actor="staff:accounts.google.com:123456789";
const engagementId="e_"+"a".repeat(40);

const env={
  PHASE29_WORKLOAD_ACTIONS_ENABLED:"true",
  PHASE26_ANGULAR_STAFF_ENABLED:"true"
};

const crm={scope:"rental-staging"};

const base="/api/staff/prospects/by-engagement/"+
  engagementId;

function request(overrides={}){
  return {
    crm,
    env,
    actor,
    method:"GET",
    path:matchWorkloadPath(
      base+"/contact-resolution"
    ),
    readBody:jest.fn(async()=>({
      confirmed:true
    })),
    ...overrides
  };
}

beforeEach(()=>{
  jest.clearAllMocks();
});

test("requires both workload and Angular flags",()=>{
  expect(workloadActionsEnabled(env)).toBe(true);

  expect(workloadActionsEnabled({
    ...env,
    PHASE29_WORKLOAD_ACTIONS_ENABLED:"false"
  })).toBe(false);

  expect(workloadActionsEnabled({
    ...env,
    PHASE26_ANGULAR_STAFF_ENABLED:"false"
  })).toBe(false);
});

test("recognizes exact private inspection route",()=>{
  expect(matchWorkloadPath(
    base+"/contact-resolution"
  )).toEqual({
    engagementId,
    operation:"contact-resolution"
  });
});

test("recognizes exact early return route",()=>{
  expect(matchWorkloadPath(
    base+"/return-deferred"
  )).toEqual({
    engagementId,
    operation:"return-deferred"
  });
});

test.each([
  "/api/prospects/contact-resolution",
  "/api/staff/prospects/by-engagement/invalid/contact-resolution",
  base+"/contact-resolution/extra",
  base+"/unrecognized"
])("rejects unsupported path: %s",pathname=>{
  expect(matchWorkloadPath(pathname)).toBeNull();
});

test("disabled route does not access service",async()=>{
  await expect(executeWorkloadAction(request({
    env:{}
  }))).rejects.toHaveProperty("status",404);

  expect(service.inspectContactResolution)
    .not.toHaveBeenCalled();
});

test("rejects unverified staff identity",async()=>{
  await expect(executeWorkloadAction(request({
    actor:"staff"
  }))).rejects.toHaveProperty("status",403);

  expect(service.inspectContactResolution)
    .not.toHaveBeenCalled();
});

test("GET delegates to contact inspection",async()=>{
  service.inspectContactResolution
    .mockResolvedValue({engagementId,tasks:[]});

  const input=request();

  expect(await executeWorkloadAction(input))
    .toEqual({engagementId,tasks:[]});

  expect(service.inspectContactResolution)
    .toHaveBeenCalledWith(
      crm,engagementId,{actor}
    );

  expect(input.readBody)
    .not.toHaveBeenCalled();
});

test("POST delegates to atomic contact resolution",async()=>{
  const body={
    action:"complete",
    disposition:"defer",
    confirmed:true
  };

  const readBody=jest.fn(async()=>body);

  service.resolveContactWork
    .mockResolvedValue({
      engagementId,
      disposition:"defer"
    });

  expect(await executeWorkloadAction(request({
    method:"POST",
    readBody
  }))).toMatchObject({
    disposition:"defer"
  });

  expect(service.resolveContactWork)
    .toHaveBeenCalledWith(
      crm,engagementId,body,{actor}
    );
});

test("POST delegates to early return",async()=>{
  const body={
    confirmed:true,
    reason:"Prospect responded"
  };

  service.returnDeferredProspect
    .mockResolvedValue({
      engagementId,
      disposition:"active"
    });

  expect(await executeWorkloadAction(request({
    path:matchWorkloadPath(
      base+"/return-deferred"
    ),
    method:"POST",
    readBody:async()=>body
  }))).toMatchObject({
    disposition:"active"
  });

  expect(service.returnDeferredProspect)
    .toHaveBeenCalledWith(
      crm,engagementId,body,{actor}
    );
});

test("GET cannot execute early return",async()=>{
  await expect(executeWorkloadAction(request({
    path:matchWorkloadPath(
      base+"/return-deferred"
    )
  }))).rejects.toHaveProperty("status",405);

  expect(service.returnDeferredProspect)
    .not.toHaveBeenCalled();
});

test("unsupported method cannot mutate records",async()=>{
  await expect(executeWorkloadAction(request({
    method:"DELETE"
  }))).rejects.toHaveProperty("status",405);

  expect(service.resolveContactWork)
    .not.toHaveBeenCalled();
});
