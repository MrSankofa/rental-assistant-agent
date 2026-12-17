"use strict";

const {MemoryStore}=require("./storage");

const {
  readDependencyRevision
}=require("./dependencyRevision");

const {
  inspectCoordinatedIdentityEvidence
}=require("./coordinatedIdentityEvidence");

const scope="rental-staging";
const contactId="c_"+"a".repeat(40);

const identity={
  type:"email",
  value:"fictional@example.test"
};

const now=new Date("2026-12-16T20:00:00Z");

async function fixture(coordinated=true){

  const store=new MemoryStore({
    scope,
    dependencyCoordination:coordinated,
    authenticationGenerationCoordination:coordinated
  });

  await store.create("contacts",contactId,{
    id:contactId,
    scope,
    email:identity.value,
    phone:"",
    consent:{
      email:false,
      sms:false
    }
  });

  return {scope,store};
}

function inspect(crm,options={}){

  return inspectCoordinatedIdentityEvidence(
    crm,contactId,identity,{
      now,
      ...options
    }
  );
}

describe("Single-operator coordinated identity evidence",()=>{

  test("captures a stable dependency revision",async()=>{

    const crm=await fixture();

    const revision=await readDependencyRevision(
      crm.store
    );

    const result=await inspect(crm);

    expect(result.coordination).toMatchObject({
      enabled:true,
      stable:true,
      localInventoryComplete:true,
      expectedDependencyRevision:revision
    });

    expect(result.coverageComplete).toBe(false);
  });

  test("inspection does not modify records",async()=>{

    const crm=await fixture();

    const before=await crm.store.get(
      "contacts",contactId
    );

    const revision=await readDependencyRevision(
      crm.store
    );

    await inspect(crm);

    expect(
      await crm.store.get("contacts",contactId)
    ).toEqual(before);

    expect(
      await readDependencyRevision(crm.store)
    ).toEqual(revision);

    expect(
      await crm.store.list("audits")
    ).toEqual([]);
  });

  test("uncoordinated storage remains protected",async()=>{

    const crm=await fixture(false);

    const result=await inspect(crm);

    expect(result.coordination.enabled)
      .toBe(false);

    expect(result.coordination.stable)
      .toBe(false);

    expect(result.coverageComplete)
      .toBe(false);
  });

  test("automated dependency changes invalidate inspection",async()=>{

    const crm=await fixture();

    const list=crm.store.list.bind(crm.store);

    let changed=false;

    crm.store.list=async(collection,limit)=>{

      const records=await list(
        collection,limit
      );

      if(collection==="contacts" && !changed){

        changed=true;

        await crm.store.create(
          "tasks","fictional-task",{
            id:"fictional-task",
            scope,
            contactId,
            status:"pending"
          }
        );
      }

      return records;
    };

    const result=await inspect(crm);

    expect(result.coordination.stable)
      .toBe(false);

    expect(
      result.coordination.expectedDependencyRevision
    ).toBeNull();

    expect(result.observations).toContainEqual(
      expect.objectContaining({
        code:"DEPENDENCY_REVISION_CHANGED"
      })
    );
  });

  test("unavailable collections invalidate completeness",async()=>{

    const crm=await fixture();

    const list=crm.store.list.bind(crm.store);

    crm.store.list=async(collection,limit)=>{

      if(collection==="bookings"){
        throw Error("Synthetic storage failure");
      }

      return list(collection,limit);
    };

    const result=await inspect(crm);

    expect(
      result.coordination.localInventoryComplete
    ).toBe(false);

    expect(
      result.coordination.expectedDependencyRevision
    ).toBeNull();
  });

  test("bounded inventory overflow is not complete coverage",async()=>{

    const crm=await fixture();

    const list=crm.store.list.bind(crm.store);

    crm.store.list=async(collection,limit)=>{

      if(collection==="bookings"){

        return Array.from(
          {length:1001},
          (_,i)=>({
            id:"fictional-"+i,
            status:"completed"
          })
        );
      }

      return list(collection,limit);
    };

    const result=await inspect(crm);

    expect(
      result.coordination.localInventoryComplete
    ).toBe(false);
  });

  test("active bookings remain protected",async()=>{

    const crm=await fixture();

    await crm.store.create(
      "bookings","fictional-booking",{
        id:"fictional-booking",
        contactId,
        status:"scheduled"
      }
    );

    const result=await inspect(crm);

    expect(result.activeAppointmentDependency)
      .toBe(true);

    expect(result.coverageComplete)
      .toBe(false);
  });

  test("historical delivery remains protected",async()=>{

    const crm=await fixture();

    await crm.store.create(
      "tasks","fictional-delivery",{
        id:"fictional-delivery",
        contactId,
        delivery:{
          status:"sent"
        }
      }
    );

    const result=await inspect(crm);

    expect(result.historicalUsage)
      .toBe(true);
  });

  test("request flags cannot certify provider coverage",async()=>{

    const crm=await fixture();

    const result=await inspect(crm,{
      coverageComplete:true,
      providerCoverageVerified:true,
      writerCoverageVerified:true
    });

    expect(result.coverageComplete)
      .toBe(false);
  });

  test("stale dependency revision prevents an atomic update",async()=>{

    const crm=await fixture();

    const result=await inspect(crm);

    await crm.store.create(
      "tasks","fictional-new-task",{
        id:"fictional-new-task",
        contactId,
        status:"pending"
      }
    );

    const row=await crm.store.get(
      "contacts",contactId
    );

    await expect(crm.store.commit([
      {
        operation:"replace",
        collection:"contacts",
        id:contactId,
        expectedVersion:row.version,
        value:{
          ...row.value,
          name:"Fictional Changed Name"
        }
      }
    ],{
      expectedDependencyRevision:
        result.coordination.expectedDependencyRevision
    })).rejects.toHaveProperty(
      "name","StoreConflict"
    );

    expect(
      await crm.store.get("contacts",contactId)
    ).toEqual(row);
  });

});
