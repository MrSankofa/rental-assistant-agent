"use strict";

// Application-controlled event ownership configuration.
// Never derive an approved property from a webhook payload.

const HOST =
  "https://api.calendly.com/users/" +
  "3cf40dec-d274-4901-84af-89910edd3640";

const EVENT_PREFIX =
  "https://api.calendly.com/event_types/";

const events = Object.freeze([
  Object.freeze({
    propertyId: "ziegler",
    eventTypeUri:
      EVENT_PREFIX +
      "dee239b2-15fd-44b2-a343-f41e9ce2488e",
    hostUri: HOST,
    schedulingUrl:
      "https://calendly.com/altruistic-re/dearborn-heights-rental",
    purpose: "tour"
  }),
  Object.freeze({
    propertyId: "virginia",
    eventTypeUri:
      EVENT_PREFIX +
      "a46c8135-40e3-4090-8942-ae9d6517c7d5",
    hostUri: HOST,
    schedulingUrl:
      "https://calendly.com/altruistic-re/detroit-rental",
    purpose: "tour"
  })
]);

function getApprovedEvent(eventTypeUri) {
  if (typeof eventTypeUri !== "string") {
    return null;
  }

  return events.find(
    event => event.eventTypeUri === eventTypeUri
  ) || null;
}

function getPropertyEvent(propertyId) {
  if (typeof propertyId !== "string") {
    return null;
  }

  return events.find(
    event => event.propertyId === propertyId
  ) || null;
}

function isApprovedProperty(propertyId) {
  return getPropertyEvent(propertyId) !== null;
}

function listApprovedEvents() {
  return events;
}

module.exports = Object.freeze({
  getApprovedEvent,
  getPropertyEvent,
  isApprovedProperty,
  listApprovedEvents
});
