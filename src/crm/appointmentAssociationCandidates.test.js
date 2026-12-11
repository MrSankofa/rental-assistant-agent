"use strict";

const {CRM}=require("./workflows");

const {MemoryStore}=require("./storage");

const {
  bookingId
}=require("./calendlyBookings");

const {
  listApprovedEvents
}=require("./calendlyEventRegistry");

const {
  COLLECTION,
  INVENTORY_ID,
  VALIDITY_MS,
  buildAssociationCandidates,
  publishAssociationCandidates
}=require("./appointmentAssociationCandidates");

const now=new Date(
  "2026-12-06T23:00:00Z"
);

const runId="fictional-association-run";

const approved=listApprovedEvents()
  .find(e=>e.propertyId==="virginia");

const eventUri=
  "https://api.calendly.com/scheduled_events/fixture-event";

const inviteeUri=
  eventUri+"/invitees/fixture-invitee";

const email="fictional@example.test";

const id=bookingId(inviteeUri);

function appointment(){
  return {
    propertyId:"virginia",
    scheduledEvent:{
      uri:eventUri,
      event_type:approved.eventTypeUri,
      event_memberships:[
        {user:approved.hostUri}
      ],
      status:"active",
      start_time:"2026-12-07T23:00:00Z",
      end_time:"2026-12-07T23:30:00Z"
    },
    invitee:{
      uri:inviteeUri,
      event:eventUri,
      status:"active",
      name:"Fictional Prospect",
      email,
      questions_and_answers:[{
        question:"Appointment purpose",
        answer:"Property tour"
      }]
    }
  };
}

async function fixture({
  propertyId="virginia",
  stage="TOUR_OFFERED"
}={}){
  const store=new MemoryStore();

  const crm=new CRM(
    store,"rental-staging"
  );

  const lead=await crm.intake({
    name:"Fictional Prospect",
    email,
    preferredChannel:"email",
    domain:"rental",
    targetId:propertyId,
    source:"fictional-test",
    consent:{
      recording:true,
      email:false,
      sms:false
    }
  },{origin:"staff"});

  if(stage==="TOUR_OFFERED"){
    await crm.transition(
      lead.engagementId,{
        stage:"TOUR_OFFERED"
      }
    );
  }

  const inventory={
    complete:true,
    from:"2026-11-22T23:00:00Z",
    through:"2027-01-05T23:00:00Z",
    appointments:[appointment()]
  };

  async function build(overrides={}){
    return buildAssociationCandidates(
      crm,inventory,{
        now,runId,...overrides
      }
    );
  }

  return {
    crm,store,lead,inventory,build
  };
}

test("canonical CRM identity produces exact association candidate",async()=>{
  const f=await fixture();

  const result=await f.build();

  expect(result.candidates).toHaveLength(1);

  expect(result.candidates[0])
    .toMatchObject({
      bookingId:id,
      contactId:f.lead.contactId,
      engagementId:f.lead.engagementId,
      propertyId:"virginia",
      providerPurpose:"property-tour",
      bookingVersion:null
    });

  expect(result.candidates[0].contactVersion)
    .toBeDefined();

  expect(result.candidates[0].engagementVersion)
    .toBeDefined();
});

test("matching display name cannot substitute for email identity",async()=>{
  const f=await fixture();

  f.inventory.appointments[0]
    .invitee.email="different@example.test";

  expect((await f.build()).candidates)
    .toEqual([]);
});

test("same contact at another property is not associated",async()=>{
  const f=await fixture({
    propertyId:"ziegler"
  });

  expect((await f.build()).candidates)
    .toEqual([]);
});

test("prospect without tour offer is not automatically advanced",async()=>{
  const f=await fixture({
    stage:"CONTACT_CAPTURED"
  });

  expect((await f.build()).candidates)
    .toEqual([]);
});

test("unknown purpose is retained as a confirmation requirement",async()=>{
  const f=await fixture();

  f.inventory.appointments[0]
    .invitee.questions_and_answers=[];

  const result=await f.build();

  expect(result.candidates[0].providerPurpose)
    .toBe("confirmation-required");
});

test("candidate inventory has a bounded eligibility window",async()=>{
  const f=await fixture();

  const result=await f.build();

  expect(Date.parse(
    result.candidates[0].expiresAt
  )-now.getTime()).toBe(VALIDITY_MS);
});

test("cancelled appointment cannot produce a candidate",async()=>{
  const f=await fixture();

  f.inventory.appointments[0]
    .invitee.status="canceled";

  expect((await f.build()).candidates)
    .toEqual([]);
});

test("elapsed appointment cannot produce a candidate",async()=>{
  const f=await fixture();

  const event=f.inventory.appointments[0]
    .scheduledEvent;

  event.start_time="2026-12-06T20:00:00Z";
  event.end_time="2026-12-06T20:30:00Z";

  expect((await f.build()).candidates)
    .toEqual([]);
});

test("already associated booking is excluded",async()=>{
  const f=await fixture();

  await f.store.create(
    "bookings",id,{
      id,
      provider:"calendly",
      providerInviteeId:inviteeUri,
      propertyId:"virginia",
      engagementId:f.lead.engagementId,
      status:"scheduled",
      crmSyncStatus:"completed"
    }
  );

  expect((await f.build()).candidates)
    .toEqual([]);
});

test("existing unmatched booking retains its expected version",async()=>{
  const f=await fixture();

  await f.store.create(
    "bookings",id,{
      id,
      provider:"calendly",
      providerInviteeId:inviteeUri,
      propertyId:"virginia",
      engagementId:null,
      status:"pending-review",
      crmSyncStatus:"requires-review"
    }
  );

  const result=await f.build();

  expect(result.candidates[0].bookingVersion)
    .toBeDefined();
});

test("production contact identities are excluded from staging",async()=>{
  const f=await fixture();

  f.inventory.appointments[0]
    .invitee.email="actual-person@example.com";

  expect((await f.build()).candidates)
    .toEqual([]);
});

test("candidate inventory does not persist raw email or contact names",async()=>{
  const f=await fixture();

  const result=await f.build();

  expect(JSON.stringify(result))
    .not.toMatch(
      /fictional@example.test|Fictional Prospect/
    );
});

test("incomplete provider inventory cannot authorize candidates",async()=>{
  const f=await fixture();

  f.inventory.complete=false;

  await expect(f.build())
    .rejects.toThrow();
});

test("ambiguous contact lookup does not produce a candidate",async()=>{
  const f=await fixture();

  const result=await f.build({
    loadCandidates:async()=>({
      complete:true,
      contacts:[
        {id:f.lead.contactId},
        {id:"c_"+"b".repeat(40)}
      ],
      engagements:[]
    })
  });

  expect(result.candidates).toEqual([]);
});

test("discovery does not change booking or CRM stage",async()=>{
  const f=await fixture();

  await publishAssociationCandidates(
    f.crm,f.inventory,{now,runId}
  );

  expect(await f.store.list("bookings"))
    .toHaveLength(0);

  expect((await f.crm.history(
    f.lead.engagementId
  )).stage).toBe("TOUR_OFFERED");

  expect(await f.store.list(COLLECTION))
    .toHaveLength(1);
});

test("older worker cannot overwrite newer candidate inventory",async()=>{
  const f=await fixture();

  await publishAssociationCandidates(
    f.crm,f.inventory,{
      now:new Date(now.getTime()+1000),
      runId:"fictional-newer-association"
    }
  );

  f.inventory.appointments=[];

  const result=await publishAssociationCandidates(
    f.crm,f.inventory,{now,runId}
  );

  expect(result.published).toBe(false);

  const row=await f.store.get(
    COLLECTION,INVENTORY_ID
  );

  expect(row.value.candidates)
    .toHaveLength(1);
});

const {
  publishAppointmentSnapshot
}=require("./calendlyAppointmentSnapshot");

const {
  inspectAppointmentReview,
  confirmAppointmentPurpose
}=require("./appointmentReviews");

const {
  COLLECTION:COMMAND_COLLECTION,
  commandId,
  inspectAssociation,
  requestAssociation,
  executeAssociation
}=require("./appointmentAssociationCommands");

const actor=
  "staff:accounts.google.com:123456789";

async function commandFixture({prepare}={}){
  const f=await fixture();

  if(prepare){
    await prepare(f);
  }

  await publishAppointmentSnapshot(
    f.crm,f.inventory,{now,runId}
  );

  await publishAssociationCandidates(
    f.crm,f.inventory,{now,runId}
  );

  const review=await inspectAppointmentReview(
    f.crm,id,{actor,now}
  );

  await confirmAppointmentPurpose(
    f.crm,id,{
      purpose:"property-tour",
      confirmed:true,
      expectedVersion:review.expectedVersion,
      snapshotVersion:review.snapshotVersion
    },{actor,now}
  );

  const inspection=await inspectAssociation(
    f.crm,id,{actor,now}
  );

  async function request(overrides={}){
    return requestAssociation(
      f.crm,id,{
        confirmed:true,
        engagementId:inspection.engagementId,
        candidateVersion:inspection.candidateVersion,
        reviewVersion:inspection.reviewVersion,
        commandVersion:inspection.commandVersion,
        ...overrides
      },{actor,now}
    );
  }

  async function execute(overrides={}){
    return executeAssociation(
      f.crm,commandId(f.crm.scope,id),{
        now,
        clock:()=>now,
        fetchProviderResources:async()=>
          f.inventory.appointments[0],
        ...overrides
      }
    );
  }

  return {
    ...f,inspection,request,execute
  };
}

test("landlord approval creates pending command without scheduling",async()=>{
  const f=await commandFixture();

  const result=await f.request();

  expect(result.status).toBe("pending");

  expect(await f.store.list("bookings"))
    .toHaveLength(0);

  expect((await f.crm.history(
    f.lead.engagementId
  )).stage).toBe("TOUR_OFFERED");
});

test("verified command associates actual booking atomically",async()=>{
  const f=await commandFixture();

  await f.request();

  const result=await f.execute();

  expect(result.status).toBe("associated");

  const e=await f.crm.history(
    f.lead.engagementId
  );

  expect(e).toMatchObject({
    stage:"TOUR_SCHEDULED",
    activeTourBookingId:id
  });

  const booking=await f.store.get(
    "bookings",id
  );

  expect(booking.value).toMatchObject({
    provider:"calendly",
    engagementId:f.lead.engagementId,
    propertyId:"virginia",
    status:"scheduled",
    crmSyncStatus:"completed"
  });

  const command=await f.store.get(
    COMMAND_COLLECTION,
    commandId(f.crm.scope,id)
  );

  expect(command.value.status)
    .toBe("associated");

  expect((await f.store.list("audits"))
    .some(a=>
      a.type==="appointment-association-completed"
    )).toBe(true);
});

test("duplicate worker execution does not duplicate booking",async()=>{
  const f=await commandFixture();

  await f.request();

  expect((await f.execute()).status)
    .toBe("associated");

  expect((await f.execute()).status)
    .toBe("unchanged");

  expect(await f.store.list("bookings"))
    .toHaveLength(1);
});

test("unconfirmed association request is rejected",async()=>{
  const f=await commandFixture();

  await expect(f.request({
    confirmed:false
  })).rejects.toMatchObject({
    status:400
  });
});

test("browser cannot substitute a different prospect",async()=>{
  const f=await commandFixture();

  await expect(f.request({
    engagementId:"e_"+"f".repeat(40)
  })).rejects.toMatchObject({
    status:409
  });
});

test("provider cancellation after approval blocks execution",async()=>{
  const f=await commandFixture();

  await f.request();

  f.inventory.appointments[0]
    .invitee.status="canceled";

  expect((await f.execute()).status)
    .toBe("requires-review");

  expect(await f.store.list("bookings"))
    .toHaveLength(0);
});

test("provider identity change blocks execution",async()=>{
  const f=await commandFixture();

  await f.request();

  f.inventory.appointments[0]
    .invitee.email="different@example.test";

  expect((await f.execute()).status)
    .toBe("requires-review");
});

test("provider rescheduling blocks execution",async()=>{
  const f=await commandFixture();

  await f.request();

  f.inventory.appointments[0]
    .scheduledEvent.start_time=
      "2026-12-07T22:00:00Z";

  expect((await f.execute()).status)
    .toBe("requires-review");
});

test("changed prospect record blocks execution",async()=>{
  const f=await commandFixture();

  await f.request();

  const row=await f.store.get(
    "contacts",f.lead.contactId
  );

  await f.store.replace(
    "contacts",f.lead.contactId,{
      ...row.value,
      name:"Fictional Updated Prospect"
    },row.version
  );

  expect((await f.execute()).status)
    .toBe("requires-review");
});

test("expired command cannot schedule prospect",async()=>{
  const f=await commandFixture();

  await f.request();

  const later=new Date(
    now.getTime()+VALIDITY_MS+1000
  );

  expect((await f.execute({
    now:later,
    clock:()=>later
  })).status).toBe("expired");

  expect(await f.store.list("bookings"))
    .toHaveLength(0);
});

test("provider outage leaves command pending",async()=>{
  const f=await commandFixture();

  await f.request();

  const result=await f.execute({
    fetchProviderResources:async()=>{
      throw Error("Fictional provider outage");
    }
  });

  expect(result.status)
    .toBe("retry-required");

  const command=await f.store.get(
    COMMAND_COLLECTION,
    commandId(f.crm.scope,id)
  );

  expect(command.value.status)
    .toBe("pending");
});

test("concurrent booking creation prevents duplicate association",async()=>{
  const f=await commandFixture();

  await f.request();

  const original=f.store.commit.bind(f.store);

  f.store.commit=async writes=>{
    if(writes.some(w=>
      w.collection==="bookings" &&
      w.operation==="create"
    )){
      await f.store.create(
        "bookings",id,{
          id,
          provider:"calendly",
          status:"pending-review"
        }
      );
    }

    return original(writes);
  };

  expect((await f.execute()).status)
    .toBe("concurrent-change");

  expect((await f.crm.history(
    f.lead.engagementId
  )).stage).toBe("TOUR_OFFERED");
});

test("changed landlord purpose prevents pending association execution",async()=>{

  const f=await commandFixture();

  await f.request();

  const current=await inspectAppointmentReview(
    f.crm,id,{actor,now}
  );

  await confirmAppointmentPurpose(
    f.crm,id,{
      purpose:"other-appointment",
      confirmed:true,
      expectedVersion:current.expectedVersion,
      snapshotVersion:current.snapshotVersion
    },{actor,now}
  );

  const result=await f.execute();

  expect(result).toMatchObject({
    status:"requires-review",
    reason:"purpose-review-changed"
  });

  expect(await f.store.list("bookings"))
    .toHaveLength(0);

  expect((await f.crm.history(
    f.lead.engagementId
  )).stage).toBe("TOUR_OFFERED");

});

test("concurrent booking creation prevents association command acceptance",async()=>{

  const f=await commandFixture();

  const commit=f.store.commit.bind(
    f.store
  );

  let injected=false;

  f.store.commit=async writes=>{

    if(!injected &&
       writes.some(write=>
         write.operation==="assertAbsent" &&
         write.collection==="bookings" &&
         write.id===id)){

      injected=true;

      await f.store.create(
        "bookings",id,{
          id,
          provider:"calendly",
          status:"pending-review"
        }
      );

    }

    return commit(writes);

  };

  await expect(f.request())
    .rejects.toMatchObject({
      status:409
    });

  expect(injected).toBe(true);

  expect(await f.store.list(
    COMMAND_COLLECTION
  )).toHaveLength(0);

  expect((await f.crm.history(
    f.lead.engagementId
  )).stage).toBe("TOUR_OFFERED");

});

test("competing workers execute an association only once",async()=>{

  const f=await commandFixture();

  await f.request();

  const results=await Promise.all([
    f.execute(),
    f.execute()
  ]);

  expect(results.filter(
    result=>result.status==="associated"
  )).toHaveLength(1);

  expect(await f.store.list("bookings"))
    .toHaveLength(1);

  const engagement=await f.crm.history(
    f.lead.engagementId
  );

  expect(engagement.stage)
    .toBe("TOUR_SCHEDULED");

  expect(engagement.activeTourBookingId)
    .toBe(id);

  const transitions=engagement.history.filter(
    entry=>
      entry.operation===
        "landlord-approved-association"
  );

  expect(transitions).toHaveLength(1);

  const audits=await f.store.list("audits");

  expect(audits.filter(a=>
    a.type==="appointment-association-completed"
  )).toHaveLength(1);

});

test("association preserves canonical lifecycle history",async()=>{

  const f=await commandFixture();

  const before=await f.crm.history(
    f.lead.engagementId
  );

  await f.request();

  expect((await f.execute()).status)
    .toBe("associated");

  const after=await f.crm.history(
    f.lead.engagementId
  );

  expect(after.history.slice(0,-1))
    .toEqual(before.history);

  expect(after.history.at(-1))
    .toMatchObject({
      from:"TOUR_OFFERED",
      stage:"TOUR_SCHEDULED",
      actor,
      operation:"landlord-approved-association"
    });

  expect(after).toMatchObject({
    stage:"TOUR_SCHEDULED",
    nextAction:"Attend scheduled property tour",
    nextActionOwner:"staff",
    activeTourBookingId:id
  });

  expect(after.contactId)
    .toBe(before.contactId);

  expect(after.targetId)
    .toBe(before.targetId);

  expect(after.dependencyRevision)
    .not.toBe(before.dependencyRevision);

});

test.each([
  ["contacts","contactId"],
  ["engagements","engagementId"]
])(
  "concurrent %s change prevents association request acceptance",
  async(collection,field)=>{

    const f=await commandFixture();

    const original=f.store.commit.bind(
      f.store
    );

    let injected=false;

    f.store.commit=async writes=>{

      if(!injected && writes.some(write=>
        write.collection===COMMAND_COLLECTION &&
        write.operation==="create"
      )){
        injected=true;

        const recordId=f.lead[field];

        const row=await f.store.get(
          collection,recordId
        );

        await f.store.replace(
          collection,recordId,{
            ...row.value,
            dependencyRevision:
              "fictional-concurrent-change"
          },row.version
        );
      }

      return original(writes);
    };

    await expect(f.request())
      .rejects.toMatchObject({
        status:409
      });

    expect(injected).toBe(true);

    expect(await f.store.list(
      COMMAND_COLLECTION
    )).toHaveLength(0);

    expect(await f.store.list("bookings"))
      .toHaveLength(0);

    expect((await f.crm.history(
      f.lead.engagementId
    )).stage).toBe("TOUR_OFFERED");
  }
);

test("association request advances both protected document versions",async()=>{

  const f=await commandFixture();

  const beforeContact=await f.store.get(
    "contacts",f.lead.contactId
  );

  const beforeEngagement=await f.store.get(
    "engagements",f.lead.engagementId
  );

  await f.request();

  const contact=await f.store.get(
    "contacts",f.lead.contactId
  );

  const engagement=await f.store.get(
    "engagements",f.lead.engagementId
  );

  expect(contact.version)
    .not.toBe(beforeContact.version);

  expect(engagement.version)
    .not.toBe(beforeEngagement.version);

  expect(contact.value.email)
    .toBe(beforeContact.value.email);

  expect(engagement.value.history)
    .toEqual(beforeEngagement.value.history);

  expect(engagement.value.stage)
    .toBe("TOUR_OFFERED");

  expect((await f.execute()).status)
    .toBe("associated");
});

test("coordinated command contains no raw contact snapshot",async()=>{

  const f=await commandFixture();

  await f.request();

  const command=await f.store.get(
    COMMAND_COLLECTION,
    commandId(f.crm.scope,id)
  );

  expect(command.value.dependencyProof)
    .toMatchObject({
      schemaVersion:1,
      revision:expect.stringMatching(
        /^[a-f0-9]{32}$/
      ),
      contactFingerprint:expect.stringMatching(
        /^[a-f0-9]{64}$/
      ),
      engagementFingerprint:expect.stringMatching(
        /^[a-f0-9]{64}$/
      )
    });

  expect(JSON.stringify(command.value))
    .not.toMatch(
      /fictional@example.test|Fictional Prospect/
    );
});

test("post-approval engagement changes prevent execution",async()=>{

  const f=await commandFixture();

  await f.request();

  const row=await f.store.get(
    "engagements",f.lead.engagementId
  );

  await f.store.replace(
    "engagements",f.lead.engagementId,{
      ...row.value,
      nextAction:"Fictional administrative update"
    },row.version
  );

  expect((await f.execute()).status)
    .toBe("requires-review");

  expect(await f.store.list("bookings"))
    .toHaveLength(0);
});

test("malformed coordinated dependency proof fails closed",async()=>{

  const f=await commandFixture();

  await f.request();

  const key=commandId(f.crm.scope,id);

  const row=await f.store.get(
    COMMAND_COLLECTION,key
  );

  await f.store.replace(
    COMMAND_COLLECTION,key,{
      ...row.value,
      dependencyProof:null
    },row.version
  );

  expect((await f.execute()).status)
    .toBe("requires-review");

  expect(await f.store.list("bookings"))
    .toHaveLength(0);
});

test("previously created command retains version-based validation",async()=>{

  const f=await commandFixture();

  await f.request();

  const key=commandId(f.crm.scope,id);

  const row=await f.store.get(
    COMMAND_COLLECTION,key
  );

  const contact=await f.store.get(
    "contacts",f.lead.contactId
  );

  const engagement=await f.store.get(
    "engagements",f.lead.engagementId
  );

  const legacy={
    ...row.value,
    candidate:{
      ...row.value.candidate,
      contactVersion:contact.version,
      engagementVersion:engagement.version
    }
  };

  delete legacy.dependencyProof;

  await f.store.replace(
    COMMAND_COLLECTION,key,
    legacy,row.version
  );

  expect((await f.execute()).status)
    .toBe("associated");
});

test("coordinated command rejects changed contact dependency revision",async()=>{

  const f=await commandFixture();

  await f.request();

  const row=await f.store.get(
    "contacts",f.lead.contactId
  );

  await f.store.replace(
    "contacts",f.lead.contactId,{
      ...row.value,
      dependencyRevision:
        "fictional-new-dependency"
    },row.version
  );

  expect((await f.execute()).status)
    .toBe("requires-review");

  expect(await f.store.list("bookings"))
    .toHaveLength(0);
});

const {
  manageContactIdentity,
  inspectContactIdentities
}=require("./alternateContactIdentities");

const {
  correctUnusedAlternateIdentity
}=require("./alternateIdentityCorrection");

const {
  makeCalendlyCandidateLookup
}=require("./calendlyCandidates");

const {
  reconciliationIdentityFingerprint
}=require("./calendlyReconciliationIdentity");

const alternateProviderEmail=
  "fictional-personal@example.test";

async function addProviderAlternate(f){

  const inspection=
    await inspectContactIdentities(
      f.crm,f.lead.contactId,{actor}
    );

  return manageContactIdentity(
    f.crm,f.lead.contactId,{
      action:"add",
      type:"email",
      value:alternateProviderEmail,
      purpose:"personal",
      expectedVersion:inspection.version,
      confirmed:true,
      reason:"Fictional personal Calendly identity"
    },{actor,now}
  );
}

async function alternateAssociationFixture(){

  let alternate;

  const f=await commandFixture({
    prepare:async fixture=>{

      alternate=await addProviderAlternate(
        fixture
      );

      fixture.inventory.appointments[0]
        .invitee.email=alternateProviderEmail;
    }
  });

  return {...f,alternate};
}

async function assertAssociationNotExecuted(f){

  expect(
    await f.store.list("bookings")
  ).toHaveLength(0);

  expect(
    (await f.crm.history(
      f.lead.engagementId
    )).stage
  ).toBe("TOUR_OFFERED");
}

test("alternate identity creates candidate for canonical prospect",async()=>{

  const f=await fixture();

  await addProviderAlternate(f);

  f.inventory.appointments[0]
    .invitee.email=alternateProviderEmail;

  const result=await f.build();

  expect(result.candidates)
    .toHaveLength(1);

  expect(result.candidates[0])
    .toMatchObject({
      bookingId:id,
      contactId:f.lead.contactId,
      engagementId:f.lead.engagementId,
      providerIdentityFingerprint:
        reconciliationIdentityFingerprint(
          f.crm.scope,
          alternateProviderEmail
        )
    });

  expect(
    JSON.stringify(result)
  ).not.toContain(
    alternateProviderEmail
  );

  await assertAssociationNotExecuted(f);
});

test("landlord approves and worker associates alternate email appointment",async()=>{

  const f=await alternateAssociationFixture();

  expect(f.inspection.engagementId)
    .toBe(f.lead.engagementId);

  expect((await f.request()).status)
    .toBe("pending");

  await assertAssociationNotExecuted(f);

  expect((await f.execute()).status)
    .toBe("associated");

  const booking=await f.store.get(
    "bookings",id
  );

  expect(booking.value)
    .toMatchObject({
      provider:"calendly",
      engagementId:f.lead.engagementId,
      status:"scheduled",
      crmSyncStatus:"completed",
      providerIdentityFingerprint:
        reconciliationIdentityFingerprint(
          f.crm.scope,
          alternateProviderEmail
        )
    });

  expect(
    (await f.crm.history(
      f.lead.engagementId
    )).stage
  ).toBe("TOUR_SCHEDULED");

  expect(await f.store.list("contacts"))
    .toHaveLength(1);
});

test("alternate association preserves contact identity consent and history",async()=>{

  const f=await alternateAssociationFixture();

  const before=await f.store.get(
    "contacts",f.lead.contactId
  );

  const engagementBefore=await f.crm.history(
    f.lead.engagementId
  );

  await f.request();

  expect((await f.execute()).status)
    .toBe("associated");

  const after=await f.store.get(
    "contacts",f.lead.contactId
  );

  expect(after.value.email)
    .toBe(before.value.email);

  expect(after.value.alternateIdentities)
    .toEqual(before.value.alternateIdentities);

  expect(after.value.consent)
    .toEqual(before.value.consent);

  expect(after.value.identityEpoch)
    .toBe(before.value.identityEpoch);

  const engagementAfter=await f.crm.history(
    f.lead.engagementId
  );

  expect(engagementAfter.history.slice(0,-1))
    .toEqual(engagementBefore.history);

  expect(engagementAfter.contactId)
    .toBe(f.lead.contactId);

  const authentication=
    await makeCalendlyCandidateLookup(
      f.crm
    )({
      email:alternateProviderEmail,
      propertyId:"virginia"
    });

  expect(authentication.contacts)
    .toHaveLength(0);
});

test("provider switch to another valid identity invalidates prior approval",async()=>{

  const f=await alternateAssociationFixture();

  await f.request();

  // Both addresses belong to the same prospect.
  // Approval nevertheless applies to the exact
  // provider identity originally verified.

  f.inventory.appointments[0]
    .invitee.email=email;

  const result=await f.execute();

  expect(result)
    .toMatchObject({
      status:"requires-review",
      reason:"provider-identity-changed"
    });

  await assertAssociationNotExecuted(f);
});

test("retiring alternate identity after approval prevents association",async()=>{

  const f=await alternateAssociationFixture();

  await f.request();

  const inspection=
    await inspectContactIdentities(
      f.crm,f.lead.contactId,{actor}
    );

  await manageContactIdentity(
    f.crm,f.lead.contactId,{
      action:"retire",
      identityId:f.alternate.identityId,
      expectedVersion:inspection.version,
      confirmed:true,
      reason:"Fictional retired provider identity"
    },{actor,now}
  );

  expect((await f.execute()).status)
    .toBe("requires-review");

  await assertAssociationNotExecuted(f);
});

test("conflicting ownership introduced after approval prevents association",async()=>{

  const f=await alternateAssociationFixture();

  await f.request();

  const conflictId="c_"+"d".repeat(40);

  await f.store.create(
    "contacts",conflictId,{
      id:conflictId,
      scope:f.crm.scope,
      name:"Fictional Conflicting Prospect",
      email:alternateProviderEmail,
      phone:""
    }
  );

  expect((await f.execute()).status)
    .toBe("requires-review");

  await assertAssociationNotExecuted(f);
});

test("suspension after alternate approval prevents association",async()=>{

  const f=await alternateAssociationFixture();

  await f.request();

  const {
    suspendPrimaryIdentity
  }=require("./contactIdentitySuspension");

  const row=await f.store.get(
    "contacts",f.lead.contactId
  );

  await suspendPrimaryIdentity(
    f.crm,f.lead.contactId,{
      type:"email",
      expectedVersion:row.version,
      confirmed:true,
      reason:"Fictional suspended provider identity"
    },{actor,now}
  );

  expect((await f.execute()).status)
    .toBe("requires-review");

  await assertAssociationNotExecuted(f);
});

test("pending association protects alternate identity against permanent deletion",async()=>{

  const f=await alternateAssociationFixture();

  await f.request();

  const inspection=
    await inspectContactIdentities(
      f.crm,f.lead.contactId,{actor}
    );

  await expect(
    correctUnusedAlternateIdentity(
      f.crm,f.lead.contactId,{
        action:"delete-incorrect",
        identityId:f.alternate.identityId,
        expectedVersion:inspection.version,
        confirmed:true,
        reason:"Fictional attempted deletion"
      },{actor,now}
    )
  ).rejects.toMatchObject({
    status:409
  });

  expect((await f.execute()).status)
    .toBe("associated");
});

test("completed association protects historical provider identity",async()=>{

  const f=await alternateAssociationFixture();

  await f.request();

  expect((await f.execute()).status)
    .toBe("associated");

  const inspection=
    await inspectContactIdentities(
      f.crm,f.lead.contactId,{actor}
    );

  await expect(
    correctUnusedAlternateIdentity(
      f.crm,f.lead.contactId,{
        action:"delete-incorrect",
        identityId:f.alternate.identityId,
        expectedVersion:inspection.version,
        confirmed:true,
        reason:"Fictional attempted deletion"
      },{actor,now}
    )
  ).rejects.toMatchObject({
    status:409
  });

  const booking=await f.store.get(
    "bookings",id
  );

  expect(booking.value.status)
    .toBe("scheduled");
});

async function removeProviderFingerprint(f){

  const key=commandId(f.crm.scope,id);

  const row=await f.store.get(
    COMMAND_COLLECTION,key
  );

  const legacy={
    ...row.value,
    candidate:{
      ...row.value.candidate
    }
  };

  delete legacy.candidate.providerIdentityFingerprint;

  await f.store.replace(
    COMMAND_COLLECTION,key,
    legacy,row.version
  );
}

test("legacy primary-only command remains executable",async()=>{

  const f=await commandFixture();

  await f.request();

  await removeProviderFingerprint(f);

  expect((await f.execute()).status)
    .toBe("associated");
});

test("legacy command cannot gain alternate identity authority",async()=>{

  const f=await alternateAssociationFixture();

  await f.request();

  await removeProviderFingerprint(f);

  expect((await f.execute()).status)
    .toBe("requires-review");

  await assertAssociationNotExecuted(f);
});

test("alternate association does not persist raw provider email in command or booking",async()=>{

  const f=await alternateAssociationFixture();

  await f.request();

  const command=await f.store.get(
    COMMAND_COLLECTION,
    commandId(f.crm.scope,id)
  );

  expect(JSON.stringify(command.value))
    .not.toContain(alternateProviderEmail);

  expect((await f.execute()).status)
    .toBe("associated");

  const booking=await f.store.get(
    "bookings",id
  );

  expect(JSON.stringify(booking.value))
    .not.toContain(alternateProviderEmail);
});

test("repeated alternate association execution creates only one booking",async()=>{

  const f=await alternateAssociationFixture();

  await f.request();

  expect((await f.execute()).status)
    .toBe("associated");

  expect((await f.execute()).status)
    .toBe("unchanged");

  expect(await f.store.list("bookings"))
    .toHaveLength(1);

  const engagement=await f.crm.history(
    f.lead.engagementId
  );

  expect(
    engagement.history.filter(
      entry=>entry.operation===
        "landlord-approved-association"
    )
  ).toHaveLength(1);
});
