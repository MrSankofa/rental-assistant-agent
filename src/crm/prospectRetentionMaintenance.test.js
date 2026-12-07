"use strict";

const {
  FirestoreStore,
  StoreConflict
}=require("./storage");

const {
  migrateRetentionPage,
  cleanupExpiredAuthRequests
}=require("./prospectRetentionMaintenance");

const scope="rental-staging";

const collection="prospect-memory";

const authCollection="prospect-auth-requests";

const id="pm_"+"a".repeat(64);

const authId="par_"+"b".repeat(64);

const version="2026-12-07T14:00:00.000Z";

const expiresAt="2027-03-07T14:00:00.000Z";

const now=Date.parse(
  "2026-12-07T14:20:00.000Z"
);

function fixture(){

  const store=new FirestoreStore({
    projectId:"altruistic-platform",
    databaseId:"rental-email-staging",
    scope,
    fetchFn:jest.fn(async()=>{
      throw Error("Unexpected external HTTP request");
    })
  });

  store.request=jest.fn();

  return store;

}

function document(
  store,
  name=collection,
  documentId=id,
  value={id,expiresAt},
  fields={}
){

  return {
    name:store.path(name,documentId)
      .split("/v1/")[1],
    updateTime:version,
    fields:{
      payload:{
        stringValue:JSON.stringify(value)
      },
      ...fields
    }
  };

}

function pending(){

  return {
    id:authId,
    scope,
    schemaVersion:1,
    status:"pending",
    email:"fictional@example.test",
    propertyId:"ziegler",
    createdAt:version,
    expiresAt:"2026-12-07T14:10:00.000Z",
    deleteAfter:"2026-12-08T14:00:00.000Z"
  };

}

test("migration defaults to read-only inventory",async()=>{

  const store=fixture();

  store.request.mockResolvedValueOnce({
    documents:[document(store)]
  });

  const result=await migrateRetentionPage(
    store,scope,{collection}
  );

  expect(result).toMatchObject({
    apply:false,
    inspected:1,
    metadataRequired:1,
    metadataUpdated:0,
    complete:true
  });

  expect(store.request).toHaveBeenCalledTimes(1);

});

test("metadata migration preserves payload and uses version precondition",async()=>{

  const store=fixture();

  store.request
    .mockResolvedValueOnce({
      documents:[document(store)]
    })
    .mockResolvedValueOnce({});

  const result=await migrateRetentionPage(
    store,scope,{
      collection,apply:true
    }
  );

  expect(result.metadataUpdated).toBe(1);

  const [method,url,body]=
    store.request.mock.calls[1];

  expect(method).toBe("PATCH");

  const parsed=new URL(url);

  expect(parsed.searchParams.getAll(
    "updateMask.fieldPaths"
  )).toEqual(["retentionExpiresAt"]);

  expect(parsed.searchParams.get(
    "currentDocument.updateTime"
  )).toBe(version);

  expect(body.fields).toEqual({
    retentionExpiresAt:{
      timestampValue:expiresAt
    }
  });

});

test("already migrated document is not rewritten",async()=>{

  const store=fixture();

  store.request.mockResolvedValueOnce({
    documents:[document(
      store,collection,id,{id,expiresAt},{
        retentionExpiresAt:{
          timestampValue:expiresAt
        }
      }
    )]
  });

  const result=await migrateRetentionPage(
    store,scope,{
      collection,apply:true
    }
  );

  expect(result.unchanged).toBe(1);

  expect(store.request).toHaveBeenCalledTimes(1);

});

test("concurrent updates are never overwritten",async()=>{

  const store=fixture();

  store.request
    .mockResolvedValueOnce({
      documents:[document(store)]
    })
    .mockRejectedValueOnce(
      new StoreConflict()
    );

  const result=await migrateRetentionPage(
    store,scope,{
      collection,apply:true
    }
  );

  expect(result.conflicts).toBe(1);

  expect(result.metadataUpdated).toBe(0);

});

test("pagination reports remaining inventory",async()=>{

  const store=fixture();

  store.request.mockResolvedValueOnce({
    documents:[document(store)],
    nextPageToken:"next-page"
  });

  const result=await migrateRetentionPage(
    store,scope,{
      collection,
      pageSize:1,
      pageToken:"previous-page"
    }
  );

  expect(result.complete).toBe(false);

  expect(result.nextPageToken).toBe("next-page");

  const url=new URL(
    store.request.mock.calls[0][1]
  );

  expect(url.searchParams.get(
    "pageToken"
  )).toBe("previous-page");

});

test("malformed expiration is reported without writing",async()=>{

  const store=fixture();

  store.request.mockResolvedValueOnce({
    documents:[document(
      store,collection,id,{id,expiresAt:"invalid"}
    )]
  });

  const result=await migrateRetentionPage(
    store,scope,{
      collection,apply:true
    }
  );

  expect(result.invalid).toBe(1);

  expect(store.request).toHaveBeenCalledTimes(1);

});

test("cross-scope record is rejected",async()=>{

  const store=fixture();

  store.request.mockResolvedValueOnce({
    documents:[document(
      store,collection,id,{
        id,expiresAt,scope:"rental-live"
      }
    )]
  });

  const result=await migrateRetentionPage(
    store,scope,{
      collection,apply:true
    }
  );

  expect(result.invalid).toBe(1);

  expect(store.request).toHaveBeenCalledTimes(1);

});

test.each([
  "contacts",
  "engagements",
  "bookings",
  "leases"
])("permanent collection cannot be migrated: %s",async collection=>{

  const store=fixture();

  await expect(migrateRetentionPage(
    store,scope,{collection,apply:true}
  )).rejects.toThrow();

  expect(store.request).not.toHaveBeenCalled();

});

test("staging repository cannot target production scope",async()=>{

  const store=fixture();

  await expect(migrateRetentionPage(
    store,"rental-live",{collection}
  )).rejects.toThrow();

  expect(store.request).not.toHaveBeenCalled();

});

test("expired pending request is identified during dry run",async()=>{

  const store=fixture();

  store.request.mockResolvedValueOnce({
    documents:[document(
      store,authCollection,authId,pending()
    )]
  });

  const result=await migrateRetentionPage(
    store,scope,{
      collection:authCollection,
      now
    }
  );

  expect(result.scrubRequired).toBe(1);

  expect(result.scrubbed).toBe(0);

  expect(store.request).toHaveBeenCalledTimes(1);

});

test("expired request is scrubbed atomically without email delivery",async()=>{

  const store=fixture();

  store.request
    .mockResolvedValueOnce([
      {
        document:document(
          store,authCollection,
          authId,pending()
        )
      }
    ])
    .mockResolvedValueOnce({});

  const result=await cleanupExpiredAuthRequests(
    store,scope,{now,apply:true}
  );

  expect(result.scrubbed).toBe(1);

  const [method,url,query]=
    store.request.mock.calls[0];

  expect(method).toBe("POST");

  expect(url).toBe(
    store.base+":runQuery"
  );

  expect(query.structuredQuery.where
    .fieldFilter.field.fieldPath)
    .toBe("pendingAuthExpiresAt");

  expect(query.structuredQuery.limit)
    .toBe(100);

  const [,commitUrl,commit]=
    store.request.mock.calls[1];

  expect(commitUrl)
    .toContain("/documents:commit");

  const write=commit.writes[0];

  const payload=JSON.parse(
    write.update.fields.payload.stringValue
  );

  expect(payload.status).toBe("expired");

  expect(payload).not.toHaveProperty("email");

  expect(payload).not.toHaveProperty("propertyId");

  expect(write.currentDocument)
    .toEqual({updateTime:version});

  expect(write.updateMask.fieldPaths)
    .toContain("pendingAuthExpiresAt");

  expect(write.update.fields)
    .not.toHaveProperty("pendingAuthExpiresAt");

});

test("future request is not expired during migration",async()=>{

  const store=fixture();

  store.request.mockResolvedValueOnce({
    documents:[document(
      store,authCollection,authId,pending()
    )]
  });

  const result=await migrateRetentionPage(
    store,scope,{
      collection:authCollection,
      now:Date.parse(
        "2026-12-07T14:05:00.000Z"
      )
    }
  );

  expect(result.scrubRequired).toBe(0);

  expect(result.metadataRequired).toBe(1);

});

test("cleanup is bounded and dry-run by default",async()=>{

  const store=fixture();

  store.request.mockResolvedValueOnce([{
    document:document(
      store,authCollection,authId,pending()
    )
  }]);

  const result=await cleanupExpiredAuthRequests(
    store,scope,{limit:1,now}
  );

  expect(result.limitReached).toBe(true);

  expect(result.scrubRequired).toBe(1);

  expect(result.scrubbed).toBe(0);

  expect(store.request).toHaveBeenCalledTimes(1);

});
