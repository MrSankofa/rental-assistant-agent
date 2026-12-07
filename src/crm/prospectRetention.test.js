"use strict";

const {
  RETENTION_FIELD,
  EXPIRING_COLLECTIONS,
  retentionManaged,
  retentionTimestamp,
  retentionFields,
  retentionUpdateMask
}=require("./prospectRetention");

const createdAt="2026-12-07T14:00:00.000Z";

const expiresAt="2026-12-07T14:10:00.000Z";

const deleteAfter="2026-12-08T14:00:00.000Z";

const request={
  status:"pending",
  createdAt,
  expiresAt,
  deleteAfter,
  email:"fictional@example.test",
  propertyId:"ziegler"
};

test("retention is limited to approved ephemeral collections",()=>{

  expect(EXPIRING_COLLECTIONS).toEqual([
    "prospect-auth-requests",
    "prospect-auth-limits",
    "returnlinks",
    "prospectsessions",
    "prospectconversations",
    "prospect-memory"
  ]);

});

test.each([
  "contacts",
  "engagements",
  "bookings",
  "tasks",
  "audit",
  "leases",
  "appointment-reviews",
  "lease-owner-drafts"
])("business record is excluded from TTL: %s",collection=>{

  expect(retentionManaged(collection)).toBe(false);

  expect(retentionFields(collection,{
    expiresAt
  })).toEqual({});

  expect(retentionUpdateMask(collection))
    .toEqual(["payload"]);

});

test("pending request is eligible for deletion at logical expiry",()=>{

  expect(retentionTimestamp(
    "prospect-auth-requests",request
  )).toBe(expiresAt);

});

test.each([
  "processing",
  "processed",
  "expired",
  "delivery-uncertain"
])("scrubbed request retains bounded metadata: %s",status=>{

  expect(retentionTimestamp(
    "prospect-auth-requests",{
      status,
      createdAt,
      expiresAt,
      deleteAfter
    }
  )).toBe(deleteAfter);

});

test("processed request cannot retain an email",()=>{

  expect(()=>retentionTimestamp(
    "prospect-auth-requests",{
      ...request,status:"processed"
    }
  )).toThrow();

});

test("authentication lifetime cannot be extended",()=>{

  expect(()=>retentionTimestamp(
    "prospect-auth-requests",{
      ...request,
      expiresAt:"2027-01-01T00:00:00.000Z"
    }
  )).toThrow();

});

test("request deletion deadline cannot be extended",()=>{

  expect(()=>retentionTimestamp(
    "prospect-auth-requests",{
      ...request,
      deleteAfter:"2027-01-01T00:00:00.000Z"
    }
  )).toThrow();

});

test("rate limiter retention exceeds enforcement window",()=>{

  expect(retentionTimestamp(
    "prospect-auth-limits",{
      startedAt:Date.parse(createdAt)
    }
  )).toBe(deleteAfter);

});

test.each([
  "returnlinks",
  "prospectsessions",
  "prospectconversations",
  "prospect-memory"
])("native timestamp follows declared expiration: %s",collection=>{

  expect(retentionFields(collection,{
    expiresAt
  })).toEqual({
    [RETENTION_FIELD]:{
      timestampValue:expiresAt
    }
  });

  expect(retentionUpdateMask(collection))
    .toEqual(["payload",RETENTION_FIELD]);

});

test.each([
  undefined,
  null,
  "invalid",
  "2027-02-30T00:00:00.000Z",
  "2027-01-15",
  "2027-01-15T00:00:00Z"
])("malformed expiry is rejected: %s",expiresAt=>{

  expect(()=>retentionTimestamp(
    "prospect-memory",{expiresAt}
  )).toThrow();

});

test("pending requests expose a native cleanup deadline",()=>{

  expect(retentionFields(
    "prospect-auth-requests",request
  )).toEqual({
    retentionExpiresAt:{
      timestampValue:expiresAt
    },
    pendingAuthExpiresAt:{
      timestampValue:expiresAt
    }
  });

});

test("processed request removes pending cleanup field",()=>{

  expect(retentionFields(
    "prospect-auth-requests",{
      status:"processed",
      createdAt,
      expiresAt,
      deleteAfter
    }
  )).toEqual({
    retentionExpiresAt:{
      timestampValue:deleteAfter
    }
  });

  expect(retentionUpdateMask(
    "prospect-auth-requests"
  )).toEqual([
    "payload",
    "retentionExpiresAt",
    "pendingAuthExpiresAt"
  ]);

});
