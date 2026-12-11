"use strict";

const {
  inspectFlexibleWorkload,
  routineWorkResolutionEligible,
  unresolvedWork,
  progressionRestrictions
}=require("./flexibleWorkloadPolicy");

const now=new Date(
  "2026-12-11T18:00:00Z"
);

const stages=[
  "CONTACT_CAPTURED",
  "TOUR_OFFERED",
  "TOUR_CANCELLED",
  "NO_SHOW",
  "TOUR_COMPLETED"
];

const base={
  id:"e_"+"a".repeat(40),
  domain:"rental",
  stage:"CONTACT_CAPTURED"
};

const context=(overrides={})=>({
  engagement:base,
  bookings:[],
  tasks:[],
  leaseDependency:false,
  ...overrides
});

const routine=(overrides={})=>({
  id:"fictional-routine-task",
  engagementId:base.id,
  owner:"staff",
  source:"scheduler",
  policyVersion:"rental-followup-v1",
  messagePurpose:"routine-rental-followup",
  engagementStage:"CONTACT_CAPTURED",
  status:"pending-approval",
  ...overrides
});

describe("Flexible landlord workload policy",()=>{

  test.each(stages)(
    "permits standalone deferral for %s",
    stage=>{

      const result=inspectFlexibleWorkload(
        context({
          engagement:{
            ...base,stage
          }
        }),now
      );

      expect(result.canDefer).toBe(true);

      expect(result.restrictions)
        .toEqual([]);
    }
  );

  test.each([
    "TOUR_SCHEDULED",
    "APPLICATION_INVITED",
    "APPLICATION_RECEIVED",
    "UNDER_LANDLORD_REVIEW",
    "APPROVED",
    "LEASE_SIGNED",
    "WITHDRAWN",
    "DENIED"
  ])("protects noneligible deferral stage %s",stage=>{

    expect(inspectFlexibleWorkload(
      context({
        engagement:{...base,stage}
      }),now
    ).canDefer).toBe(false);
  });

  test("archive state takes precedence over deferral",()=>{

    const result=inspectFlexibleWorkload(
      context({
        engagement:{
          ...base,
          archivedAt:now.toISOString(),
          deferredUntil:
            "2026-12-16T14:00:00Z"
        }
      }),now
    );

    expect(result.state).toBe("archived");
    expect(result.canDefer).toBe(false);
    expect(result.canReturn).toBe(false);
  });

  test("deferred completed-tour prospect can return early",()=>{

    const result=inspectFlexibleWorkload(
      context({
        engagement:{
          ...base,
          stage:"TOUR_COMPLETED",
          deferredUntil:
            "2026-12-16T14:00:00Z"
        }
      }),now
    );

    expect(result.state).toBe("deferred");
    expect(result.canReturn).toBe(true);
  });

  test("expired deferral is active without requiring a write",()=>{

    const result=inspectFlexibleWorkload(
      context({
        engagement:{
          ...base,
          deferredUntil:
            "2026-12-10T14:00:00Z"
        }
      }),now
    );

    expect(result.state).toBe("active");
    expect(result.canReturn).toBe(false);
    expect(result.canDefer).toBe(true);
  });

  test("active appointment ownership blocks deferral",()=>{

    const result=inspectFlexibleWorkload(
      context({
        engagement:{
          ...base,
          activeTourBookingId:
            "b_"+"a".repeat(40)
        }
      }),now
    );

    expect(result.canDefer).toBe(false);

    expect(result.restrictions)
      .toEqual(expect.arrayContaining([
        expect.objectContaining({
          code:"ACTIVE_APPOINTMENT",
          resolutionAction:"review-appointment"
        })
      ]));
  });

  test("unresolved booking blocks deferral even without active pointer",()=>{

    const result=inspectFlexibleWorkload(
      context({
        bookings:[{
          id:"fictional-booking",
          engagementId:base.id,
          status:"pending-review"
        }]
      }),now
    );

    expect(result.canDefer).toBe(false);
  });

  test.each([
    "completed",
    "cancelled",
    "no-show"
  ])("historical %s booking does not block deferral",status=>{

    const result=inspectFlexibleWorkload(
      context({
        engagement:{
          ...base,
          stage:"TOUR_COMPLETED"
        },
        bookings:[{
          engagementId:base.id,
          status
        }]
      }),now
    );

    expect(result.canDefer).toBe(true);
  });

  test("application dependency is protected",()=>{

    const result=inspectFlexibleWorkload(
      context({
        engagement:{
          ...base,
          application:{
            status:"invited"
          }
        }
      }),now
    );

    expect(result.canDefer).toBe(false);

    expect(result.restrictions)
      .toEqual(expect.arrayContaining([
        expect.objectContaining({
          resolutionAction:"review-application"
        })
      ]));
  });

  test("lease dependency is protected",()=>{

    const result=inspectFlexibleWorkload(
      context({
        leaseDependency:true
      }),now
    );

    expect(result.canDefer).toBe(false);

    expect(result.restrictions)
      .toEqual(expect.arrayContaining([
        expect.objectContaining({
          resolutionAction:"review-leasing"
        })
      ]));
  });

  test("eligible unsent routine work can be resolved",()=>{

    expect(
      routineWorkResolutionEligible(
        routine(),base
      )
    ).toBe(true);
  });

  test("safe routine work does not require fake milestone progression",()=>{

    const result=inspectFlexibleWorkload(
      context({
        tasks:[routine()]
      }),now
    );

    expect(result.canDefer).toBe(true);

    expect(result.resolvableTaskIds)
      .toEqual(["fictional-routine-task"]);
  });

  test.each([
    {source:"manual"},
    {policyVersion:"unknown"},
    {owner:"system"},
    {engagementStage:"TOUR_OFFERED"},
    {status:"approved"},
    {messagePurpose:"application-invitation"},
    {delivery:{status:"reserved"}},
    {delivery:{status:"uncertain"}},
    {delivery:{status:"accepted"}}
  ])("does not automatically resolve protected task %j",patch=>{

    expect(
      routineWorkResolutionEligible(
        routine(patch),base
      )
    ).toBe(false);
  });

  test("completed task with unresolved delivery remains outstanding",()=>{

    expect(unresolvedWork(
      routine({
        status:"completed",
        delivery:{
          status:"uncertain"
        }
      })
    )).toBe(true);
  });

  test("cancelled task with reserved delivery remains outstanding",()=>{

    expect(unresolvedWork(
      routine({
        status:"cancelled",
        delivery:{
          status:"reserved"
        }
      })
    )).toBe(true);
  });

  test("completed task with accepted delivery is not outstanding",()=>{

    expect(unresolvedWork(
      routine({
        status:"completed",
        delivery:{
          status:"accepted"
        }
      })
    )).toBe(false);
  });

  test("protected task requires a specific resolution",()=>{

    const result=inspectFlexibleWorkload(
      context({
        tasks:[
          routine({
            status:"approved",
            delivery:{
              status:"reserved"
            }
          })
        ]
      }),now
    );

    expect(result.canDefer).toBe(false);

    expect(result.restrictions)
      .toEqual(expect.arrayContaining([
        expect.objectContaining({
          code:"PROTECTED_WORK",
          resolutionAction:"review-outstanding-work"
        })
      ]));
  });

  test("another prospect's work cannot block this prospect",()=>{

    const result=inspectFlexibleWorkload(
      context({
        tasks:[
          routine({
            engagementId:
              "e_"+"b".repeat(40),
            status:"approved"
          })
        ]
      }),now
    );

    expect(result.canDefer).toBe(true);
  });

  test("superseded inquiry cannot be deferred",()=>{

    expect(inspectFlexibleWorkload(
      context({
        engagement:{
          ...base,
          supersededBy:
            "e_"+"c".repeat(40)
        }
      }),now
    ).canDefer).toBe(false);
  });

  test("return to active workload remains possible when new protected work appears",()=>{

    const result=inspectFlexibleWorkload(
      context({
        engagement:{
          ...base,
          deferredUntil:
            "2026-12-16T14:00:00Z"
        },
        tasks:[
          routine({
            status:"approved"
          })
        ]
      }),now
    );

    expect(result.canReturn).toBe(true);
    expect(result.canDefer).toBe(false);
  });

  test("progression restrictions have explicit resolution destinations",()=>{

    const result=progressionRestrictions({
      activeBooking:true,
      outstandingTask:true,
      leaseDependency:true
    });

    expect(result.map(
      item=>item.resolutionAction
    )).toEqual([
      "review-appointment",
      "review-outstanding-work",
      "review-leasing"
    ]);

    expect(result.every(
      item=>item.code && item.message
    )).toBe(true);
  });

  test("unrestricted progression has no blockers",()=>{

    expect(progressionRestrictions({
      activeBooking:false,
      outstandingTask:false,
      leaseDependency:false
    })).toEqual([]);
  });

});
