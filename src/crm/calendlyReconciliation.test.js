"use strict";

const {
  assessCalendlyReconciliation
}=require("./calendlyReconciliation");

const {
  bookingId
}=require("./calendlyBookings");

const now=new Date("2026-12-06T18:00:00Z");

function fixture(propertyId="virginia"){
  const invitee=
    "https://api.calendly.com/scheduled_events/test-event/invitees/test-invitee";

  const b={
    id:bookingId(invitee),
    provider:"calendly",
    providerInviteeId:invitee,
    propertyId,
    engagementId:"e_"+"a".repeat(40),
    status:"scheduled",
    crmSyncStatus:"completed",
    startsAt:"2026-12-07T18:00:00Z",
    endsAt:"2026-12-07T18:30:00Z"
  };

  const e={
    id:b.engagementId,
    domain:"rental",
    targetId:propertyId,
    stage:"TOUR_SCHEDULED",
    activeTourBookingId:b.id,
    contactId:"c_"+"a".repeat(40),
    scope:"rental-staging"
  };

  const c={
    id:e.contactId,
    email:"fictional@example.test",
    scope:"rental-staging"
  };

  return {
    b,e,c,
    run(extra={}){
      return assessCalendlyReconciliation({
        scope:"rental-staging",
        now,
        bookings:[b],
        engagements:[e],
        contacts:[c],
        ...extra
      });
    }
  };
}

describe.each(["virginia","ziegler"])(
  "Phase27A assessment: %s",
  propertyId=>{

    test("recognizes upcoming appointment",()=>{
      const f=fixture(propertyId);
      expect(f.run().counts)
        .toEqual({"upcoming-appointment":1});
    });

    test("recognizes appointment in progress",()=>{
      const f=fixture(propertyId);

      f.b.startsAt="2026-12-06T17:45:00Z";
      f.b.endsAt="2026-12-06T18:15:00Z";

      expect(f.run().counts)
        .toEqual({"appointment-in-progress":1});
    });

    test("elapsed appointment does not imply attendance",()=>{
      const f=fixture(propertyId);

      f.b.startsAt="2026-12-05T18:00:00Z";
      f.b.endsAt="2026-12-05T18:30:00Z";

      const r=f.run();

      expect(r.outcomesRequired).toBe(1);
      expect(r.recoveryCandidates).toBe(0);
      expect(f.e.stage).toBe("TOUR_SCHEDULED");
    });

    test("recognizes interrupted booking sync",()=>{
      const f=fixture(propertyId);

      f.e.stage="TOUR_OFFERED";
      delete f.e.activeTourBookingId;
      f.b.crmSyncStatus="pending";

      expect(f.run().records[0]).toMatchObject({
        classification:"interrupted-booking-sync",
        action:"verify-provider-before-recovery"
      });
    });

    test("recognizes incomplete booking sync marker",()=>{
      const f=fixture(propertyId);
      f.b.crmSyncStatus="pending";

      expect(f.run().recoveryCandidates).toBe(1);
    });

    test("unmatched appointment needs review",()=>{
      const f=fixture(propertyId);

      f.b.engagementId=null;

      expect(f.run().records[0].classification)
        .toBe("unmatched-booking");
    });

    test("wrong property cannot be repaired automatically",()=>{
      const f=fixture(propertyId);

      f.e.targetId=propertyId==="virginia"
        ?"ziegler":"virginia";

      expect(f.run().records[0].classification)
        .toBe("engagement-ownership-mismatch");
    });

    test("archived engagement cannot be recovered",()=>{
      const f=fixture(propertyId);

      f.e.archivedAt=now.toISOString();

      expect(f.run().records[0].classification)
        .toBe("inactive-engagement");
    });

    test("withdrawn prospect requires review",()=>{
      const f=fixture(propertyId);
      f.e.stage="WITHDRAWN";

      expect(f.run().records[0].classification)
        .toBe("appointment-on-closed-prospect");
    });

    test("does not rewind application progression",()=>{
      const f=fixture(propertyId);
      f.e.stage="APPLICATION_RECEIVED";

      const result=f.run();

      expect(result.recoveryCandidates).toBe(0);

      expect(result.records[0].classification)
        .toBe("appointment-stage-mismatch");
    });

    test("historical cancellation does not cancel new tour",()=>{
      const f=fixture(propertyId);

      f.b.status="cancelled";
      f.e.activeTourBookingId="b_"+"b".repeat(40);

      expect(f.run().records[0].classification)
        .toBe("historical-cancellation");
    });

    test("owned cancellation requires provider verification",()=>{
      const f=fixture(propertyId);

      f.b.status="cancelled";
      f.b.crmSyncStatus="pending";

      expect(f.run().records[0]).toMatchObject({
        classification:"cancellation-stage-mismatch",
        action:"verify-provider-before-recovery"
      });
    });

    test("ambiguous historical cancellation is not replayed",()=>{
      const f=fixture(propertyId);

      f.b.status="cancelled";
      delete f.e.activeTourBookingId;

      expect(f.run().records[0].classification)
        .toBe("ambiguous-cancellation");

      expect(f.run().recoveryCandidates).toBe(0);
    });

    test("manual appointments are excluded",()=>{
      const f=fixture(propertyId);
      f.b.provider="manual";

      const r=f.run();

      expect(r.inspected).toBe(0);
      expect(r.manualBookingsExcluded).toBe(1);
    });

    test("missing booking reference is reported",()=>{
      const f=fixture(propertyId);

      const r=f.run({bookings:[]});

      expect(r.engagementIssues[0].classification)
        .toBe("invalid-active-booking-reference");
    });

    test("missing contact prevents recovery",()=>{
      const f=fixture(propertyId);

      expect(f.run({contacts:[]}).records[0].classification)
        .toBe("contact-identity-unavailable");
    });

    test("does not mutate input or send communications",()=>{
      const f=fixture(propertyId);

      const before=JSON.stringify([f.b,f.e,f.c]);

      const r=f.run();

      expect(JSON.stringify([f.b,f.e,f.c])).toBe(before);
      expect(r.automaticRemediation).toBe(false);
      expect(r.deliveryEnabled).toBe(false);
    });

    test("multiple open bookings require review",()=>{
      const f=fixture(propertyId);

      const invitee=
        "https://api.calendly.com/scheduled_events/second-event/invitees/second-invitee";

      const other={
        ...f.b,
        id:bookingId(invitee),
        providerInviteeId:invitee
      };

      const r=f.run({bookings:[f.b,other]});

      expect(r.recoveryCandidates).toBe(0);
      expect(r.staffReviewRequired).toBe(2);
    });

  }
);

test("refuses incomplete inventory",()=>{
  const f=fixture();

  expect(()=>f.run({complete:false}))
    .toThrow("Incomplete reconciliation inventory");
});

test("refuses incorrect reconciliation scope",()=>{
  const f=fixture();

  expect(()=>f.run({scope:"unknown"}))
    .toThrow("Invalid reconciliation scope");
});

test("provider identity must match deterministic booking ID",()=>{
  const f=fixture();

  f.b.id="b_"+"z".repeat(40);

  expect(f.run().records[0].classification)
    .toBe("invalid-provider-identity");
});

test("cross-scope contact is not recoverable",()=>{
  const f=fixture();

  f.c.scope="rental-live";

  expect(f.run().records[0].classification)
    .toBe("contact-identity-unavailable");
});

test("invalid appointment duration requires review",()=>{
  const f=fixture();

  f.b.endsAt=f.b.startsAt;

  expect(f.run().records[0].classification)
    .toBe("invalid-appointment-time");
});

test("rejects duplicate inventory identities",()=>{
  expect(()=>assessCalendlyReconciliation({
    scope:"rental-staging",
    bookings:[
      {id:"fictional_duplicate",provider:"manual"},
      {id:"fictional_duplicate",provider:"manual"}
    ]
  })).toThrow("Invalid or duplicate inventory record");
});

test("rejects malformed inventory records",()=>{
  expect(()=>assessCalendlyReconciliation({
    scope:"rental-staging",
    contacts:[{email:"fictional@example.test"}]
  })).toThrow("Invalid or duplicate inventory record");
});
