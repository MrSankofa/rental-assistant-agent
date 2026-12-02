"use strict";

const {
  getApprovedEvent,
  getPropertyEvent,
  listApprovedEvents,
  isApprovedProperty
} = require("./calendlyEventRegistry");

const DEARBORN =
  "https://api.calendly.com/event_types/" +
  "dee239b2-15fd-44b2-a343-f41e9ce2488e";

const DETROIT =
  "https://api.calendly.com/event_types/" +
  "a46c8135-40e3-4090-8942-ae9d6517c7d5";

const PHONE =
  "https://api.calendly.com/event_types/" +
  "c40fee11-8404-4891-a4e0-37de7c76157c";

const HOST =
  "https://api.calendly.com/users/" +
  "3cf40dec-d274-4901-84af-89910edd3640";

describe("Approved Calendly event registry", () => {

  test("recognizes Dearborn Heights", () => {
    expect(getApprovedEvent(DEARBORN)).toEqual({
      propertyId: "ziegler",
      eventTypeUri: DEARBORN,
      hostUri: HOST,
      schedulingUrl:
        "https://calendly.com/altruistic-re/dearborn-heights-rental",
      purpose: "tour"
    });
  });

  test("recognizes Detroit", () => {
    expect(getApprovedEvent(DETROIT)).toEqual({
      propertyId: "virginia",
      eventTypeUri: DETROIT,
      hostUri: HOST,
      schedulingUrl:
        "https://calendly.com/altruistic-re/detroit-rental",
      purpose: "tour"
    });
  });

  test("does not approve the phone interview event", () => {
    expect(getApprovedEvent(PHONE)).toBeNull();
  });

  test.each([
    null,
    undefined,
    "",
    "unknown",
    "https://example.com/event_types/detroit",
    "https://api.calendly.com/event_types/unknown",
    DEARBORN + "?property=virginia",
    DETROIT + "/",
    "__proto__",
    "constructor",
    "toString"
  ])("rejects unapproved event input %p", input => {
    expect(getApprovedEvent(input)).toBeNull();
  });

  test.each([
    ["ziegler", DEARBORN],
    ["virginia", DETROIT]
  ])("resolves property %s to its event", (property,uri) => {
    expect(
      getPropertyEvent(property).eventTypeUri
    ).toBe(uri);
  });

  test.each([
    null,
    undefined,
    "",
    "unknown",
    "Detroit",
    "Dearborn Heights",
    "__proto__",
    "constructor"
  ])("rejects unknown property %p", property => {
    expect(getPropertyEvent(property)).toBeNull();
    expect(isApprovedProperty(property)).toBe(false);
  });

  test("both internal property identifiers are approved", () => {
    expect(isApprovedProperty("ziegler")).toBe(true);
    expect(isApprovedProperty("virginia")).toBe(true);
  });

  test("registry contains exactly two approved events", () => {
    expect(listApprovedEvents()).toHaveLength(2);
  });

  test("event identifiers are unique", () => {
    const events = listApprovedEvents();

    expect(new Set(
      events.map(event => event.eventTypeUri)
    ).size).toBe(events.length);
  });

  test("property identifiers are unique", () => {
    const events = listApprovedEvents();

    expect(new Set(
      events.map(event => event.propertyId)
    ).size).toBe(events.length);
  });

  test("registry entries cannot be mutated", () => {
    for (const event of listApprovedEvents()) {
      expect(Object.isFrozen(event)).toBe(true);
    }
  });

  test("registry collection cannot be mutated", () => {
    expect(
      Object.isFrozen(listApprovedEvents())
    ).toBe(true);
  });

  test("all approved events are rental tours", () => {
    expect(listApprovedEvents().every(
      event => event.purpose === "tour"
    )).toBe(true);
  });

  test("all approved events require the verified host", () => {
    expect(listApprovedEvents().every(
      event => event.hostUri === HOST
    )).toBe(true);
  });

  test("event URI matching is exact", () => {
    expect(
      getApprovedEvent(DEARBORN.toUpperCase())
    ).toBeNull();
  });

  test("property cannot be selected by display name", () => {
    expect(getPropertyEvent("Detroit")).toBeNull();
  });

});
