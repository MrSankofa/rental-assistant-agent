"use strict";

const {
  FirestoreStore
}=require("./storage");

const expiresAt="2027-03-07T14:00:00.000Z";

const id="pm_"+"a".repeat(64);

function fixture(){

  const fetchFn=jest.fn(async()=>({
    ok:true,
    status:200,
    json:async()=>({})
  }));

  const store=new FirestoreStore({
    projectId:"altruistic-platform",
    databaseId:"rental-email-staging",
    scope:"rental-staging",
    fetchFn
  });

  store.bearer=async()=>"fictional-token";

  return {store,fetchFn};

}

test("Firestore create writes native retention timestamp",async()=>{

  const {store,fetchFn}=fixture();

  const value={
    id,expiresAt,
    facts:{preferredMoveInDate:"2027-01-15"}
  };

  await store.create(
    "prospect-memory",id,value
  );

  const [url,options]=fetchFn.mock.calls[0];

  expect(url).toContain(
    "/databases/rental-email-staging/"
  );

  expect(options.method).toBe("POST");

  expect(JSON.parse(options.body).fields)
    .toEqual({
      payload:{
        stringValue:JSON.stringify(value)
      },
      retentionExpiresAt:{
        timestampValue:expiresAt
      }
    });

});

test("Firestore replacement updates payload and retention together",async()=>{

  const {store,fetchFn}=fixture();

  const version="2026-12-07T14:00:00.000Z";

  await store.replace(
    "prospect-memory",id,{id,expiresAt},version
  );

  const [url,options]=fetchFn.mock.calls[0];

  expect(options.method).toBe("PATCH");

  const parsed=new URL(url);

  expect(parsed.searchParams.getAll(
    "updateMask.fieldPaths"
  )).toEqual([
    "payload","retentionExpiresAt"
  ]);

  expect(parsed.searchParams.get(
    "currentDocument.updateTime"
  )).toBe(version);

  expect(JSON.parse(options.body).fields
    .retentionExpiresAt
  ).toEqual({
    timestampValue:expiresAt
  });

});

test("atomic commit applies retention only to managed collections",async()=>{

  const {store,fetchFn}=fixture();

  const version="2026-12-07T14:00:00.000Z";

  const contactId="c_"+"b".repeat(40);

  await store.commit([{
    operation:"replace",
    collection:"contacts",
    id:contactId,
    expectedVersion:version,
    value:{id:contactId,expiresAt}
  },{
    operation:"replace",
    collection:"prospect-memory",
    id,
    expectedVersion:version,
    value:{id,expiresAt}
  }]);

  const [,options]=fetchFn.mock.calls[0];

  const writes=JSON.parse(
    options.body
  ).writes;

  expect(writes[0].update.fields)
    .not.toHaveProperty("retentionExpiresAt");

  expect(writes[0].updateMask.fieldPaths)
    .toEqual(["payload"]);

  expect(writes[1].update.fields
    .retentionExpiresAt
  ).toEqual({
    timestampValue:expiresAt
  });

  expect(writes[1].updateMask.fieldPaths)
    .toEqual([
      "payload","retentionExpiresAt"
    ]);

  for(const write of writes){
    expect(write.currentDocument)
      .toEqual({updateTime:version});
  }

});

test("legacy payload without retention metadata remains readable",()=>{

  const {store}=fixture();

  const value={id,expiresAt};

  const decoded=store.decode({
    fields:{
      payload:{
        stringValue:JSON.stringify(value)
      }
    },
    updateTime:"2026-12-07T14:00:00.000Z"
  });

  expect(decoded.value).toEqual(value);

});

test("invalid retention record fails before issuing Firestore request",async()=>{

  const {store,fetchFn}=fixture();

  await expect(store.create(
    "prospect-memory",id,{id}
  )).rejects.toThrow();

  expect(fetchFn).not.toHaveBeenCalled();

});

test("atomic create includes expiration without changing create precondition",async()=>{

  const {store,fetchFn}=fixture();

  await store.commit([{
    operation:"create",
    collection:"prospect-memory",
    id,
    value:{id,expiresAt}
  }]);

  const [,options]=fetchFn.mock.calls[0];

  const write=JSON.parse(
    options.body
  ).writes[0];

  expect(write.currentDocument)
    .toEqual({exists:false});

  expect(write.update.fields
    .retentionExpiresAt
  ).toEqual({
    timestampValue:expiresAt
  });

});
