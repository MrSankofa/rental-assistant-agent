"use strict";

const {
  workspaceEnabled,
  projectWorkspace,
  buildAppointmentWorkspace
}=require("./appointmentWorkspace");

const {MemoryStore}=require("./storage");

const now=new Date(
  "2026-12-06T23:00:00Z"
);

const bookingId="b_"+"a".repeat(40);

const manualId="mb_"+"b".repeat(32);

const engagementId="e_"+"c".repeat(40);

const contactId="c_"+"d".repeat(40);

const startsAt="2026-12-07T23:00:00.000Z";
const endsAt="2026-12-07T23:30:00.000Z";

const providerAppointment={
  bookingId,
  propertyId:"virginia",
  inviteeName:"Fictional Invitee",
  startsAt,
  endsAt,
  status:"upcoming",
  purpose:"confirmation-required",
  source:"calendly-provider"
};

const booking={
  id:bookingId,
  provider:"calendly",
  propertyId:"virginia",
  engagementId,
  startsAt,
  endsAt,
  status:"scheduled",
  crmSyncStatus:"completed",
  providerInviteeId:"private-provider-reference"
};

const engagement={
  id:engagementId,
  contactId,
  targetId:"virginia",
  domain:"rental",
  stage:"TOUR_SCHEDULED",
  activeTourBookingId:bookingId
};

const contact={
  id:contactId,
  name:"Fictional Prospect",
  email:"fictional@example.test",
  staffNotes:"Private screening notes"
};

function fixture(overrides={}){
  return {
    snapshot:{
      coverage:"complete",
      observedAt:now.toISOString(),
      appointments:[
        providerAppointment
      ]
    },
    bookings:[],
    engagements:[engagement],
    contacts:[contact],
    scope:"rental-live",
    now,
    ...overrides
  };
}

test("unmatched actual appointment remains upcoming",()=>{
  const result=projectWorkspace(
    fixture()
  );

  expect(result.counts.upcoming).toBe(1);

  expect(result.appointments[0])
    .toMatchObject({
      association:"unmatched",
      status:"upcoming",
      reviewReasons:[
        "confirm-appointment-purpose",
        "associate-prospect"
      ]
    });
});

test("multiple review reasons do not double-count appointments",()=>{
  const result=projectWorkspace(
    fixture()
  );

  expect(result.counts.needsReview)
    .toBe(1);
});

test("correctly linked appointment is not duplicated",()=>{
  const result=projectWorkspace(
    fixture({
      bookings:[booking]
    })
  );

  expect(result.appointments)
    .toHaveLength(1);

  expect(result.appointments[0])
    .toMatchObject({
      engagementId,
      association:"linked",
      prospectName:"Fictional Prospect"
    });
});

test("does not expose raw CRM or provider records",()=>{
  const result=projectWorkspace(
    fixture({
      bookings:[booking]
    })
  );

  expect(JSON.stringify(result))
    .not.toMatch(
      /fictional@example.test|Private screening notes|private-provider-reference/
    );
});

test("known purpose and correct association need no review",()=>{
  const input=fixture({
    bookings:[booking]
  });

  input.snapshot.appointments=[{
    ...providerAppointment,
    purpose:"property-tour"
  }];

  const result=projectWorkspace(input);

  expect(result.counts.needsReview)
    .toBe(0);
});

test("archived contact is not presented as a linked prospect",()=>{
  const result=projectWorkspace(
    fixture({
      bookings:[booking],
      contacts:[{
        ...contact,
        archivedAt:now.toISOString()
      }]
    })
  );

  expect(result.appointments[0])
    .toMatchObject({
      association:"unmatched",
      engagementId:null,
      prospectName:null
    });
});

test("cross-property booking cannot link appointment",()=>{
  const result=projectWorkspace(
    fixture({
      bookings:[{
        ...booking,
        propertyId:"ziegler"
      }]
    })
  );

  expect(result.appointments[0].association)
    .toBe("unmatched");
});

test("provider cancellation disagreement requires review",()=>{
  const input=fixture({
    bookings:[booking]
  });

  input.snapshot.appointments=[{
    ...providerAppointment,
    status:"cancelled"
  }];

  const result=projectWorkspace(input);

  expect(result.counts.upcoming).toBe(0);

  expect(result.appointments[0].reviewReasons)
    .toContain("review-cancellation");
});

test("elapsed appointment requires actual tour outcome",()=>{
  const input=fixture({
    bookings:[booking]
  });

  input.snapshot.appointments=[{
    ...providerAppointment,
    status:"elapsed"
  }];

  const result=projectWorkspace(input);

  expect(result.counts.outcomesRequired)
    .toBe(1);
});

test("missing provider snapshot is not reported as zero upcoming",()=>{
  const result=projectWorkspace(
    fixture({
      snapshot:{
        coverage:"unavailable",
        observedAt:null,
        appointments:[]
      }
    })
  );

  expect(result.counts.upcoming)
    .toBeNull();
});

test("stale provider appointment retains freshness warning",()=>{
  const input=fixture();

  input.snapshot.coverage="stale";

  const result=projectWorkspace(input);

  expect(result.counts.upcoming)
    .toBeNull();

  expect(result.appointments[0].providerFresh)
    .toBe(false);
});

test("manual appointment remains visible without provider inventory",()=>{
  const result=projectWorkspace(
    fixture({
      snapshot:{
        coverage:"unavailable",
        appointments:[]
      },
      bookings:[{
        ...booking,
        id:manualId,
        provider:"manual"
      }],
      engagements:[{
        ...engagement,
        activeTourBookingId:manualId
      }]
    })
  );

  expect(result.counts.manualUpcoming)
    .toBe(1);

  expect(result.appointments[0])
    .toMatchObject({
      source:"manual",
      status:"upcoming",
      association:"linked"
    });
});

test("missing provider record does not invent a cancellation",()=>{
  const input=fixture({
    bookings:[booking]
  });

  input.snapshot.appointments=[];

  const result=projectWorkspace(input);

  expect(result.appointments[0])
    .toMatchObject({
      source:"crm-record",
      status:"confirmation-required"
    });
});

test("provider time discrepancy requires review",()=>{
  const result=projectWorkspace(
    fixture({
      bookings:[{
        ...booking,
        startsAt:"2026-12-07T22:00:00Z"
      }]
    })
  );

  expect(result.appointments[0].reviewReasons)
    .toContain("review-crm-association");
});

function environment(){
  const store=new MemoryStore();

  store.databaseId="rental-leads-prod";

  const crm={
    scope:"rental-live",
    store
  };

  const env={
    K_SERVICE:"rental-assistant-staff-live",
    GOOGLE_CLOUD_PROJECT:"altruistic-platform",
    CRM_SCOPE:"rental-live",
    CRM_DATABASE:"rental-leads-prod",
    CRM_BACKEND:"firestore",
    CRM_STAFF_ENABLED:"true",
    CRM_REAL_STAFF_ENABLED:"true",
    CRM_DELIVERY_MODE:"disabled",
    CRM_PRODUCTION_EMAIL_ENABLED:"false",
    PHASE26_ANGULAR_STAFF_ENABLED:"true",
    PHASE27_CALENDLY_DASHBOARD_ENABLED:"true",
    PHASE27_CALENDLY_DASHBOARD_LIVE_ENABLED:"true",
    PHASE28_APPOINTMENT_WORKSPACE_ENABLED:"true",
    PHASE28_APPOINTMENT_WORKSPACE_LIVE_ENABLED:"true"
  };

  return {crm,env};
}

test("workspace requires private staff configuration",()=>{
  const {crm,env}=environment();

  expect(workspaceEnabled(crm,env))
    .toBe(true);

  env.K_SERVICE="rental-assistant-live-candidate";

  expect(workspaceEnabled(crm,env))
    .toBe(false);
});

test("workspace requires separate live authorization",()=>{
  const {crm,env}=environment();

  delete env.PHASE28_APPOINTMENT_WORKSPACE_LIVE_ENABLED;

  expect(workspaceEnabled(crm,env))
    .toBe(false);
});

test("disabled workspace performs no database reads",async()=>{
  const {crm,env}=environment();

  delete env.PHASE28_APPOINTMENT_WORKSPACE_ENABLED;

  crm.store.get=jest.fn();
  crm.store.list=jest.fn();

  expect(await buildAppointmentWorkspace(
    crm,{env,now}
  )).toBeNull();

  expect(crm.store.get).not.toHaveBeenCalled();
  expect(crm.store.list).not.toHaveBeenCalled();
});

test("incomplete CRM inventory fails closed",async()=>{
  const {crm,env}=environment();

  crm.store.list=async()=>[
    {id:"record-one"},
    {id:"record-two"}
  ];

  const result=await buildAppointmentWorkspace(
    crm,{env,now,limit:1}
  );

  expect(result.coverage)
    .toBe("unavailable");

  expect(result.counts).toBeNull();
});

test("landlord-confirmed tour removes purpose review requirement",()=>{
  const {
    reviewId,
    fingerprint
  }=require("./appointmentReviews");

  const scope="rental-live";

  const result=projectWorkspace(fixture({
    reviews:[{
      id:reviewId(scope,bookingId),
      scope,
      bookingId,
      fingerprint:fingerprint(
        providerAppointment
      ),
      purpose:"property-tour",
      reviewedAt:now.toISOString()
    }]
  }));

  expect(result.appointments[0].purpose)
    .toBe("property-tour");

  expect(result.appointments[0].reviewReasons)
    .toEqual(["associate-prospect"]);
});

test("confirmed non-tour remains visible without prospect association requirement",()=>{
  const {
    reviewId,
    fingerprint
  }=require("./appointmentReviews");

  const scope="rental-live";

  const result=projectWorkspace(fixture({
    reviews:[{
      id:reviewId(scope,bookingId),
      scope,
      bookingId,
      fingerprint:fingerprint(
        providerAppointment
      ),
      purpose:"other-appointment",
      reviewedAt:now.toISOString()
    }]
  }));

  expect(result.counts.upcoming).toBe(1);

  expect(result.counts.needsReview).toBe(0);

  expect(result.appointments[0])
    .toMatchObject({
      purpose:"other-appointment",
      purposeSource:"landlord-confirmed",
      reviewReasons:[]
    });
});

test("pending command is visible without claiming completed association",()=>{
  const {
    commandId
  }=require("./appointmentAssociationCommands");

  const result=projectWorkspace(fixture({
    commands:[{
      id:commandId("rental-live",bookingId),
      scope:"rental-live",
      bookingId,
      status:"pending",
      requestedAt:now.toISOString(),
      candidate:{
        providerInviteeId:"private-internal-provider-reference"
      }
    }]
  }));

  expect(result.appointments[0])
    .toMatchObject({
      association:"unmatched",
      associationCommandStatus:"pending"
    });

  expect(result.appointments[0].reviewReasons)
    .toContain("association-pending");

  expect(JSON.stringify(result))
    .not.toContain(
      "private-internal-provider-reference"
    );
});
