"use strict";

const {
  buildOperationalBriefing,
  operationalBriefingEnabled,
  localDay,
  duePriority
}=require("./landlordOperationalBriefing");

const now=new Date(
  "2026-12-07T01:15:00Z"
);

const id="e_"+"a".repeat(40);

const bookingId="b_"+"b".repeat(40);

const manualId="mb_"+"c".repeat(32);

const prospect={
  id,
  property:"virginia",
  stage:"CONTACT_CAPTURED",
  contact:{
    name:"Fictional Prospect",
    email:"fictional@example.test",
    phone:"5550100"
  }
};

function fixture(overrides={}){
  return {
    pipeline:[prospect],
    tasks:[],
    appointmentWorkspace:{
      coverage:"complete",
      observedAt:now.toISOString(),
      appointments:[]
    },
    ...overrides
  };
}

function build(overrides={}){
  return buildOperationalBriefing(
    fixture(overrides),{now}
  );
}

test("uses Detroit date rather than UTC date",()=>{
  expect(localDay(now)).toBe("2026-12-06");
});

test("identifies actual overdue tasks",()=>{
  expect(duePriority(
    "2026-12-07T00:00:00Z",now
  )).toBe("overdue");
});

test("identifies tasks due later on the Detroit local day",()=>{
  expect(duePriority(
    "2026-12-07T04:00:00Z",now
  )).toBe("today");
});

test("new prospect generates suggested review",()=>{
  const result=build();

  expect(result.actions).toHaveLength(1);

  expect(result.actions[0]).toMatchObject({
    engagementId:id,
    title:"Review new rental inquiry",
    source:"crm-stage"
  });
});

test("existing task prevents duplicate stage-derived guidance",()=>{
  const result=build({
    tasks:[{
      id:"fictional-task",
      engagementId:id,
      status:"pending-approval",
      summary:"Review draft response",
      dueAt:"2026-12-07T00:00:00Z"
    }]
  });

  expect(result.actions).toHaveLength(1);

  expect(result.actions[0]).toMatchObject({
    priority:"overdue",
    source:"crm-task"
  });
});

test("terminal prospect is not an active action item",()=>{
  const result=build({
    pipeline:[{
      ...prospect,
      stage:"WITHDRAWN"
    }]
  });

  expect(result.counts.activeProspects).toBe(0);
  expect(result.actions).toEqual([]);
});

test("completed task does not create outstanding action",()=>{
  const result=build({
    tasks:[{
      id:"fictional-completed-task",
      engagementId:id,
      status:"completed",
      summary:"Completed task"
    }]
  });

  expect(result.actions).toHaveLength(1);

  expect(result.actions[0].source)
    .toBe("crm-stage");
});

test("application review is guidance not automatic approval",()=>{
  const result=build({
    pipeline:[{
      ...prospect,
      stage:"UNDER_LANDLORD_REVIEW"
    }]
  });

  expect(result.actions[0].title)
    .toBe("Review rental application");

  expect(result.automatedDelivery)
    .toBe(false);
});

function appointment(overrides={}){
  return {
    bookingId,
    propertyId:"virginia",
    displayName:"Fictional Appointment",
    engagementId:null,
    startsAt:"2026-12-07T03:00:00Z",
    endsAt:"2026-12-07T03:30:00Z",
    status:"upcoming",
    source:"calendly-provider",
    providerFresh:true,
    reviewReasons:[],
    ...overrides
  };
}

function withAppointments(
  appointments,coverage="complete"
){
  return build({
    pipeline:[],
    appointmentWorkspace:{
      coverage,
      observedAt:now.toISOString(),
      appointments
    }
  });
}

test("counts appointments on the actual Detroit local day",()=>{
  const result=withAppointments([
    appointment()
  ]);

  expect(result.counts.appointmentsToday)
    .toBe(1);
});

test("unavailable provider coverage is not zero appointments",()=>{
  const result=withAppointments(
    [],"unavailable"
  );

  expect(result.counts.appointmentsToday)
    .toBeNull();
});

test("stale provider coverage does not assert upcoming total",()=>{
  const result=withAppointments([
    appointment({providerFresh:false})
  ],"stale");

  expect(result.counts.appointmentsToday)
    .toBeNull();
});

test("manual appointments remain countable without provider coverage",()=>{
  const result=withAppointments([
    appointment({
      bookingId:manualId,
      source:"manual",
      providerFresh:null
    })
  ],"unavailable");

  expect(result.counts.manualAppointmentsToday)
    .toBe(1);
});

test("pending association is system processing not another approval task",()=>{
  const result=withAppointments([
    appointment({
      associationCommandStatus:"pending",
      associationRequestedAt:now.toISOString(),
      reviewReasons:["association-pending"]
    })
  ]);

  expect(result.counts.processing).toBe(1);
  expect(result.counts.actionItems).toBe(0);
});

test("pending association preserves distinct unresolved discrepancy",()=>{
  const result=withAppointments([
    appointment({
      associationCommandStatus:"pending",
      reviewReasons:[
        "association-pending",
        "confirm-appointment-purpose"
      ]
    })
  ]);

  expect(result.counts.processing).toBe(1);
  expect(result.counts.actionItems).toBe(1);
});

test("multiple appointment review reasons create one action item",()=>{
  const result=withAppointments([
    appointment({
      reviewReasons:[
        "confirm-appointment-purpose",
        "associate-prospect"
      ]
    })
  ]);

  expect(result.actions).toHaveLength(1);
  expect(result.actions[0].priority).toBe("today");
});

test("stale appointment requests verification rather than outcome assertion",()=>{
  const result=withAppointments([
    appointment({
      providerFresh:false,
      status:"elapsed",
      reviewReasons:["record-tour-outcome"]
    })
  ],"stale");

  expect(result.actions[0].title)
    .toBe("Verify appointment information");
});

test("elapsed verified appointment requests actual outcome",()=>{
  const result=withAppointments([
    appointment({
      status:"elapsed",
      reviewReasons:["record-tour-outcome"]
    })
  ]);

  expect(result.actions[0]).toMatchObject({
    title:"Record actual tour outcome",
    kind:"tour-outcome"
  });
});

test("failed association becomes another review item",()=>{
  const result=withAppointments([
    appointment({
      associationCommandStatus:"requires-review",
      reviewReasons:[
        "review-association-command"
      ]
    })
  ]);

  expect(result.actions[0].title)
    .toBe("Review unsuccessful association request");

  expect(result.processing).toEqual([]);
});

test("briefing excludes raw contact email and telephone",()=>{
  const result=build();

  expect(JSON.stringify(result))
    .not.toMatch(
      /fictional@example.test|5550100/
    );
});

test("overdue tasks sort before other action items",()=>{
  const result=build({
    tasks:[
      {
        id:"task-future",
        engagementId:id,
        status:"pending-approval",
        summary:"Future review",
        dueAt:"2026-12-09T20:00:00Z"
      },
      {
        id:"task-overdue",
        engagementId:id,
        status:"pending-approval",
        summary:"Overdue review",
        dueAt:"2026-12-06T20:00:00Z"
      }
    ]
  });

  expect(result.actions[0].priority)
    .toBe("overdue");
});

test("public service cannot enable operational briefing",()=>{
  expect(operationalBriefingEnabled(
    {
      scope:"rental-live",
      store:{databaseId:"rental-leads-prod"}
    },{
      K_SERVICE:"rental-assistant-live-candidate",
      PHASE28_OPERATIONAL_BRIEFING_ENABLED:"true",
      PHASE28_OPERATIONAL_BRIEFING_LIVE_ENABLED:"true"
    }
  )).toBe(false);
});

test("stale provider inventory creates operational warning",()=>{
  const result=withAppointments(
    [],"stale"
  );

  expect(result.alerts).toEqual([
    expect.objectContaining({
      id:"provider-coverage",
      severity:"warning"
    })
  ]);

  expect(result.counts.appointmentsToday)
    .toBeNull();
});

test("recent approved association does not create delay warning",()=>{
  const result=withAppointments([
    appointment({
      associationCommandStatus:"pending",
      associationRequestedAt:new Date(
        now.getTime()-20*60000
      ).toISOString(),
      reviewReasons:["association-pending"]
    })
  ]);

  expect(result.alerts).toEqual([]);

  expect(result.processing[0].waitingMinutes)
    .toBe(20);
});

test("association waiting longer than normal worker interval warns landlord",()=>{
  const result=withAppointments([
    appointment({
      associationCommandStatus:"pending",
      associationRequestedAt:new Date(
        now.getTime()-80*60000
      ).toISOString(),
      reviewReasons:["association-pending"]
    })
  ]);

  expect(result.alerts[0]).toMatchObject({
    severity:"warning",
    bookingId
  });

  expect(result.counts.processing)
    .toBe(1);

  expect(result.counts.actionItems)
    .toBe(0);
});

test("association waiting two hours becomes urgent operational alert",()=>{
  const result=withAppointments([
    appointment({
      associationCommandStatus:"pending",
      associationRequestedAt:new Date(
        now.getTime()-120*60000
      ).toISOString(),
      reviewReasons:["association-pending"]
    })
  ]);

  expect(result.alerts[0].severity)
    .toBe("urgent");

  expect(result.processing[0].waitingMinutes)
    .toBe(120);
});

test("malformed request timestamp cannot imply recent healthy processing",()=>{
  const result=withAppointments([
    appointment({
      associationCommandStatus:"pending",
      associationRequestedAt:"invalid",
      reviewReasons:["association-pending"]
    })
  ]);

  expect(result.alerts[0].severity)
    .toBe("warning");

  expect(result.processing[0].waitingMinutes)
    .toBeNull();
});

test("operational warnings do not enable automatic communication",()=>{
  const result=withAppointments(
    [],"unavailable"
  );

  expect(result.counts.alerts)
    .toBe(1);

  expect(result.automatedDelivery)
    .toBe(false);
});
