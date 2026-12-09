"use strict";

jest.mock("../crm/alternateContactIdentities",()=>({
  inspectContactIdentities:jest.fn(),
  manageContactIdentity:jest.fn()
}));

const service=require(
  "../crm/alternateContactIdentities"
);

const {
  identityActionsEnabled,
  matchIdentityPath,
  executeIdentityAction
}=require("./contactIdentityRoutes");

const actor="staff:accounts.google.com:123456789";

const engagementId="e_"+"a".repeat(40);
const contactId="c_"+"b".repeat(40);

const env={
  PHASE29_CONTACT_IDENTITIES_ENABLED:"true",
  PHASE26_ANGULAR_STAFF_ENABLED:"true"
};

const body={
  action:"add",
  type:"email",
  value:"fictional@example.test",
  purpose:"personal",
  confirmed:true,
  reason:"Fictional identity management",
  expectedVersion:"version-1"
};

function request(overrides={}){
  return {
    crm:{
      scope:"rental-staging",
      store:{}
    },
    env,
    contactId,
    actor,
    method:"POST",
    readBody:async()=>body,
    ...overrides
  };
}

beforeEach(()=>{
  jest.clearAllMocks();
});

test("requires both identity and Angular feature gates",()=>{
  expect(identityActionsEnabled(env)).toBe(true);

  expect(identityActionsEnabled({
    ...env,
    PHASE29_CONTACT_IDENTITIES_ENABLED:"false"
  })).toBe(false);

  expect(identityActionsEnabled({
    ...env,
    PHASE26_ANGULAR_STAFF_ENABLED:"false"
  })).toBe(false);
});

test("matches the private engagement identity route",()=>{
  expect(matchIdentityPath(
    "/api/staff/prospects/by-engagement/"+
    engagementId+"/identities"
  )).toEqual({engagementId});
});

test.each([
  "/api/prospects/identities",
  "/api/staff/prospects/by-engagement/invalid/identities",
  "/api/staff/prospects/by-engagement/"+
    engagementId+"/identities/extra"
])("rejects invalid route %s",pathname=>{
  expect(matchIdentityPath(pathname)).toBeNull();
});

test("disabled feature cannot access identity service",async()=>{
  await expect(executeIdentityAction(request({
    env:{}
  }))).rejects.toHaveProperty("status",404);

  expect(service.manageContactIdentity)
    .not.toHaveBeenCalled();
});

test("requires verified staff identity",async()=>{
  await expect(executeIdentityAction(request({
    actor:"prospect"
  }))).rejects.toHaveProperty("status",403);

  expect(service.manageContactIdentity)
    .not.toHaveBeenCalled();
});

test("rejects unsupported CRM scope",async()=>{
  await expect(executeIdentityAction(request({
    crm:{scope:"other",store:{}}
  }))).rejects.toHaveProperty("status",403);
});

test("GET delegates to identity inspection",async()=>{
  service.inspectContactIdentities
    .mockResolvedValue({contactId,identities:[]});

  const input=request({
    method:"GET",
    readBody:jest.fn()
  });

  expect(await executeIdentityAction(input))
    .toEqual({contactId,identities:[]});

  expect(service.inspectContactIdentities)
    .toHaveBeenCalledWith(
      input.crm,contactId,{actor}
    );

  expect(input.readBody)
    .not.toHaveBeenCalled();
});

test("allows fictional staging email addition",async()=>{
  service.manageContactIdentity
    .mockResolvedValue({updated:true});

  const input=request();

  expect(await executeIdentityAction(input))
    .toEqual({updated:true});

  expect(service.manageContactIdentity)
    .toHaveBeenCalledWith(
      input.crm,contactId,body,{actor}
    );
});

test("rejects non-fictional staging email addition",async()=>{
  await expect(executeIdentityAction(request({
    readBody:async()=>({
      ...body,
      value:"person@example.com"
    })
  }))).rejects.toHaveProperty("status",400);

  expect(service.manageContactIdentity)
    .not.toHaveBeenCalled();
});

test("rejects staging phone addition",async()=>{
  await expect(executeIdentityAction(request({
    readBody:async()=>({
      ...body,
      type:"phone",
      value:"3135550100"
    })
  }))).rejects.toHaveProperty("status",400);

  expect(service.manageContactIdentity)
    .not.toHaveBeenCalled();
});

test("allows guarded production phone addition",async()=>{
  const phoneBody={
    ...body,
    type:"phone",
    value:"3135550100"
  };

  const input=request({
    crm:{scope:"rental-live",store:{}},
    readBody:async()=>phoneBody
  });

  service.manageContactIdentity
    .mockResolvedValue({updated:true});

  expect(await executeIdentityAction(input))
    .toEqual({updated:true});

  expect(service.manageContactIdentity)
    .toHaveBeenCalledWith(
      input.crm,contactId,phoneBody,{actor}
    );
});

test("rejects unsupported HTTP methods",async()=>{
  await expect(executeIdentityAction(request({
    method:"DELETE"
  }))).rejects.toHaveProperty("status",405);

  expect(service.manageContactIdentity)
    .not.toHaveBeenCalled();
});

test("rejects privilege escalation fields",async()=>{
  await expect(executeIdentityAction(request({
    readBody:async()=>({
      ...body,
      authenticationEnabled:true
    })
  }))).rejects.toHaveProperty("status",400);

  expect(service.manageContactIdentity)
    .not.toHaveBeenCalled();
});
