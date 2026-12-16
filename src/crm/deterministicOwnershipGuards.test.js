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
  claimIdentity
}=require("./contactIdentityRegistry");

const {
  editContact
}=require("./contactEditing");

const {
  legacyContactId,
  buildLegacyReleaseMarker
}=require("./canonicalIdentityRelease");

const scope="rental-staging";
const actor="staff:accounts.google.com:123456789";
const at="2026-12-11T20:00:00.000Z";

const phone="+12025550100";
const alias="2025550100";

const identity={
  type:"phone",
  value:alias
};

const competingId=legacyContactId(
  scope,identity
);

function fixture(coordinated=false){
  return new CRM(
    new MemoryStore({
      scope,
      dependencyCoordination:coordinated,
      authenticationGenerationCoordination:coordinated
    }),
    scope
  );
}

function manualInput(){
  return {
    name:"Fictional Intake",
    email:"",
    phone,
    source:"Phone",
    targetId:"virginia",
    interest:"General inquiry",
    recordingConfirmed:true
  };
}

function publicInput(){
  return {
    contact:{
      name:"Fictional Intake",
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
    }
  };
}

async function seed(crm,id,fields={}){
  await crm.store.create("contacts",id,{
    id,
    scope,
    name:"Fictional Competing Prospect",
    email:"",
    phone:"",
    ...fields
  });
}

// Insert a competing legacy allocation after the
// application has prepared its first transaction.
function injectLegacyRace(crm,fields={}){
  const commit=crm.store.commit.bind(crm.store);
  let injected=false;

  crm.store.commit=async(writes,options)=>{

    if(!injected){
      injected=true;

      await commit([{
        operation:"create",
        collection:"contacts",
        id:competingId,
        value:{
          id:competingId,
          scope,
          name:"Different Fictional Prospect",
          email:"",
          phone:alias,
          ...fields
        }
      }]);
    }

    return commit(writes,options);
  };

  return ()=>injected;
}

async function assertNoPartialIntake(crm){
  expect(await crm.store.list("contacts"))
    .toHaveLength(1);

  expect(await crm.store.list("contactidentities"))
    .toHaveLength(0);

  expect(await crm.store.list("engagements"))
    .toHaveLength(0);

  expect(await crm.store.list("audits"))
    .toHaveLength(0);
}

describe.each([false,true])(
  "Legacy allocation races coordination=%s",
  coordinated=>{

    test("manual intake rejects competing legacy allocation",
      async()=>{

        const crm=fixture(coordinated);
        const injected=injectLegacyRace(crm);

        await expect(
          createManualProspect(
            crm,manualInput(),{actor}
          )
        ).rejects.toHaveProperty("status",409);

        expect(injected()).toBe(true);

        await assertNoPartialIntake(crm);
      }
    );

    test("public intake rejects competing legacy allocation",
      async()=>{

        const crm=fixture(coordinated);
        const injected=injectLegacyRace(crm);

        await expect(
          persistAtomicPublicInquiry(
            crm,publicInput()
          )
        ).rejects.toHaveProperty("status",409);

        expect(injected()).toBe(true);

        await assertNoPartialIntake(crm);

        expect(await crm.store.list("interactions"))
          .toHaveLength(0);
      }
    );

    test("staff claim rejects competing legacy allocation",
      async()=>{

        const crm=fixture(coordinated);
        const id="c_"+"a".repeat(40);

        await seed(crm,id,{phone});

        const before=await crm.store.get(
          "contacts",id
        );

        const injected=injectLegacyRace(crm);

        await expect(
          claimIdentity(
            crm,{type:"phone",value:phone},
            id,{actor}
          )
        ).rejects.toHaveProperty("status",409);

        expect(injected()).toBe(true);

        expect(await crm.store.get("contacts",id))
          .toEqual(before);

        expect(await crm.store.list("contactidentities"))
          .toHaveLength(0);

        expect(await crm.store.list("audits"))
          .toHaveLength(0);
      }
    );

    test("staff edit rejects competing legacy allocation",
      async()=>{

        const crm=fixture(coordinated);
        const id="c_"+"a".repeat(40);

        await seed(crm,id,{
          email:"existing@example.test"
        });

        const before=await crm.store.get(
          "contacts",id
        );

        const injected=injectLegacyRace(crm);

        await expect(editContact(
          crm,id,{
            phone,
            expectedVersion:before.version,
            confirmed:true
          },{actor}
        )).rejects.toHaveProperty("status",409);

        expect(injected()).toBe(true);

        expect(await crm.store.get("contacts",id))
          .toEqual(before);

        expect(await crm.store.list("contactidentities"))
          .toHaveLength(0);

        expect(await crm.store.list("audits"))
          .toHaveLength(0);
      }
    );

  }
);

describe("Released deterministic ownership guards",()=>{

  test("stale release evidence prevents allocation",
    async()=>{

      const crm=fixture();

      const marker=buildLegacyReleaseMarker({
        scope,
        contactId:competingId,
        identity,
        actor,
        at
      });

      await seed(crm,competingId,{
        releasedLegacyIdentities:[marker]
      });

      const commit=crm.store.commit.bind(
        crm.store
      );

      let injected=false;

      crm.store.commit=async(writes,options)=>{

        if(!injected){
          injected=true;

          const old=await crm.store.get(
            "contacts",competingId
          );

          await commit([{
            operation:"replace",
            collection:"contacts",
            id:competingId,
            expectedVersion:old.version,
            value:{
              ...old.value,
              releasedLegacyIdentities:[]
            }
          }]);
        }

        return commit(writes,options);
      };

      await expect(
        createManualProspect(
          crm,manualInput(),{actor}
        )
      ).rejects.toHaveProperty("status",409);

      expect(injected).toBe(true);

      await assertNoPartialIntake(crm);
    }
  );

  test("valid unchanged release permits allocation",
    async()=>{

      const crm=fixture();

      const marker=buildLegacyReleaseMarker({
        scope,
        contactId:competingId,
        identity,
        actor,
        at
      });

      await seed(crm,competingId,{
        releasedLegacyIdentities:[marker]
      });

      const before=await crm.store.get(
        "contacts",competingId
      );

      const result=await createManualProspect(
        crm,manualInput(),{actor}
      );

      expect(result.contactId)
        .not.toBe(competingId);

      expect(await crm.store.get(
        "contacts",competingId
      )).toEqual(before);
    }
  );

});
