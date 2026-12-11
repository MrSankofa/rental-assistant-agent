"use strict";

const {CRM}=require("./workflows");

const {
  MemoryStore,
  StoreConflict
}=require("./storage");

const {
  createManualProspect
}=require("./manualProspects");

const {
  persistAtomicPublicInquiry
}=require("./atomicPublicIntake");

const {
  identityId,
  resolveIdentity
}=require("./contactIdentityRegistry");

const {
  equivalentPhone,
  preparePhoneOwnershipWrites
}=require("./phoneOwnershipWrites");

const {
  suspendPrimaryIdentity
}=require("./contactIdentitySuspension");

const scope="rental-staging";

const actor="staff:accounts.google.com:123456789";

const canonical="+12025550100";

const equivalents=[
  canonical,
  "12025550100",
  "2025550100"
];

function fixture(coordinated=false){

  return new CRM(
    new MemoryStore({
      dependencyCoordination:coordinated,
      authenticationGenerationCoordination:coordinated,
      scope
    }),
    scope
  );
}

function manualInput(phone,overrides={}){

  return {
    name:"Fictional Phone Intake",
    email:"",
    phone,
    source:"Phone",
    externalReference:"",
    targetId:"virginia",
    interest:"General inquiry",
    recordingConfirmed:true,
    ...overrides
  };
}

function publicInput(phone,overrides={}){

  return {
    contact:{
      name:"Fictional Phone Intake",
      email:"",
      phone,
      preferredChannel:"none"
    },
    targetId:"virginia",
    source:"rental-assistant-live-form",
    interest:"General inquiry",
    consent:{
      recording:true,
      email:false,
      sms:false
    },
    ...overrides
  };
}

const manual=(crm,phone,overrides={})=>
  createManualProspect(
    crm,
    manualInput(phone,overrides),
    {actor}
  );

const publicIntake=(crm,phone,overrides={})=>
  persistAtomicPublicInquiry(
    crm,
    publicInput(phone,overrides)
  );

async function expectOneOwner(crm){

  const contacts=await crm.store.list("contacts");

  expect(contacts).toHaveLength(1);

  const contactId=contacts[0].id;

  for(const phone of equivalents){

    const id=identityId(scope,{
      type:"phone",
      value:phone
    });

    const row=await crm.store.get(
      "contactidentities",id
    );

    expect(row.value.contactId).toBe(contactId);

    expect(
      (await resolveIdentity(crm,{
        type:"phone",
        value:phone
      })).contactId
    ).toBe(contactId);
  }

  return contactId;
}

async function forceConcurrentPreparation(
  crm,
  operations
){

  // Hold both independently prepared batches before
  // their first commit. This forces an actual race.

  const commit=crm.store.commit.bind(
    crm.store
  );

  let arrivals=0;
  let release;

  const barrier=new Promise(resolve=>{
    release=resolve;
  });

  crm.store.commit=async function(
    writes,options
  ){

    if(arrivals<2){

      arrivals++;

      if(arrivals===2){
        release();
      }

      await barrier;
    }

    return commit(writes,options);
  };

  const timeout=setTimeout(release,1000);

  try{

    const results=await Promise.allSettled(
      operations.map(operation=>operation())
    );

    expect(arrivals).toBe(2);

    return results;

  }finally{

    clearTimeout(timeout);
    crm.store.commit=commit;
  }
}

describe("Phone ownership planning",()=>{

  test.each(equivalents)(
    "recognizes equivalent phone %s",
    phone=>{

      expect(
        equivalentPhone(canonical,phone)
      ).toBe(true);
    }
  );

  test("does not equate different phone numbers",()=>{

    expect(equivalentPhone(
      canonical,
      "+12025550101"
    )).toBe(false);
  });

  test("does not equate missing phones",()=>{

    expect(
      equivalentPhone(canonical,"")
    ).toBe(false);
  });

  test("invalid phone input fails closed",()=>{

    expect(
      equivalentPhone(canonical,"invalid")
    ).toBe(false);
  });

  test("planner claims every equivalent key",async()=>{

    const crm=fixture();

    const plan=await preparePhoneOwnershipWrites({
      crm,
      contactId:"c_"+"a".repeat(40),
      phone:canonical,
      actor,
      timestamp:"2026-12-11T00:00:00.000Z"
    });

    expect(plan.writes).toHaveLength(3);
    expect(plan.guards).toHaveLength(0);

    expect(plan.writes.every(
      write=>write.operation==="create"
    )).toBe(true);
  });

  test("existing claims become version assertions",async()=>{

    const crm=fixture();

    const first=await manual(crm,canonical);

    const plan=await preparePhoneOwnershipWrites({
      crm,
      contactId:first.contactId,
      phone:"2025550100",
      actor,
      timestamp:"2026-12-11T00:00:00.000Z"
    });

    expect(plan.writes).toHaveLength(0);
    expect(plan.guards).toHaveLength(3);

    expect(plan.guards.every(
      write=>
        write.operation==="assertVersion" &&
        typeof write.expectedVersion==="string"
    )).toBe(true);
  });

  test("planner rejects foreign ownership",async()=>{

    const crm=fixture();

    await manual(crm,canonical);

    await expect(
      preparePhoneOwnershipWrites({
        crm,
        contactId:"c_"+"b".repeat(40),
        phone:"2025550100",
        actor,
        timestamp:"2026-12-11T00:00:00.000Z"
      })
    ).rejects.toHaveProperty("status",409);
  });

});

describe("Equivalent phone intake",()=>{

  test("manual intake claims all representations",async()=>{

    const crm=fixture();

    await manual(crm,"2025550100");

    await expectOneOwner(crm);
  });

  test("public intake claims all representations",async()=>{

    const crm=fixture();

    await publicIntake(crm,"12025550100");

    await expectOneOwner(crm);
  });

  test("manual intake reuses equivalent phone",async()=>{

    const crm=fixture();

    const first=await manual(crm,canonical);

    const second=await manual(
      crm,"2025550100"
    );

    expect(second.contactId)
      .toBe(first.contactId);

    expect(second.contactCreated)
      .toBe(false);

    await expectOneOwner(crm);
  });

  test("public intake reuses equivalent phone",async()=>{

    const crm=fixture();

    const first=await manual(crm,canonical);

    await publicIntake(
      crm,"2025550100"
    );

    expect(await expectOneOwner(crm))
      .toBe(first.contactId);
  });

  test("manual intake reuses existing public owner",async()=>{

    const crm=fixture();

    await publicIntake(crm,canonical);

    const result=await manual(
      crm,"2025550100"
    );

    expect(result.contactCreated).toBe(false);

    expect(await expectOneOwner(crm))
      .toBe(result.contactId);
  });

  test("equivalent formatting does not replace stored phone",async()=>{

    const crm=fixture();

    const first=await manual(crm,canonical);

    await manual(crm,"2025550100");

    const row=await crm.store.get(
      "contacts",first.contactId
    );

    expect(row.value.phone).toBe(canonical);
  });

  test("equivalent public intake does not upgrade consent",async()=>{

    const crm=fixture();

    const first=await manual(crm,canonical);

    const before=await crm.store.get(
      "contacts",first.contactId
    );

    await publicIntake(
      crm,"2025550100",{
        consent:{
          recording:true,
          email:true,
          sms:true
        }
      }
    );

    const after=await crm.store.get(
      "contacts",first.contactId
    );

    expect(after.value.consent)
      .toEqual(before.value.consent);
  });

  test("identical manual intake remains read-only",async()=>{

    const crm=fixture(true);

    const first=await manual(crm,canonical);

    const before=await crm.store.get(
      "contacts",first.contactId
    );

    const commit=jest.spyOn(
      crm.store,"commit"
    );

    await manual(crm,"2025550100");

    expect(commit).not.toHaveBeenCalled();

    expect(await crm.store.get(
      "contacts",first.contactId
    )).toEqual(before);
  });

  test("suspended phone blocks manual intake aliases",async()=>{

    const crm=fixture();

    const first=await manual(crm,canonical);

    const row=await crm.store.get(
      "contacts",first.contactId
    );

    await suspendPrimaryIdentity(
      crm,first.contactId,{
        type:"phone",
        expectedVersion:row.version,
        confirmed:true,
        reason:"Fictional incorrect phone"
      },{actor}
    );

    await expect(
      manual(crm,"2025550100")
    ).rejects.toHaveProperty("status",409);

    expect(
      await crm.store.list("contacts")
    ).toHaveLength(1);
  });

  test("suspended phone blocks public intake aliases",async()=>{

    const crm=fixture();

    const first=await manual(crm,canonical);

    const row=await crm.store.get(
      "contacts",first.contactId
    );

    await suspendPrimaryIdentity(
      crm,first.contactId,{
        type:"phone",
        expectedVersion:row.version,
        confirmed:true,
        reason:"Fictional incorrect phone"
      },{actor}
    );

    await expect(
      publicIntake(crm,"2025550100")
    ).rejects.toHaveProperty("status",409);

    expect(
      await crm.store.list("contacts")
    ).toHaveLength(1);
  });

});

describe.each([false,true])(
  "Forced concurrent phone intake with coordination=%s",
  coordinated=>{

    test("concurrent manual aliases preserve one owner",async()=>{

      const crm=fixture(coordinated);

      const results=await forceConcurrentPreparation(
        crm,[
          ()=>manual(crm,canonical),
          ()=>manual(crm,"2025550100")
        ]
      );

      expect(results.every(
        result=>result.status==="fulfilled"
      )).toBe(true);

      await expectOneOwner(crm);
    });

    test("concurrent public aliases preserve one owner",async()=>{

      const crm=fixture(coordinated);

      const results=await forceConcurrentPreparation(
        crm,[
          ()=>publicIntake(crm,canonical),
          ()=>publicIntake(crm,"2025550100")
        ]
      );

      expect(results.every(
        result=>result.status==="fulfilled"
      )).toBe(true);

      await expectOneOwner(crm);
    });

    test("public and manual writers share ownership",async()=>{

      const crm=fixture(coordinated);

      const results=await forceConcurrentPreparation(
        crm,[
          ()=>manual(crm,canonical),
          ()=>publicIntake(crm,"2025550100")
        ]
      );

      expect(results.every(
        result=>result.status==="fulfilled"
      )).toBe(true);

      await expectOneOwner(crm);
    });

    test("conflicting names cannot create duplicate owners",async()=>{

      const crm=fixture(coordinated);

      const results=await forceConcurrentPreparation(
        crm,[
          ()=>manual(crm,canonical),
          ()=>manual(
            crm,"2025550100",{
              name:"Different Fictional Prospect"
            }
          )
        ]
      );

      expect(results.filter(
        result=>result.status==="fulfilled"
      )).toHaveLength(1);

      const rejected=results.find(
        result=>result.status==="rejected"
      );

      expect(rejected.reason.status).toBe(409);

      await expectOneOwner(crm);
    });

  }
);

describe("Atomic ownership rollback",()=>{

  test("failed intake cannot leave orphan registry claims",async()=>{

    const crm=fixture();

    const commit=crm.store.commit.bind(
      crm.store
    );

    crm.store.commit=async writes=>{

      // Introduce an impossible precondition in the
      // same atomic batch.

      return commit([
        ...writes,
        {
          operation:"assertVersion",
          collection:"contacts",
          id:"c_"+"f".repeat(40),
          expectedVersion:"missing-version"
        }
      ]);
    };

    await expect(
      manual(crm,canonical)
    ).rejects.toHaveProperty("status",409);

    expect(await crm.store.list(
      "contacts"
    )).toHaveLength(0);

    expect(await crm.store.list(
      "contactidentities"
    )).toHaveLength(0);

    expect(await crm.store.list(
      "engagements"
    )).toHaveLength(0);
  });

});
