"use strict";

const {CRM}=require("./workflows");

const {
  MemoryStore,
  StoreConflict
}=require("./storage");

const {
  identityId,
  claimIdentity,
  resolveIdentity
}=require("./contactIdentityRegistry");

const {
  createManualProspect
}=require("./manualProspects");

const {
  editContact
}=require("./contactEditing");

const {
  resolveReconciliationIdentity
}=require("./alternateContactIdentities");

const {
  suspendPrimaryIdentity
}=require("./contactIdentitySuspension");

const {
  preparePhoneRevocationWrites
}=require("./phoneOwnershipWrites");

const {
  phoneIdentityRepresentations
}=require("./phoneIdentityRepresentations");

const scope="rental-staging";

const actor="staff:accounts.google.com:123456789";

const phone="+12025550100";
const replacement="+12025550101";

const aliases=[
  phone,
  "12025550100",
  "2025550100",
  "(202) 555-0100"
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

async function seed(
  crm,
  {
    suffix="a",
    number=phone,
    email="fictional@example.test"
  }={}
){

  const id="c_"+suffix.repeat(40);

  await crm.store.create(
    "contacts",id,{
      id,
      scope,
      name:"Fictional Staff Prospect",
      email,
      phone:number,
      preferredChannel:"email",
      identityEpoch:"original-epoch",
      consent:{
        recording:true,
        email:true,
        sms:true
      }
    }
  );

  return id;
}

const getContact=(crm,id)=>
  crm.store.get("contacts",id);

const resolve=(crm,value)=>
  resolveIdentity(crm,{
    type:"phone",
    value
  });

const claim=(crm,id,value)=>
  claimIdentity(
    crm,{
      type:"phone",
      value
    },
    id,
    {actor}
  );

const reconcile=(crm,value)=>
  resolveReconciliationIdentity(
    crm,{
      type:"phone",
      value
    }
  );

async function edit(crm,id,patch){

  const row=await getContact(crm,id);

  return editContact(
    crm,id,{
      ...patch,
      expectedVersion:row.version,
      confirmed:true
    },{actor}
  );
}

async function suspend(crm,id,type="phone"){

  const row=await getContact(crm,id);

  return suspendPrimaryIdentity(
    crm,id,{
      type,
      expectedVersion:row.version,
      confirmed:true,
      reason:"Fictional incorrect identity"
    },{actor}
  );
}

async function registryRows(crm,value){

  return Promise.all(
    phoneIdentityRepresentations(value)
      .map(phone=>
        crm.store.get(
          "contactidentities",
          identityId(scope,{
            type:"phone",
            value:phone
          })
        )
      )
  );
}

async function assertActiveOwner(
  crm,id,value
){

  const rows=await registryRows(
    crm,value
  );

  expect(rows).toHaveLength(3);

  for(const row of rows){

    expect(row.value.contactId).toBe(id);
    expect(row.value.revokedAt).toBeNull();
  }

  for(const representation of
    phoneIdentityRepresentations(value)){

    expect(
      (await resolve(
        crm,representation
      )).contactId
    ).toBe(id);
  }
}

async function assertRevokedOwner(
  crm,id,value
){

  const rows=await registryRows(
    crm,value
  );

  expect(rows).toHaveLength(3);

  for(const row of rows){

    expect(row.value.contactId).toBe(id);

    expect(typeof row.value.revokedAt)
      .toBe("string");
  }

  for(const representation of
    phoneIdentityRepresentations(value)){

    await expect(
      resolve(crm,representation)
    ).rejects.toHaveProperty("status",409);
  }
}

describe("Coordinated staff phone claims",()=>{

  test.each(aliases)(
    "claims all equivalent keys from %s",
    async value=>{

      const crm=fixture();

      const id=await seed(crm);

      expect(await claim(crm,id,value))
        .toMatchObject({
          contactId:id,
          created:true
        });

      await assertActiveOwner(
        crm,id,phone
      );
    }
  );

  test("complete phone claim is read-only",async()=>{

    const crm=fixture(true);
    const id=await seed(crm);

    await claim(crm,id,phone);

    const before=await getContact(crm,id);

    const commit=jest.spyOn(
      crm.store,"commit"
    );

    expect(await claim(
      crm,id,"2025550100"
    )).toMatchObject({
      created:false
    });

    expect(commit).not.toHaveBeenCalled();

    expect(await getContact(crm,id))
      .toEqual(before);
  });

  test("partial legacy registry is completed",async()=>{

    const crm=fixture();
    const id=await seed(crm);

    const key=identityId(scope,{
      type:"phone",
      value:phone
    });

    await crm.store.create(
      "contactidentities",key,{
        id:key,
        scope,
        contactId:id,
        type:"phone",
        revokedAt:null
      }
    );

    await claim(crm,id,"2025550100");

    await assertActiveOwner(
      crm,id,phone
    );
  });

  test("different phone cannot be claimed",async()=>{

    const crm=fixture();
    const id=await seed(crm);

    await expect(
      claim(crm,id,replacement)
    ).rejects.toHaveProperty("status",409);

    expect(await crm.store.list(
      "contactidentities"
    )).toHaveLength(0);
  });

  test("suspended phone cannot be claimed through aliases",async()=>{

    const crm=fixture();
    const id=await seed(crm);

    await claim(crm,id,phone);
    await suspend(crm,id);

    for(const alias of aliases){

      await expect(
        claim(crm,id,alias)
      ).rejects.toHaveProperty("status",409);
    }
  });

  test("foreign registry ownership blocks staff claim",async()=>{

    const crm=fixture();

    const a=await seed(crm);

    await claim(crm,a,phone);

    const b=await seed(crm,{
      suffix:"b",
      email:"second@example.test",
      number:"2025550100"
    });

    const beforeA=await getContact(crm,a);
    const beforeB=await getContact(crm,b);

    const beforeRegistry=await registryRows(
      crm,phone
    );

    const beforeAudits=await crm.store.list(
      "audits"
    );

    const commit=jest.spyOn(
      crm.store,"commit"
    );

    await expect(
      claim(crm,b,"2025550100")
    ).rejects.toHaveProperty("status",409);

    // Registry ownership remains intact, but conflicting
    // historical ownership prevents identity resolution.

    const rows=await registryRows(crm,phone);

    expect(rows).toHaveLength(3);
    expect(rows).toEqual(beforeRegistry);

    for(const row of rows){
      expect(row.value.contactId).toBe(a);
      expect(row.value.revokedAt).toBeNull();
    }

    for(const representation of
      phoneIdentityRepresentations(phone)){

      await expect(
        resolve(crm,representation)
      ).rejects.toHaveProperty("status",409);
    }

    expect(await getContact(crm,a))
      .toEqual(beforeA);

    expect(await getContact(crm,b))
      .toEqual(beforeB);

    expect(await crm.store.list("audits"))
      .toEqual(beforeAudits);

    expect(commit).not.toHaveBeenCalled();
  });

});

describe("Coordinated legacy phone editing",()=>{

  test("replacement claims new keys and revokes every previous key",async()=>{

    const crm=fixture(true);
    const id=await seed(crm);

    await claim(crm,id,phone);

    await edit(crm,id,{
      phone:replacement
    });

    await assertActiveOwner(
      crm,id,replacement
    );

    await assertRevokedOwner(
      crm,id,phone
    );

    const row=await getContact(crm,id);

    expect(row.value.phone)
      .toBe(replacement);

    expect(row.value.consent.sms)
      .toBe(false);

    expect(row.value.consent.email)
      .toBe(true);

    expect(row.value.identityEpoch)
      .not.toBe("original-epoch");
  });

  test("legacy phone without registry receives all revocation tombstones",async()=>{

    const crm=fixture();
    const id=await seed(crm);

    await edit(crm,id,{
      phone:replacement
    });

    await assertRevokedOwner(
      crm,id,phone
    );

    await assertActiveOwner(
      crm,id,replacement
    );
  });

  test("removing phone preserves email and revokes all aliases",async()=>{

    const crm=fixture();
    const id=await seed(crm);

    await claim(crm,id,phone);

    await edit(crm,id,{
      phone:""
    });

    const row=await getContact(crm,id);

    expect(row.value.phone).toBe("");

    expect(row.value.email)
      .toBe("fictional@example.test");

    await assertRevokedOwner(
      crm,id,phone
    );
  });

  test.each(aliases)(
    "formatting-only edit is read-only for %s",
    async value=>{

      const crm=fixture();
      const id=await seed(crm);

      const before=await getContact(crm,id);

      const result=await edit(crm,id,{
        phone:value
      });

      expect(result.updated).toBe(false);

      expect(await getContact(crm,id))
        .toEqual(before);
    }
  );

  test("name edit with equivalent phone preserves authentication and consent",async()=>{

    const crm=fixture();
    const id=await seed(crm);

    const before=await getContact(crm,id);

    const result=await edit(crm,id,{
      name:"Updated Fictional Prospect",
      phone:"2025550100"
    });

    expect(result.changedFields)
      .toEqual(["name"]);

    const after=await getContact(crm,id);

    expect(after.value.phone).toBe(phone);

    expect(after.value.identityEpoch)
      .toBe(before.value.identityEpoch);

    expect(after.value.consent)
      .toEqual(before.value.consent);
  });

  test("replacement cannot take another contact's phone",async()=>{

    const crm=fixture();

    const a=await seed(crm);

    const b=await seed(crm,{
      suffix:"b",
      number:replacement,
      email:"second@example.test"
    });

    await claim(crm,a,phone);

    await claim(crm,b,replacement);

    const before=await getContact(crm,a);

    await expect(edit(crm,a,{
      phone:"2025550101"
    })).rejects.toHaveProperty("status",409);

    expect(await getContact(crm,a))
      .toEqual(before);

    await assertActiveOwner(
      crm,a,phone
    );
  });

  test("suspended phone cannot be replaced by legacy editing",async()=>{

    const crm=fixture();
    const id=await seed(crm);

    await suspend(crm,id);

    await expect(edit(crm,id,{
      phone:replacement
    })).rejects.toHaveProperty("status",409);
  });

  test("atomic edit failure preserves original ownership",async()=>{

    const crm=fixture();
    const id=await seed(crm);

    await claim(crm,id,phone);

    const before=await getContact(crm,id);

    crm.store.commit=async()=>{
      throw new StoreConflict();
    };

    await expect(edit(crm,id,{
      phone:replacement
    })).rejects.toHaveProperty("status",409);

    expect(await getContact(crm,id))
      .toEqual(before);

    await assertActiveOwner(
      crm,id,phone
    );

    expect(
      await resolve(crm,replacement)
    ).toBeNull();
  });

  test("revocation planner refuses foreign registry records",async()=>{

    const crm=fixture();
    const id=await seed(crm);

    await claim(crm,id,phone);

    await expect(
      preparePhoneRevocationWrites({
        crm,
        contactId:"c_"+"b".repeat(40),
        phone,
        actor,
        timestamp:"2026-12-11T00:00:00.000Z"
      })
    ).rejects.toHaveProperty("status",409);
  });

});

describe("Reconciliation suspension boundary",()=>{

  test.each(aliases)(
    "suspended primary cannot reconcile from %s",
    async value=>{

      const crm=fixture();
      const id=await seed(crm);

      await claim(crm,id,phone);

      await suspend(crm,id);

      await expect(
        reconcile(crm,value)
      ).rejects.toHaveProperty("status",409);
    }
  );

  test("unsuspended phone remains eligible",async()=>{

    const crm=fixture();
    const id=await seed(crm);

    await claim(crm,id,phone);

    expect(await reconcile(
      crm,"2025550100"
    )).toMatchObject({
      contactId:id,
      primary:true
    });
  });

  test("phone suspension does not disable email reconciliation",async()=>{

    const crm=fixture();
    const id=await seed(crm);

    await claim(crm,id,phone);

    await suspend(crm,id);

    expect(await resolveReconciliationIdentity(
      crm,{
        type:"email",
        value:"fictional@example.test"
      }
    )).toMatchObject({
      contactId:id,
      primary:true
    });
  });

  test("email suspension blocks primary email reconciliation",async()=>{

    const crm=fixture();
    const id=await seed(crm);

    await suspend(crm,id,"email");

    await expect(
      resolveReconciliationIdentity(
        crm,{
          type:"email",
          value:"fictional@example.test"
        }
      )
    ).rejects.toHaveProperty("status",409);
  });

});

describe.each([false,true])(
  "Cross-writer contention coordination=%s",
  coordinated=>{

    test("two staff edits cannot allocate equivalent replacement phones",async()=>{

      const crm=fixture(coordinated);

      const a=await seed(crm);

      const b=await seed(crm,{
        suffix:"b",
        number:"+12025550102",
        email:"second@example.test"
      });

      const commit=crm.store.commit.bind(
        crm.store
      );

      let arrivals=0;
      let release;

      const barrier=new Promise(resolve=>{
        release=resolve;
      });

      const timeout=setTimeout(
        release,1000
      );

      crm.store.commit=async(
        writes,options
      )=>{

        if(arrivals<2){

          arrivals++;

          if(arrivals===2){
            release();
          }

          await barrier;
        }

        return commit(writes,options);
      };

      let results;

      try{

        results=await Promise.allSettled([
          edit(crm,a,{
            phone:replacement
          }),
          edit(crm,b,{
            phone:"2025550101"
          })
        ]);

      }finally{

        clearTimeout(timeout);
        crm.store.commit=commit;
      }

      expect(arrivals).toBe(2);

      expect(results.filter(
        result=>result.status==="fulfilled"
      )).toHaveLength(1);

      const loser=results.find(
        result=>result.status==="rejected"
      );

      expect(loser.reason.status)
        .toBe(409);

      const winner=await resolve(
        crm,replacement
      );

      expect([a,b]).toContain(
        winner.contactId
      );

      await assertActiveOwner(
        crm,winner.contactId,replacement
      );
    });

    test("staff edit and manual intake compete for common registry keys",async()=>{

      const crm=fixture(coordinated);

      const id=await seed(crm);

      const commit=crm.store.commit.bind(
        crm.store
      );

      let arrivals=0;
      let release;

      const barrier=new Promise(resolve=>{
        release=resolve;
      });

      const timeout=setTimeout(
        release,1000
      );

      crm.store.commit=async(
        writes,options
      )=>{

        if(arrivals<2){

          arrivals++;

          if(arrivals===2){
            release();
          }

          await barrier;
        }

        return commit(writes,options);
      };

      let results;

      try{

        results=await Promise.allSettled([
          edit(crm,id,{
            phone:replacement
          }),

          createManualProspect(
            crm,{
              name:"Another Fictional Prospect",
              email:"",
              phone:"2025550101",
              source:"Phone",
              targetId:"virginia",
              interest:"General inquiry",
              recordingConfirmed:true
            },{actor}
          )
        ]);

      }finally{

        clearTimeout(timeout);
        crm.store.commit=commit;
      }

      expect(arrivals).toBe(2);

      expect(results.filter(
        result=>result.status==="fulfilled"
      )).toHaveLength(1);

      const loser=results.find(
        result=>result.status==="rejected"
      );

      expect(loser.reason.status)
        .toBe(409);

      const owner=await resolve(
        crm,replacement
      );

      await assertActiveOwner(
        crm,owner.contactId,replacement
      );

      const contacts=await crm.store.list(
        "contacts"
      );

      expect(contacts.filter(
        contact=>
          phoneIdentityRepresentations(
            contact.phone
          ).includes(replacement)
      )).toHaveLength(1);
    });

  }
);
