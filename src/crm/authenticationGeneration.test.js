"use strict";

const {
  MemoryStore,
  StoreConflict
}=require("./storage");

const {
  COLLECTION,
  authenticationGenerationId,
  readAuthenticationGeneration,
  prepareAuthenticationGenerationRotation,
  authenticationGenerationMatches
}=require("./authenticationGeneration");

const scope="rental-staging";

const email="fictional@example.test";

function fixture(){

  return {
    scope,
    store:new MemoryStore()
  };
}

test("generation identifier is deterministic",()=>{

  expect(
    authenticationGenerationId(
      scope,email
    )
  ).toBe(
    authenticationGenerationId(
      scope,email
    )
  );
});

test("email normalization preserves generation identity",()=>{

  expect(
    authenticationGenerationId(
      scope," Fictional@Example.Test "
    )
  ).toBe(
    authenticationGenerationId(
      scope,email
    )
  );
});

test("generation identifiers are isolated by workspace",()=>{

  expect(
    authenticationGenerationId(
      "rental-live",email
    )
  ).not.toBe(
    authenticationGenerationId(
      scope,email
    )
  );
});

test("generation identifier does not contain raw email",()=>{

  const id=
    authenticationGenerationId(
      scope,email
    );

  expect(id)
    .toMatch(/^ag_[a-f0-9]{64}$/);

  expect(id).not.toContain(email);
});

test("different email identities have different generations",()=>{

  expect(
    authenticationGenerationId(
      scope,email
    )
  ).not.toBe(
    authenticationGenerationId(
      scope,"different@example.test"
    )
  );
});

test("invalid identity references fail closed",()=>{

  expect(()=>
    authenticationGenerationId(
      scope,"not-an-email"
    )
  ).toThrow();

  expect(()=>
    authenticationGenerationId(
      "unknown-scope",email
    )
  ).toThrow();
});

test("absent generation has explicit initial state",async()=>{

  const crm=fixture();

  expect(
    await readAuthenticationGeneration(
      crm,email
    )
  ).toEqual({
    id:authenticationGenerationId(
      scope,email
    ),
    generation:null,
    version:null
  });
});

test("generation rotation creates opaque metadata",async()=>{

  const crm=fixture();

  const write=
    await prepareAuthenticationGenerationRotation(
      crm,email
    );

  expect(write.operation)
    .toBe("create");

  expect(write.collection)
    .toBe(COLLECTION);

  expect(write.value.generation)
    .toMatch(/^[a-f0-9]{40}$/);

  expect(
    JSON.stringify(write.value)
  ).not.toContain(email);

  await crm.store.commit([write]);

  const current=
    await readAuthenticationGeneration(
      crm,email
    );

  expect(current.generation)
    .toBe(write.value.generation);

  expect(current.version)
    .not.toBeNull();
});

test("generation rotation invalidates older request provenance",async()=>{

  const crm=fixture();

  const before=
    await readAuthenticationGeneration(
      crm,email
    );

  await crm.store.commit([
    await prepareAuthenticationGenerationRotation(
      crm,email
    )
  ]);

  const after=
    await readAuthenticationGeneration(
      crm,email
    );

  expect(
    authenticationGenerationMatches(
      before,after
    )
  ).toBe(false);

  expect(
    authenticationGenerationMatches(
      after,after
    )
  ).toBe(true);
});

test("repeated rotation uses version preconditions",async()=>{

  const crm=fixture();

  await crm.store.commit([
    await prepareAuthenticationGenerationRotation(
      crm,email
    )
  ]);

  const first=
    await readAuthenticationGeneration(
      crm,email
    );

  const secondWrite=
    await prepareAuthenticationGenerationRotation(
      crm,email
    );

  expect(secondWrite.operation)
    .toBe("replace");

  expect(secondWrite.expectedVersion)
    .toBe(first.version);

  await crm.store.commit([
    secondWrite
  ]);

  const second=
    await readAuthenticationGeneration(
      crm,email
    );

  expect(second.generation)
    .not.toBe(first.generation);
});

test("concurrent rotations cannot overwrite one another",async()=>{

  const crm=fixture();

  const first=
    await prepareAuthenticationGenerationRotation(
      crm,email
    );

  const second=
    await prepareAuthenticationGenerationRotation(
      crm,email
    );

  await crm.store.commit([first]);

  await expect(
    crm.store.commit([second])
  ).rejects.toBeInstanceOf(
    StoreConflict
  );

  const current=
    await readAuthenticationGeneration(
      crm,email
    );

  expect(current.generation)
    .toBe(first.value.generation);
});

test("identity mutation and generation rotation are atomic",async()=>{

  const crm=fixture();

  const contactId=
    "c_"+"a".repeat(40);

  await crm.store.create(
    "contacts",
    contactId,{
      id:contactId,
      email
    }
  );

  const before=
    await readAuthenticationGeneration(
      crm,email
    );

  const write=
    await prepareAuthenticationGenerationRotation(
      crm,email
    );

  await expect(
    crm.store.commit([
      write,
      {
        operation:"replace",
        collection:"contacts",
        id:contactId,
        expectedVersion:"stale",
        value:{
          id:contactId,
          email:"replacement@example.test"
        }
      }
    ])
  ).rejects.toBeInstanceOf(
    StoreConflict
  );

  expect(
    await readAuthenticationGeneration(
      crm,email
    )
  ).toEqual(before);

  expect(
    (await crm.store.get(
      "contacts",contactId
    )).value.email
  ).toBe(email);
});

test("malformed generation records cannot be accepted",async()=>{

  const crm=fixture();

  const id=
    authenticationGenerationId(
      scope,email
    );

  await crm.store.create(
    COLLECTION,id,{
      id,
      scope,
      schemaVersion:1,
      generation:"invalid"
    }
  );

  await expect(
    readAuthenticationGeneration(
      crm,email
    )
  ).rejects.toThrow();
});

test("generation comparison rejects different identity references",async()=>{

  const crm=fixture();

  const first=
    await readAuthenticationGeneration(
      crm,email
    );

  const second=
    await readAuthenticationGeneration(
      crm,"different@example.test"
    );

  expect(
    authenticationGenerationMatches(
      first,second
    )
  ).toBe(false);
});

test("generation comparison rejects malformed provenance",()=>{

  expect(
    authenticationGenerationMatches(
      null,null
    )
  ).toBe(false);

  expect(
    authenticationGenerationMatches(
      {},{}
    )
  ).toBe(false);
});
