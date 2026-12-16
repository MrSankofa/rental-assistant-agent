"use strict";

const assert=require("node:assert/strict");
const crypto=require("node:crypto");

const {CRM}=require("../src/crm/workflows");

const {
  MemoryStore,
  FirestoreStore,
  StoreConflict
}=require("../src/crm/storage");

const {
  resolveIdentity,
  identityId,
  claimIdentity
}=require("../src/crm/contactIdentityRegistry");

const {
  identityFingerprint
}=require("../src/crm/alternateIdentityPolicy");

const {
  legacyContactId,
  buildLegacyReleaseMarker
}=require("../src/crm/canonicalIdentityRelease");

const {
  createManualProspect
}=require("../src/crm/manualProspects");

const {
  persistAtomicPublicInquiry
}=require("../src/crm/atomicPublicIntake");

const {
  editContact
}=require("../src/crm/contactEditing");

const {
  suspendPrimaryIdentity
}=require("../src/crm/contactIdentitySuspension");

const {
  phoneIdentityRepresentations
}=require("../src/crm/phoneIdentityRepresentations");

const PROJECT="altruistic-platform";
const DATABASE="rental-integration-test";

const ACCOUNT=
  "rental-integration-test@"+
  "altruistic-platform.iam.gserviceaccount.com";

const SCOPE="rental-staging";
const ACTOR="staff:accounts.google.com:123456789";

const PHONE="+12025550100";
const ALIAS="2025550100";

const EMAIL="fictional-owner@example.test";

const AT="2026-12-16T00:00:00.000Z";

const COLLECTIONS=Object.freeze([
  "contacts",
  "contactidentities",
  "engagements",
  "interactions",
  "audits"
]);

const ALLOWED=new Set(COLLECTIONS);

function validateEnvironment(env){

  const required={
    GOOGLE_CLOUD_PROJECT:PROJECT,
    CRM_DATABASE:DATABASE,
    CRM_SCOPE:SCOPE,
    CRM_MANAGED_IDENTITY_APPROVAL:
      "VERIFY_ISOLATED_MANAGED_IDENTITY"
  };

  for(const [key,value] of Object.entries(required)){
    assert.equal(
      env[key],value,
      "Managed identity environment unauthorized"
    );
  }

  assert.match(
    env.CLOUD_RUN_JOB || "",
    /^ra-hfx7-managed-[a-z0-9-]{8,35}$/
  );

  for(const key of [
    "FIRESTORE_EMULATOR_HOST",
    "RESEND_API_KEY",
    "CRM_EMAIL_TEST_APPROVAL",
    "CRM_WRITE_PROBE_APPROVAL"
  ]){
    assert.ok(
      !env[key],
      "Unexpected managed acceptance configuration"
    );
  }
}

function namespace(uuid=crypto.randomUUID()){

  assert.match(
    uuid,
    /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
  );

  return "hfx7-"+uuid.replace(/-/g,"");
}

function validateNamespace(scope){
  assert.match(scope,/^hfx7-[a-f0-9]{32}$/);
}

async function verifyWorkloadIdentity(
  fetchFn=globalThis.fetch
){

  const response=await fetchFn(
    "http://metadata.google.internal/"+
    "computeMetadata/v1/instance/"+
    "service-accounts/default/email",
    {
      headers:{"Metadata-Flavor":"Google"},
      redirect:"error",
      signal:AbortSignal.timeout(10000)
    }
  );

  assert.equal(response.ok,true);

  assert.equal(
    (await response.text()).trim(),
    ACCOUNT,
    "Unexpected workload service account"
  );
}

function managedStore(
  physicalScope,
  fetchFn=globalThis.fetch
){

  validateNamespace(physicalScope);

  const store=new FirestoreStore({
    projectId:PROJECT,
    databaseId:DATABASE,
    scope:physicalScope,
    fetchFn,
    dependencyCoordination:false,
    authenticationGenerationCoordination:false
  });

  const expected=
    "https://firestore.googleapis.com/v1/projects/"+
    PROJECT+"/databases/"+DATABASE+
    "/documents/scopes/"+physicalScope;

  assert.equal(store.base,expected);
  assert.equal(store.databaseId,DATABASE);
  assert.equal(store.emulator,false);

  return store;
}

function guardStore(store,physicalScope){

  validateNamespace(physicalScope);

  const attempted=new Map();

  function validateKey(collection,id){

    assert.ok(ALLOWED.has(collection));

    assert.match(
      id || "",
      /^[a-zA-Z0-9_-]{8,120}$/
    );
  }

  const originalCreate=store.create.bind(store);

  const originalReplace=store.replace.bind(store);

  const originalCommit=store.commit.bind(store);

  const get=store.get.bind(store);

  function track(collection,id){

    validateKey(collection,id);

    attempted.set(
      collection+"/"+id,
      {collection,id}
    );
  }

  function label(value,id){

    assert.equal(value?.id,id);

    assert.ok(
      !value.acceptanceNamespace ||
      value.acceptanceNamespace===physicalScope
    );

    return {
      ...value,
      acceptanceNamespace:physicalScope
    };
  }

  async function verifyExisting(
    collection,id,version
  ){

    const row=await get(collection,id);

    assert.ok(row);

    assert.equal(row.value.id,id);

    assert.equal(
      row.value.acceptanceNamespace,
      physicalScope
    );

    assert.equal(row.version,version);
  }

  store.create=async(collection,id,value)=>{

    track(collection,id);

    return originalCreate(
      collection,id,label(value,id)
    );
  };

  store.replace=async(
    collection,id,value,version
  )=>{

    validateKey(collection,id);

    await verifyExisting(
      collection,id,version
    );

    track(collection,id);

    return originalReplace(
      collection,id,label(value,id),version
    );
  };

  store.commit=async(writes,options)=>{

    assert.ok(Array.isArray(writes));
    assert.ok(writes.length>0);

    const seen=new Set();

    const prepared=[];

    for(const write of writes){

      validateKey(write.collection,write.id);

      const key=write.collection+"/"+write.id;

      assert.ok(!seen.has(key));

      seen.add(key);

      assert.ok([
        "create",
        "replace",
        "assertAbsent",
        "assertVersion"
      ].includes(write.operation));

      if(write.operation==="replace"){

        await verifyExisting(
          write.collection,
          write.id,
          write.expectedVersion
        );
      }

      if(write.operation==="assertVersion"){

        const row=await get(
          write.collection,write.id
        );

        if(row){
          assert.equal(
            row.value.acceptanceNamespace,
            physicalScope
          );
        }
      }

      if(["create","replace"]
        .includes(write.operation)){

        prepared.push({
          ...write,
          value:label(write.value,write.id)
        });

      }else{

        assert.ok(!Object.hasOwn(write,"value"));

        prepared.push(write);
      }
    }

    for(const write of prepared){

      if(["create","replace"]
        .includes(write.operation)){

        track(write.collection,write.id);
      }
    }

    return originalCommit(prepared,options);
  };

  async function cleanup(){

    for(const {collection,id}
      of [...attempted.values()].reverse()){

      const row=await get(collection,id);

      if(!row) continue;

      assert.equal(row.value.id,id);

      assert.equal(
        row.value.acceptanceNamespace,
        physicalScope
      );

      await originalCommit([{
        operation:"delete",
        collection,
        id,
        expectedVersion:row.version
      }]);

      assert.equal(
        await get(collection,id),
        null
      );
    }

    for(const collection of COLLECTIONS){

      assert.deepEqual(
        await store.list(collection,1001),
        [],
        "Acceptance namespace not empty"
      );
    }
  }

  return {cleanup};
}

const owner="c_"+"a".repeat(40);
const other="c_"+"b".repeat(40);

async function seed(crm,id,fields={}){

  assert.equal(
    await crm.store.create("contacts",id,{
      id,
      scope:SCOPE,
      name:"Fictional Managed Prospect",
      email:"",
      phone:"",
      ...fields
    }),
    true
  );
}

async function register(crm,input,contactId){

  const id=identityId(SCOPE,input);

  assert.equal(
    await crm.store.create(
      "contactidentities",id,{
        id,
        scope:SCOPE,
        type:input.type,
        source:"",
        contactId,
        matchingOnly:false,
        revokedAt:null
      }
    ),
    true
  );
}

function manualInput(overrides={}){

  return {
    name:"Fictional Managed Prospect",
    email:"",
    phone:PHONE,
    source:"Phone",
    targetId:"virginia",
    interest:"General inquiry",
    recordingConfirmed:true,
    ...overrides
  };
}

function publicInput(phone=PHONE){

  return {
    contact:{
      name:"Fictional Managed Prospect",
      email:"",
      phone,
      preferredChannel:"none"
    },
    targetId:"virginia",
    source:"isolated-managed-identity-probe",
    interest:"General inquiry",
    consent:{
      recording:true,
      email:false,
      sms:false
    }
  };
}

const phoneIdentity=value=>({
  type:"phone",value
});

const emailIdentity=value=>({
  type:"email",value
});

async function rejectsConflict(operation){

  await assert.rejects(
    operation,
    error=>error?.status===409
  );
}

async function assertNoPartialIntake(crm){

  for(const collection of [
    "contactidentities",
    "engagements",
    "interactions",
    "audits"
  ]){

    assert.deepEqual(
      await crm.store.list(collection,1001),
      []
    );
  }
}

function injectCommitRace(crm,mutation){

  const guardedCommit=crm.store.commit;

  let injected=false;

  crm.store.commit=async(writes,options)=>{

    if(!injected){

      injected=true;

      crm.store.commit=guardedCommit;

      await mutation();
    }

    return guardedCommit(writes,options);
  };

  return ()=>assert.equal(injected,true);
}

const scenarios=[

  ["M01_REGISTRY_LEGACY_CONFLICT",async crm=>{

    const identity=emailIdentity(EMAIL);

    const legacy=legacyContactId(
      SCOPE,identity
    );

    await seed(crm,legacy,{email:EMAIL});

    await seed(crm,other,{email:EMAIL});

    await register(crm,identity,other);

    await rejectsConflict(
      ()=>resolveIdentity(crm,identity)
    );
  }],

  ["M02_UNINDEXED_PRIMARY",async crm=>{

    await seed(crm,owner,{phone:ALIAS});

    const result=await resolveIdentity(
      crm,phoneIdentity(PHONE)
    );

    assert.equal(result.contactId,owner);
  }],

  ["M03_UNINDEXED_ALTERNATE",async crm=>{

    const identity=emailIdentity(EMAIL);

    await seed(crm,owner,{
      email:"fictional-primary@example.test",
      alternateIdentities:[{
        ...identity,
        id:identityFingerprint(
          SCOPE,identity
        ),
        purpose:"historical",
        primary:false,
        retiredAt:null
      }]
    });

    await rejectsConflict(
      ()=>resolveIdentity(crm,identity)
    );
  }],

  ["M04_COMPETING_LEGACY_ALLOCATION",async crm=>{

    const competing=legacyContactId(
      SCOPE,phoneIdentity(ALIAS)
    );

    const verifyRace=injectCommitRace(
      crm,
      ()=>seed(crm,competing,{
        name:"Different Fictional Owner",
        phone:ALIAS
      })
    );

    await rejectsConflict(
      ()=>createManualProspect(
        crm,manualInput(),{actor:ACTOR}
      )
    );

    verifyRace();

    assert.equal(
      (await crm.store.list("contacts")).length,
      1
    );

    await assertNoPartialIntake(crm);
  }],

  ["M05_STALE_RELEASE_EVIDENCE",async crm=>{

    const identity=phoneIdentity(ALIAS);

    const competing=legacyContactId(
      SCOPE,identity
    );

    const marker=buildLegacyReleaseMarker({
      scope:SCOPE,
      contactId:competing,
      identity,
      actor:ACTOR,
      at:AT
    });

    await seed(crm,competing,{
      releasedLegacyIdentities:[marker]
    });

    const verifyRace=injectCommitRace(
      crm,async()=>{

        const row=await crm.store.get(
          "contacts",competing
        );

        await crm.store.replace(
          "contacts",competing,{
            ...row.value,
            releasedLegacyIdentities:[]
          },row.version
        );
      }
    );

    await rejectsConflict(
      ()=>createManualProspect(
        crm,manualInput(),{actor:ACTOR}
      )
    );

    verifyRace();

    await assertNoPartialIntake(crm);
  }],

  ["M06_VALID_RELEASE",async crm=>{

    const identity=phoneIdentity(ALIAS);

    const competing=legacyContactId(
      SCOPE,identity
    );

    await seed(crm,competing,{
      releasedLegacyIdentities:[
        buildLegacyReleaseMarker({
          scope:SCOPE,
          contactId:competing,
          identity,
          actor:ACTOR,
          at:AT
        })
      ]
    });

    const before=await crm.store.get(
      "contacts",competing
    );

    const result=await createManualProspect(
      crm,manualInput(),{actor:ACTOR}
    );

    assert.notEqual(
      result.contactId,competing
    );

    assert.deepEqual(
      await crm.store.get("contacts",competing),
      before
    );
  }],

  ["M07_PUBLIC_MANUAL_CONTENTION",async crm=>{

    const commit=crm.store.commit;

    let arrivals=0;

    let release;

    const barrier=new Promise(resolve=>{
      release=resolve;
    });

    crm.store.commit=async(writes,options)=>{

      if(arrivals<2){

        arrivals++;

        if(arrivals===2) release();

        await barrier;
      }

      return commit(writes,options);
    };

    const timeout=setTimeout(release,30000);

    try{

      const results=await Promise.allSettled([
        createManualProspect(
          crm,manualInput(),{actor:ACTOR}
        ),
        persistAtomicPublicInquiry(
          crm,publicInput(ALIAS)
        )
      ]);

      assert.equal(arrivals,2);

      for(const result of results){
        assert.equal(
          result.status,"fulfilled"
        );
      }

    }finally{

      clearTimeout(timeout);

      crm.store.commit=commit;
    }

    const contacts=await crm.store.list(
      "contacts"
    );

    assert.equal(contacts.length,1);

    for(const representation of
      phoneIdentityRepresentations(PHONE)){

      const result=await resolveIdentity(
        crm,phoneIdentity(representation)
      );

      assert.equal(
        result.contactId,contacts[0].id
      );
    }
  }],

  ["M08_STAFF_CLAIM_CONTENTION",async crm=>{

    await seed(crm,owner,{phone:PHONE});

    const before=await crm.store.get(
      "contacts",owner
    );

    const competing=legacyContactId(
      SCOPE,phoneIdentity(ALIAS)
    );

    const verifyRace=injectCommitRace(
      crm,()=>seed(crm,competing,{
        phone:ALIAS
      })
    );

    await rejectsConflict(
      ()=>claimIdentity(
        crm,phoneIdentity(PHONE),
        owner,{actor:ACTOR}
      )
    );

    verifyRace();

    assert.deepEqual(
      await crm.store.get("contacts",owner),
      before
    );

    await assertNoPartialIntake(crm);
  }],

  ["M09_STAFF_EDIT_CONTENTION",async crm=>{

    await seed(crm,owner,{email:EMAIL});

    const before=await crm.store.get(
      "contacts",owner
    );

    const competing=legacyContactId(
      SCOPE,phoneIdentity(ALIAS)
    );

    const verifyRace=injectCommitRace(
      crm,()=>seed(crm,competing,{
        phone:ALIAS
      })
    );

    await rejectsConflict(
      ()=>editContact(
        crm,owner,{
          phone:PHONE,
          expectedVersion:before.version,
          confirmed:true
        },{actor:ACTOR}
      )
    );

    verifyRace();

    assert.deepEqual(
      await crm.store.get("contacts",owner),
      before
    );

    await assertNoPartialIntake(crm);
  }],

  ["M10_ATOMIC_ROLLBACK",async crm=>{

    await seed(crm,owner,{email:EMAIL});

    await assert.rejects(
      ()=>crm.store.commit([
        {
          operation:"create",
          collection:"contacts",
          id:other,
          value:{
            id:other,
            scope:SCOPE
          }
        },
        {
          operation:"assertAbsent",
          collection:"contacts",
          id:owner
        }
      ]),
      error=>error instanceof StoreConflict
    );

    assert.equal(
      await crm.store.get("contacts",other),
      null
    );
  }],

  ["M11_EQUIVALENT_REVOCATION",async crm=>{

    const result=await createManualProspect(
      crm,manualInput(),{actor:ACTOR}
    );

    const before=await crm.store.get(
      "contacts",result.contactId
    );

    await editContact(
      crm,result.contactId,{
        phone:"+12025550101",
        expectedVersion:before.version,
        confirmed:true
      },{actor:ACTOR}
    );

    for(const value of
      phoneIdentityRepresentations(PHONE)){

      await rejectsConflict(
        ()=>resolveIdentity(
          crm,phoneIdentity(value)
        )
      );
    }
  }],

  ["M12_SUSPENDED_PRIMARY",async crm=>{

    const result=await createManualProspect(
      crm,manualInput(),{actor:ACTOR}
    );

    const row=await crm.store.get(
      "contacts",result.contactId
    );

    await suspendPrimaryIdentity(
      crm,result.contactId,{
        type:"phone",
        expectedVersion:row.version,
        reason:"Fictional acceptance suspension",
        confirmed:true
      },{actor:ACTOR}
    );

    for(const value of
      phoneIdentityRepresentations(PHONE)){

      await rejectsConflict(
        ()=>resolveIdentity(
          crm,phoneIdentity(value)
        )
      );
    }
  }],

  ["M13_MULTI_IDENTITY_ATOMIC_INTAKE",async crm=>{

    const result=await createManualProspect(
      crm,manualInput({
        email:EMAIL
      }),{actor:ACTOR}
    );

    for(const identity of [
      emailIdentity(EMAIL),
      phoneIdentity(PHONE)
    ]){

      assert.equal(
        (await resolveIdentity(
          crm,identity
        )).contactId,
        result.contactId
      );
    }
  }]

];

async function runScenarios({
  storeFactory,
  log=console.log
}){

  const results=[];

  for(const [name,scenario] of scenarios){

    const physicalScope=namespace();

    const store=storeFactory(physicalScope);

    // Reject an occupied namespace before wrapping
    // the store or attempting any mutation.

    for(const collection of COLLECTIONS){

      assert.deepEqual(
        await store.list(collection,1001),
        []
      );
    }

    const guard=guardStore(
      store,physicalScope
    );

    const crm=new CRM(store,SCOPE);

    let passed=false;
    let cleaned=false;

    log(JSON.stringify({
      event:"SCENARIO_START",
      name,
      physicalScope
    }));

    try{

      await scenario(crm);

      passed=true;

    }finally{

      try{

        await guard.cleanup();

        cleaned=true;

      }finally{

        log(JSON.stringify({
          event:"SCENARIO_RESULT",
          name,
          physicalScope,
          passed,
          cleaned
        }));
      }
    }

    assert.ok(passed && cleaned);

    results.push({name,passed,cleaned});
  }

  return results;
}

async function runManaged(env=process.env){

  validateEnvironment(env);

  await verifyWorkloadIdentity();

  const results=await runScenarios({
    storeFactory:managedStore
  });

  console.log(JSON.stringify({
    event:"MANAGED_IDENTITY_ACCEPTANCE_PASS",
    project:PROJECT,
    database:DATABASE,
    serviceAccount:ACCOUNT,
    scenarios:results.length,
    results
  }));

  return results;
}

if(require.main===module){

  runManaged().catch(error=>{

    console.error(
      "MANAGED_IDENTITY_ACCEPTANCE_FAILED",
      error.message
    );

    process.exitCode=1;
  });
}

module.exports={
  validateEnvironment,
  namespace,
  validateNamespace,
  verifyWorkloadIdentity,
  managedStore,
  guardStore,
  runScenarios,
  scenarios,
  MemoryStore
};
