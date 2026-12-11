"use strict";

jest.mock("../crm/flexibleWorkload",()=>({
  inspectFlexibleDisposition:jest.fn(),
  deferProspect:jest.fn(),
  returnFlexibleProspect:jest.fn()
}));

const service=require(
  "../crm/flexibleWorkload"
);

const {
  matchWorkloadPath,
  executeWorkloadAction
}=require("./prospectWorkloadRoutes");

const actor=
  "staff:accounts.google.com:123456789";

const engagementId=
  "e_"+"a".repeat(40);

const env={
  PHASE29_WORKLOAD_ACTIONS_ENABLED:"true",
  PHASE26_ANGULAR_STAFF_ENABLED:"true"
};

const crm={
  scope:"rental-staging"
};

const base=
  "/api/staff/prospects/by-engagement/"+
  engagementId;

function request(overrides={}){

  return {
    crm,
    env,
    actor,
    method:"GET",
    path:matchWorkloadPath(
      base+"/workload"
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

test.each([
  "workload",
  "workload-return"
])("recognizes exact private operation %s",operation=>{

  expect(matchWorkloadPath(
    base+"/"+operation
  )).toEqual({
    engagementId,
    operation
  });
});

test.each([
  "/api/prospects/workload",
  base+"/workload/extra",
  base+"/workload-return/extra",
  "/api/staff/prospects/by-engagement/invalid/workload"
])("rejects unsupported workload path %s",path=>{

  expect(matchWorkloadPath(path))
    .toBeNull();
});

test("GET returns workload inspection without reading body",async()=>{

  service.inspectFlexibleDisposition
    .mockResolvedValue({
      engagementId,
      stage:"TOUR_COMPLETED",
      canDefer:true,
      tasks:[],
      restrictions:[]
    });

  const input=request();

  expect(await executeWorkloadAction(input))
    .toMatchObject({
      engagementId,
      canDefer:true
    });

  expect(service.inspectFlexibleDisposition)
    .toHaveBeenCalledWith(
      crm,engagementId,{actor}
    );

  expect(input.readBody)
    .not.toHaveBeenCalled();
});

test("POST delegates exact versioned deferral request",async()=>{

  const body={
    expectedVersion:"engagement-version",
    confirmed:true,
    reason:"Prospect requested more time",
    deferredUntil:"2027-01-10T14:00:00Z",
    tasks:[{
      id:"fictional-task",
      expectedVersion:"task-version"
    }]
  };

  service.deferProspect.mockResolvedValue({
    engagementId,
    stage:"TOUR_COMPLETED",
    disposition:"deferred"
  });

  expect(await executeWorkloadAction(request({
    method:"POST",
    readBody:async()=>body
  }))).toMatchObject({
    disposition:"deferred",
    stage:"TOUR_COMPLETED"
  });

  expect(service.deferProspect)
    .toHaveBeenCalledWith(
      crm,engagementId,body,{actor}
    );
});

test("POST delegates generalized early return",async()=>{

  const body={
    expectedVersion:"engagement-version",
    reason:"Prospect contacted landlord",
    confirmed:true
  };

  service.returnFlexibleProspect
    .mockResolvedValue({
      engagementId,
      stage:"TOUR_COMPLETED",
      disposition:"active"
    });

  expect(await executeWorkloadAction(request({
    path:matchWorkloadPath(
      base+"/workload-return"
    ),
    method:"POST",
    readBody:async()=>body
  }))).toMatchObject({
    disposition:"active",
    stage:"TOUR_COMPLETED"
  });

  expect(service.returnFlexibleProspect)
    .toHaveBeenCalledWith(
      crm,engagementId,body,{actor}
    );
});

test("GET cannot execute workload return",async()=>{

  const input=request({
    path:matchWorkloadPath(
      base+"/workload-return"
    )
  });

  await expect(
    executeWorkloadAction(input)
  ).rejects.toHaveProperty(
    "status",405
  );

  expect(service.returnFlexibleProspect)
    .not.toHaveBeenCalled();

  expect(input.readBody)
    .not.toHaveBeenCalled();
});

test.each([
  "PUT","PATCH","DELETE"
])("unsupported method %s cannot mutate workload",
async method=>{

  const input=request({method});

  await expect(
    executeWorkloadAction(input)
  ).rejects.toHaveProperty(
    "status",405
  );

  expect(service.deferProspect)
    .not.toHaveBeenCalled();

  expect(service.returnFlexibleProspect)
    .not.toHaveBeenCalled();

  expect(input.readBody)
    .not.toHaveBeenCalled();
});

test.each([
  {
    PHASE29_WORKLOAD_ACTIONS_ENABLED:"false"
  },
  {
    PHASE26_ANGULAR_STAFF_ENABLED:"false"
  }
])("disabled feature rejects workload access %j",
async flags=>{

  const input=request({
    env:{...env,...flags},
    method:"POST"
  });

  await expect(
    executeWorkloadAction(input)
  ).rejects.toHaveProperty(
    "status",404
  );

  expect(service.deferProspect)
    .not.toHaveBeenCalled();

  expect(input.readBody)
    .not.toHaveBeenCalled();
});

test("unverified actor cannot inspect or change workload",async()=>{

  const input=request({
    actor:"staff",
    method:"POST"
  });

  await expect(
    executeWorkloadAction(input)
  ).rejects.toHaveProperty(
    "status",403
  );

  expect(service.deferProspect)
    .not.toHaveBeenCalled();

  expect(input.readBody)
    .not.toHaveBeenCalled();
});

test("invalid engagement cannot reach workload service",async()=>{

  await expect(executeWorkloadAction(request({
    path:{
      engagementId:"invalid",
      operation:"workload"
    }
  }))).rejects.toHaveProperty(
    "status",404
  );

  expect(service.inspectFlexibleDisposition)
    .not.toHaveBeenCalled();
});

test("service conflict is not converted into success",async()=>{

  service.deferProspect.mockRejectedValue(
    Object.assign(
      Error("Prospect changed; refresh"),
      {status:409}
    )
  );

  await expect(executeWorkloadAction(request({
    method:"POST"
  }))).rejects.toHaveProperty(
    "status",409
  );
});
