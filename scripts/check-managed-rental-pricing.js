"use strict";

const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const {execFileSync}=require("node:child_process");

const {
  FirestoreStore
}=require("../src/crm/storage");

const {
  getOffering,
  updateOffering
}=require("../src/crm/rentalInventory");

const {
  defaultDearbornFinancialConfiguration
}=require("../src/crm/rentalFinancialConfiguration");

const {
  readAgentInventory
}=require("../src/agent/liveRentalInventory");

const {
  renderFinancialResponse
}=require("../src/agent/financialResponseGrounding");

const PROJECT="altruistic-platform";
const DATABASE="rental-integration-test";

const ACCOUNT=
  "rental-integration-test@"+
  "altruistic-platform.iam.gserviceaccount.com";

const ACTOR=
  "staff:accounts.google.com:123456789012";

const OFFERING="ziegler-home";

const COLLECTIONS=[
  "rentalinventory",
  "audits"
];

function verifyEnvironment(){

  assert.equal(
    process.env.MANAGED_PRICING_APPROVAL,
    "VERIFY_ISOLATED_MANAGED_PRICING"
  );

  assert.equal(
    process.env.GOOGLE_CLOUD_PROJECT,
    PROJECT
  );

  assert.equal(
    process.env.CRM_DATABASE,
    DATABASE
  );

  assert.equal(
    process.env.CRM_SCOPE,
    "rental-staging"
  );

  assert.ok(
    !process.env.FIRESTORE_EMULATOR_HOST
  );
}

function createNamespace(){

  return "p30pricing-"+
    crypto.randomUUID().replace(/-/g,"").slice(0,28);
}

function createStore(namespace){

  assert.match(
    namespace,
    /^p30pricing-[a-f0-9]{28}$/
  );

  const store=new FirestoreStore({
    projectId:PROJECT,
    databaseId:DATABASE,
    scope:namespace,
    dependencyCoordination:false,
    authenticationGenerationCoordination:false
  });

  const expected=
    "https://firestore.googleapis.com/v1/projects/"+
    PROJECT+"/databases/"+DATABASE+
    "/documents/scopes/"+namespace;

  assert.equal(store.base,expected);
  assert.equal(store.databaseId,DATABASE);
  assert.equal(store.emulator,false);

  // Obtain short-lived credentials for the dedicated
  // integration-test identity. Never log the token.

  store.bearer=async()=>{

    if(
      store.token &&
      Date.now()<store.tokenUntil
    ){
      return store.token;
    }

    const token=execFileSync(
      "gcloud",[
        "auth","print-access-token",
        "--project="+PROJECT,
        "--impersonate-service-account="+ACCOUNT,
        "--quiet"
      ],
      {
        encoding:"utf8",
        timeout:30000,
        stdio:["ignore","pipe","pipe"]
      }
    ).trim();

    assert.ok(token.length>20);

    store.token=token;
    store.tokenUntil=Date.now()+600000;

    return token;
  };

  return store;
}

function guardStore(store,namespace){

  const attempted=new Map();

  const originalCommit=store.commit.bind(store);

  function verifyTarget(collection,id){

    assert.ok(
      COLLECTIONS.includes(collection),
      "Unexpected collection"
    );

    assert.match(
      id,
      /^[a-zA-Z0-9_-]{8,120}$/
    );

    if(collection==="rentalinventory"){
      assert.equal(id,OFFERING);
    }
  }

  // This application workflow must use atomic commits.

  store.create=async()=>{
    throw Error("Direct create is forbidden");
  };

  store.replace=async()=>{
    throw Error("Direct replace is forbidden");
  };

  store.commit=async(writes,options)=>{

    assert.ok(
      Array.isArray(writes) && writes.length>0
    );

    const prepared=[];

    for(const write of writes){

      verifyTarget(
        write.collection,write.id
      );

      assert.ok(
        ["create","replace"].includes(
          write.operation
        )
      );

      if(write.operation==="replace"){

        const current=await store.get(
          write.collection,write.id
        );

        assert.ok(current);

        assert.equal(
          current.value.acceptanceNamespace,
          namespace
        );
      }

      prepared.push({
        ...write,
        value:{
          ...write.value,
          acceptanceNamespace:namespace
        }
      });

      attempted.set(
        write.collection+"/"+write.id,
        {
          collection:write.collection,
          id:write.id
        }
      );
    }

    return originalCommit(prepared,options);
  };

  async function cleanup(){

    for(
      const {collection,id}
      of [...attempted.values()].reverse()
    ){

      const row=await store.get(
        collection,id
      );

      if(!row)continue;

      assert.equal(
        row.value.acceptanceNamespace,
        namespace
      );

      await originalCommit([{
        operation:"delete",
        collection,
        id,
        expectedVersion:row.version
      }]);

      assert.equal(
        await store.get(collection,id),
        null
      );
    }

    for(const collection of COLLECTIONS){

      assert.deepEqual(
        await store.list(collection,1001),
        []
      );
    }

    console.log("ISOLATED_NAMESPACE_CLEANUP_PASS");
  }

  return {cleanup};
}

function body(overrides={}){

  return {
    rentCents:155000,
    acceptingInquiries:true,
    moveInStatus:"future",
    availableFrom:"2026-12-26",
    acceptingTourRequests:true,
    acceptingApplications:false,
    listingUrl:null,
    confirmed:true,
    expectedVersion:null,

    financialConfiguration:
      defaultDearbornFinancialConfiguration(),

    ...overrides
  };
}

function updatedFinancialConfiguration(){

  return {
    ...defaultDearbornFinancialConfiguration(),
    depositCents:140000,
    monthlyPetRentCents:12500,
    applicationFeeCents:4500,
    earliestShowing:"2026-12-24"
  };
}

async function publish(crm,input){

  return updateOffering(
    crm,OFFERING,input,{actor:ACTOR}
  );
}

async function answer(crm,question){

  return renderFinancialResponse({
    question,
    answer:"Unverified model claim: $999.",
    inventory:await readAgentInventory(crm),
    verifiedProspect:{
      propertyId:"ziegler"
    },
    followUpFormAvailable:true
  });
}

async function scenario(name,operation){

  await operation();

  console.log(
    "SCENARIO="+name+" PASS"
  );
}

async function main(){

  verifyEnvironment();

  const namespace=createNamespace();

  console.log(
    "ACCEPTANCE_NAMESPACE="+namespace
  );

  const store=createStore(namespace);

  // Keep the real application's logical scope while
  // isolating the physical Firestore documents.

  const crm={
    scope:"rental-staging",
    store
  };

  const guard=guardStore(store,namespace);

  let first;
  let latest;

  try{

    await scenario(
      "M01_EMPTY_NAMESPACE",
      async()=>{

        for(const collection of COLLECTIONS){

          assert.deepEqual(
            await store.list(collection),
            []
          );
        }
      }
    );

    await scenario(
      "M02_UNPUBLISHED_DEFAULT",
      async()=>{

        const offering=await getOffering(
          crm,OFFERING
        );

        assert.equal(
          offering.financialConfigurationPublished,
          false
        );

        assert.equal(
          offering.financialConfiguration.depositCents,
          150000
        );
      }
    );

    await scenario(
      "M03_INITIAL_PUBLICATION",
      async()=>{

        first=await publish(crm,body());

        assert.equal(first.rentCents,155000);

        assert.equal(
          first.financialConfigurationPublished,
          true
        );

        assert.ok(first.version);

        const stored=await store.get(
          "rentalinventory",OFFERING
        );

        assert.equal(
          stored.value.rentCents,155000
        );

        assert.equal(
          stored.version,first.version
        );

        const audits=await store.list("audits");

        assert.equal(audits.length,1);

        assert.equal(
          audits[0].type,
          "rental-inventory-updated"
        );
      }
    );

    await scenario(
      "M04_INITIAL_AGENT_QUOTE",
      async()=>{

        const response=await answer(
          crm,
          "What is the monthly rent and deposit?"
        );

        assert.ok(response.includes("$1,550"));
        assert.ok(response.includes("$1,500"));
        assert.ok(response.includes("$3,050"));

        assert.ok(!response.includes("$999"));
      }
    );

    await scenario(
      "M05_DYNAMIC_PRICE_PUBLICATION",
      async()=>{

        latest=await publish(
          crm,body({
            expectedVersion:first.version,
            rentCents:160000,
            financialConfiguration:
              updatedFinancialConfiguration()
          })
        );

        assert.equal(latest.rentCents,160000);

        assert.notEqual(
          latest.version,first.version
        );

        assert.equal(
          latest.financialConfiguration.depositCents,
          140000
        );

        assert.equal(
          (await store.list("audits")).length,
          2
        );
      }
    );

    await scenario(
      "M06_DYNAMIC_AGENT_QUOTE",
      async()=>{

        const response=await answer(
          crm,
          "What is the monthly rent and deposit?"
        );

        assert.ok(response.includes("$1,600"));
        assert.ok(response.includes("$1,400"));
        assert.ok(response.includes("$3,000"));
        assert.ok(response.includes("$45"));

        assert.ok(!response.includes("$1,550"));
        assert.ok(!response.includes("$1,500"));
      }
    );

    await scenario(
      "M07_DYNAMIC_PRORATION",
      async()=>{

        const response=await answer(
          crm,
          "Move-in cost on 2026-12-26 with two dogs"
        );

        assert.ok(response.includes("$309.68"));
        assert.ok(response.includes("$48.39"));
        assert.ok(response.includes("$1,758.07"));
        assert.ok(response.includes("$1,803.07"));
        assert.ok(response.includes("$1,850"));

        assert.ok(
          !response.includes("$100 per approved pet")
        );
      }
    );

    await scenario(
      "M08_STALE_VERSION_REJECTION",
      async()=>{

        await assert.rejects(
          ()=>publish(crm,body({
            expectedVersion:first.version,
            rentCents:170000
          })),
          error=>error.status===409
        );

        const current=await getOffering(
          crm,OFFERING
        );

        assert.equal(current.rentCents,160000);
        assert.equal(current.version,latest.version);

        assert.equal(
          (await store.list("audits")).length,
          2
        );
      }
    );

    await scenario(
      "M09_INVALID_PRICING_NO_PARTIAL_WRITE",
      async()=>{

        await assert.rejects(
          ()=>publish(crm,body({
            expectedVersion:latest.version,
            rentCents:160000,
            financialConfiguration:{
              ...updatedFinancialConfiguration(),
              depositCents:999999
            }
          })),
          error=>error.status===400
        );

        const current=await getOffering(
          crm,OFFERING
        );

        assert.equal(current.version,latest.version);

        assert.equal(
          (await store.list("audits")).length,
          2
        );
      }
    );

    await scenario(
      "M10_UNAUTHORIZED_PUBLICATION",
      async()=>{

        await assert.rejects(
          ()=>updateOffering(
            crm,OFFERING,
            body({
              expectedVersion:latest.version
            }),
            {actor:"anonymous"}
          ),
          error=>error.status===403
        );

        assert.equal(
          (await store.list("audits")).length,
          2
        );
      }
    );

    await scenario(
      "M11_PROPERTY_ISOLATION",
      async()=>{

        const response=await answer(
          crm,
          "What does Detroit Room 2B cost?"
        );

        assert.ok(response.includes("$825"));
        assert.ok(!response.includes("$1,600"));

        assert.equal(
          await store.get(
            "rentalinventory","virginia-2a"
          ),
          null
        );

        assert.equal(
          await store.get(
            "rentalinventory","virginia-2b"
          ),
          null
        );
      }
    );

    await scenario(
      "M12_LEGACY_UPDATE_PRESERVATION",
      async()=>{

        const legacy=body({
          expectedVersion:latest.version,
          rentCents:160000,
          acceptingTourRequests:false
        });

        delete legacy.financialConfiguration;

        latest=await publish(crm,legacy);

        assert.equal(
          latest.financialConfigurationPublished,
          true
        );

        assert.equal(
          latest.financialConfiguration.monthlyPetRentCents,
          12500
        );

        assert.equal(
          latest.financialConfiguration.depositCents,
          140000
        );

        assert.equal(
          latest.acceptingTourRequests,
          false
        );

        assert.equal(
          (await store.list("audits")).length,
          3
        );
      }
    );

    await scenario(
      "M13_PUBLIC_PROJECTION_AND_AVAILABILITY",
      async()=>{

        const inventory=await readAgentInventory(crm);

        const row=inventory.find(
          offering=>offering.offeringId===OFFERING
        );

        assert.ok(row);

        assert.equal(row.monthlyRent,1600);

        assert.equal(
          row.financialConfiguration.monthlyPetRentCents,
          12500
        );

        assert.equal(
          row.acceptingTourRequests,false
        );

        for(const key of [
          "version",
          "updatedBy",
          "acceptanceNamespace"
        ]){
          assert.ok(!Object.hasOwn(row,key));
        }

        const response=await answer(
          crm,"Can I schedule a tour?"
        );

        assert.match(
          response,
          /tour requests are not currently open/i
        );
      }
    );

  }finally{

    await guard.cleanup();

  }

  console.log("MANAGED_PRICING_SCENARIOS_PASS=13");
  console.log("MANAGED_PRICING_ACCEPTANCE_PASS");
}

if(require.main===module){

  main().catch(error=>{

    console.error(
      "MANAGED_PRICING_ACCEPTANCE_FAILED"
    );

    console.error(error);

    process.exitCode=1;
  });
}

module.exports={
  verifyEnvironment,
  createNamespace,
  createStore,
  guardStore
};
