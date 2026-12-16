"use strict";

const {
  validateEnvironment,
  namespace,
  validateNamespace,
  verifyWorkloadIdentity,
  managedStore,
  guardStore,
  runScenarios,
  scenarios,
  MemoryStore
}=require("./check-managed-identity-ownership");

const approved={
  GOOGLE_CLOUD_PROJECT:"altruistic-platform",
  CRM_DATABASE:"rental-integration-test",
  CRM_SCOPE:"rental-staging",
  CLOUD_RUN_JOB:"ra-hfx7-managed-12345678",
  CRM_MANAGED_IDENTITY_APPROVAL:
    "VERIFY_ISOLATED_MANAGED_IDENTITY"
};

describe("Managed identity acceptance safety",()=>{

  test("accepts explicitly isolated environment",()=>{

    expect(()=>validateEnvironment(approved))
      .not.toThrow();
  });

  test.each([
    ["GOOGLE_CLOUD_PROJECT",
      "altruistic-safepaydown-dev"],
    ["CRM_DATABASE","rental-leads-prod"],
    ["CRM_DATABASE","rental-email-staging"],
    ["CRM_DATABASE","(default)"],
    ["CRM_SCOPE","rental-live"],
    ["CLOUD_RUN_JOB","rental-assistant-live"],
    ["CRM_MANAGED_IDENTITY_APPROVAL",""],
    ["FIRESTORE_EMULATOR_HOST","localhost:8080"],
    ["RESEND_API_KEY","fictional-key"]
  ])("rejects unsafe environment %s=%s",
    (key,value)=>{

      expect(()=>validateEnvironment({
        ...approved,[key]:value
      })).toThrow();
    }
  );

  test("creates independent physical namespaces",()=>{

    const a=namespace();
    const b=namespace();

    expect(a).not.toBe(b);

    expect(a).toMatch(/^hfx7-[a-f0-9]{32}$/);
    expect(b).toMatch(/^hfx7-[a-f0-9]{32}$/);
  });

  test.each([
    "rental-staging",
    "rental-live",
    "../contacts",
    ""
  ])("rejects unsafe physical namespace %s",
    value=>{

      expect(()=>validateNamespace(value))
        .toThrow();

      expect(()=>managedStore(value))
        .toThrow();
    }
  );

  test("managed store targets only integration database",()=>{

    const physical=namespace();

    const fetchFn=jest.fn(async()=>{
      throw Error("Network access forbidden in local test");
    });

    const store=managedStore(
      physical,fetchFn
    );

    expect(store.fetchFn).toBe(fetchFn);
    expect(fetchFn).not.toHaveBeenCalled();

    expect(store.databaseId)
      .toBe("rental-integration-test");

    expect(store.base).toBe(
      "https://firestore.googleapis.com/v1/"+
      "projects/altruistic-platform/"+
      "databases/rental-integration-test/"+
      "documents/scopes/"+physical
    );

    expect(store.emulator).toBe(false);
  });

  test("rejects unexpected workload identity",async()=>{

    await expect(
      verifyWorkloadIdentity(async()=>({
        ok:true,
        text:async()=> "unexpected@example.test"
      }))
    ).rejects.toThrow();
  });

  test("accepts integration workload identity",async()=>{

    await expect(
      verifyWorkloadIdentity(async()=>({
        ok:true,
        text:async()=>
          "rental-integration-test@"+
          "altruistic-platform.iam.gserviceaccount.com"
      }))
    ).resolves.toBeUndefined();
  });

  test("rejects unexpected collection mutations",async()=>{

    const store=new MemoryStore();

    guardStore(store,namespace());

    await expect(
      store.create("unexpected","test-123456",{
        id:"test-123456"
      })
    ).rejects.toThrow();
  });

  test("refuses to replace unowned records",async()=>{

    const store=new MemoryStore();

    const id="c_"+"a".repeat(40);

    await store.create("contacts",id,{id});

    const row=await store.get("contacts",id);

    guardStore(store,namespace());

    await expect(store.replace(
      "contacts",id,{id},row.version
    )).rejects.toThrow();

    expect(await store.get("contacts",id))
      .toEqual(row);
  });

  test("rejects occupied acceptance namespace",async()=>{

    const store=new MemoryStore();

    const id="c_"+"a".repeat(40);

    await store.create("contacts",id,{id});

    const before=await store.get("contacts",id);

    await expect(runScenarios({
      storeFactory:()=>store,
      log:()=>{}
    })).rejects.toThrow();

    expect(await store.get("contacts",id))
      .toEqual(before);
  });

  test("runs every scenario and verifies isolated cleanup",
    async()=>{

      const stores=[];

      const results=await runScenarios({
        storeFactory:()=>{

          const store=new MemoryStore();

          stores.push(store);

          return store;
        },
        log:()=>{}
      });

      expect(results).toHaveLength(
        scenarios.length
      );

      expect(results.every(
        result=>result.passed && result.cleaned
      )).toBe(true);

      for(const store of stores){

        expect(
          await store.list("contacts")
        ).toEqual([]);

        expect(
          await store.list("contactidentities")
        ).toEqual([]);

        expect(
          await store.list("audits")
        ).toEqual([]);
      }
    }
  );

});
