"use strict";

const {
  MemoryStore,
  FirestoreStore
}=require("./storage");

const {
  correctionTransactionEvidence
}=require("./correctionTransactionEvidence");

const {
  readDependencyRevision
}=require("./dependencyRevision");

const {
  serviceCorrectionAvailable
}=require("./identityCorrectionExecution");

const scope="rental-staging";

const contactId="c_"+"a".repeat(40);

const identity={
  type:"email",
  value:"incorrect@example.test"
};

const now=new Date("2026-12-16T20:15:00Z");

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

function inspect(crm){

  return correctionTransactionEvidence(
    crm,contactId,identity,{now}
  );
}

function managed({
  databaseId="rental-integration-test",
  projectId="altruistic-platform",
  targetScope=scope,
  coordinated=true
}={}){

  return {
    scope:targetScope,
    store:new FirestoreStore({
      projectId,
      databaseId,
      scope:targetScope,
      dependencyCoordination:coordinated,
      authenticationGenerationCoordination:coordinated,
      fetchFn:async()=>{

        throw Error("Network prohibited");
      }
    })
  };
}

describe("Correction transaction dependency evidence",()=>{

  test("returns the stable revision for the atomic commit",async()=>{

    const crm=await fixture();

    const result=await inspect(crm);

    expect(result.allowed).toBe(true);

    expect(
      result.coordinationOptions
        .expectedDependencyRevision
    ).toEqual(
      await readDependencyRevision(crm.store)
    );
  });

  test("isolated uncoordinated memory fixtures remain supported",async()=>{

    const crm=await fixture(false);

    const result=await inspect(crm);

    expect(result.allowed).toBe(true);
    expect(result.coordinationOptions).toEqual({});
  });

  test("rejects a dependency change during inspection",async()=>{

    const crm=await fixture();

    const original=crm.store.list.bind(crm.store);

    let changed=false;

    crm.store.list=async(collection,limit)=>{

      const rows=await original(collection,limit);

      if(collection==="contacts" && !changed){

        changed=true;

        await crm.store.create(
          "tasks","fictional-concurrent-task",{
            id:"fictional-concurrent-task",
            scope,
            contactId,
            status:"pending"
          }
        );
      }

      return rows;
    };

    const result=await inspect(crm);

    expect(result.allowed).toBe(false);
  });

  test("rejects unavailable collection evidence",async()=>{

    const crm=await fixture();

    const original=crm.store.list.bind(crm.store);

    crm.store.list=async(collection,limit)=>{

      if(collection==="bookings"){

        throw Error("Fictional unavailable inventory");
      }

      return original(collection,limit);
    };

    expect(
      (await inspect(crm)).allowed
    ).toBe(false);
  });

  test("protects historical communication",async()=>{

    const crm=await fixture();

    await crm.store.create(
      "tasks","fictional-delivery",{
        id:"fictional-delivery",
        scope,
        contactId,
        delivery:{status:"sent"}
      }
    );

    expect(
      (await inspect(crm)).allowed
    ).toBe(false);
  });

  test("protects active appointments",async()=>{

    const crm=await fixture();

    await crm.store.create(
      "bookings","fictional-booking",{
        id:"fictional-booking",
        scope,
        contactId,
        status:"scheduled"
      }
    );

    expect(
      (await inspect(crm)).allowed
    ).toBe(false);
  });

  test("protects active authentication",async()=>{

    const crm=await fixture();

    await crm.store.create(
      "prospect-auth-requests",
      "fictional-auth",{
        id:"fictional-auth",
        scope,
        email:identity.value,
        status:"pending",
        expiresAt:"2026-12-16T21:00:00Z"
      }
    );

    expect(
      (await inspect(crm)).allowed
    ).toBe(false);
  });

  test("protects unattributed authentication processing",async()=>{

    const crm=await fixture();

    await crm.store.create(
      "prospect-auth-requests",
      "fictional-processing",{
        id:"fictional-processing",
        scope,
        status:"processing"
      }
    );

    expect(
      (await inspect(crm)).allowed
    ).toBe(false);
  });

  test("rejects incomplete coordination capabilities",async()=>{

    const crm=await fixture();

    crm.store.authenticationGenerationCoordination=false;

    expect(
      (await inspect(crm)).allowed
    ).toBe(false);
  });

  test("inspection cannot mutate the contact",async()=>{

    const crm=await fixture();

    const before=await crm.store.get(
      "contacts",contactId
    );

    await inspect(crm);

    expect(
      await crm.store.get("contacts",contactId)
    ).toEqual(before);
  });

  test("dedicated coordinated integration service is eligible",()=>{

    expect(
      serviceCorrectionAvailable(managed())
    ).toBe(true);
  });

  test("uncoordinated managed integration service is blocked",()=>{

    expect(
      serviceCorrectionAvailable(
        managed({coordinated:false})
      )
    ).toBe(false);
  });

  test.each([
    "rental-email-staging",
    "rental-leads-prod",
    "(default)"
  ])("application database remains blocked: %s",databaseId=>{

    expect(
      serviceCorrectionAvailable(
        managed({databaseId})
      )
    ).toBe(false);
  });

  test("other project remains blocked",()=>{

    expect(
      serviceCorrectionAvailable(
        managed({projectId:"another-project"})
      )
    ).toBe(false);
  });

  test("live scope remains blocked",()=>{

    expect(
      serviceCorrectionAvailable(
        managed({targetScope:"rental-live"})
      )
    ).toBe(false);
  });

  test("untrusted store cannot obtain managed execution",()=>{

    expect(
      serviceCorrectionAvailable({
        scope,
        store:{
          databaseId:"rental-integration-test",
          dependencyCoordination:true,
          authenticationGenerationCoordination:true
        }
      })
    ).toBe(false);
  });

});
