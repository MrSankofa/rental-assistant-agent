"use strict";

const crypto = require("crypto");
const { authenticateCalendlyWebhook } =
  require("../http/calendlyAdapter");
const {
  verifyCalendlyOwnership,
  verifyApprovedCalendlyOwnership
} = require("./calendlyOwnership");
const { inspectCalendlyWebhook } =
  require("./calendlyIntegration");
const { processBooking, bookingId } =
  require("./calendlyBookings");

const fail = message =>
  Object.assign(new Error(message), { status: 503 });

function review(reason) {
  return {
    status: "requires-review",
    reason,
    crmUpdated: false
  };
}

// The public receiver can write only for an explicitly allowed test email.
// Compare a trusted Calendly email, never an unverified request field.
function allowedTestEmail(email, allowedEmailHash) {
  if (typeof email !== "string" ||
      !/^[a-f0-9]{64}$/.test(allowedEmailHash || "")) {
    return false;
  }

  const actual = crypto.createHash("sha256")
    .update(email.trim().toLowerCase())
    .digest();

  return crypto.timingSafeEqual(
    actual, Buffer.from(allowedEmailHash, "hex")
  );
}

// Trusted application boundary. All dependencies are server-controlled.
// Never expose this function directly to untrusted request parameters.
async function dispatchCalendlyWebhook({
  crm,
  rawBody,
  signatureHeader,
  signingKey,
  expectedEventTypeUri,
  expectedHostUri,
  fetchProviderResources,
  loadCrmCandidates,
  writesEnabled = false,
  allowedEmailHash = "",
  matchedWritesEnabled = false,
  useApprovedRegistry = false,
  now = Date.now()
}) {
  if (!crm?.store ||
      typeof fetchProviderResources !== "function") {
    throw fail("Trusted dispatcher dependencies unavailable");
  }

  function verifyOwnership(scheduledEvent) {
    return useApprovedRegistry
      ? verifyApprovedCalendlyOwnership({
          scheduledEvent
        })
      : verifyCalendlyOwnership({
          scheduledEvent,
          expectedEventTypeUri,
          expectedHostUri
        });
  }

  // Authenticate before performing any provider or CRM lookup.
  const normalized = authenticateCalendlyWebhook({
    rawBody,
    signatureHeader,
    signingKey,
    now
  });

  if (normalized.type === "created") {
    if (typeof loadCrmCandidates !== "function") {
      throw fail("CRM candidate lookup unavailable");
    }

    // Previously accepted bookings must remain idempotent after
    // the CRM advances beyond TOUR_OFFERED.
    const previous = await crm.store.get(
      "bookings", bookingId(normalized.inviteeId)
    );

    if (previous) {
      const provider = await fetchProviderResources({
        scheduledEventUri: normalized.scheduledEventUri,
        inviteeUri: normalized.inviteeId
      });

      const event = provider?.scheduledEvent;
      const invitee = provider?.invitee;

      const ownership = verifyOwnership(event);

      const engagement = previous.value.engagementId
        ? await crm.store.get(
            "engagements", previous.value.engagementId
          )
        : null;

      const contact = engagement
        ? await crm.store.get(
            "contacts", engagement.value.contactId
          )
        : null;

      if (!ownership.verified ||
          event?.uri !== normalized.scheduledEventUri ||
          invitee?.uri !== normalized.inviteeId ||
          invitee?.event !== event?.uri ||
          invitee?.email?.trim().toLowerCase() !==
            contact?.value.email?.trim().toLowerCase() ||
          previous.value.provider !== "calendly" ||
          previous.value.providerInviteeId !== normalized.inviteeId ||
          previous.value.propertyId !== ownership.propertyId ||
          !engagement ||
          !contact ||
          contact.value.archivedAt ||
          engagement.value.archivedAt ||
          (contact.value.scope &&
           contact.value.scope !== crm.scope) ||
          (engagement.value.scope &&
           engagement.value.scope !== crm.scope) ||
          engagement.value.domain !== "rental" ||
          engagement.value.targetId !== ownership.propertyId ||
          !["scheduled", "cancelled"].includes(previous.value.status)) {
        return review("existing-booking-ownership-mismatch");
      }

      if (previous.value.status === "cancelled") {
        return review("booking-already-cancelled");
      }

      if (event.status !== "active" ||
          invitee.status !== "active") {
        return review("appointment-not-active");
      }

      if (!writesEnabled) {
        return {
          status: "verified-dry-run",
          type: "created",
          crmUpdated: false
        };
      }

      // A previous worker may have persisted the booking
      // before its CRM transition completed.
      // Resume only after re-verifying provider ownership.
      if (previous.value.crmSyncStatus === "pending") {
        const email = invitee.email?.trim().toLowerCase();

        if (!email || email !== normalized.email) {
          return review("invitee-email-mismatch");
        }

        if (matchedWritesEnabled !== true &&
            !allowedTestEmail(email, allowedEmailHash)) {
          return review("prospect-not-allowlisted");
        }

        if (matchedWritesEnabled === true) {
          const answers = invitee.questions_and_answers;
          const purposes = Array.isArray(answers)
            ? answers.filter(item =>
                typeof item?.question === "string" &&
                item.question.trim().toLowerCase() ===
                  "appointment purpose"
              )
            : [];

          if (purposes.length !== 1 ||
              typeof purposes[0].answer !== "string" ||
              purposes[0].answer.trim().toLowerCase() !==
                "property tour") {
            return review("appointment-purpose-not-tour");
          }
        }

        const recovered = await processBooking(crm, {
          type: "created",
          inviteeId: normalized.inviteeId,
          engagementId: previous.value.engagementId,
          propertyId: ownership.propertyId,
          email,
          startsAt: event.start_time,
          endsAt: event.end_time
        });

        return {
          status: recovered.status,
          type: "created",
          crmUpdated: recovered.status === "scheduled"
        };
      }

      return {
        status: "duplicate",
        type: "created",
        crmUpdated: false
      };
    }

    const inspected = await inspectCalendlyWebhook({
      rawBody,
      signatureHeader,
      signingKey,
      expectedEventTypeUri,
      expectedHostUri,
      useApprovedRegistry,
      fetchProviderResources,
      loadCrmCandidates,
      now
    });

    if (!inspected.resolved) {
      return review(inspected.reason);
    }

    if (writesEnabled &&
        matchedWritesEnabled !== true &&
        !allowedTestEmail(inspected.booking.email, allowedEmailHash)) {
      return review("prospect-not-allowlisted");
    }

    if (!writesEnabled) {
      return {
        status: "verified-dry-run",
        type: "created",
        crmUpdated: false
      };
    }

    if (matchedWritesEnabled === true &&
        inspected.verifiedTourPurpose !== true) {
      return review("appointment-purpose-not-tour");
    }

    const result = await processBooking(crm, inspected.booking);

    return {
      status: result.status,
      type: "created",
      crmUpdated: result.status === "scheduled"
    };
  }

  // Cancellation requires checking Calendly's CURRENT state.
  // A valid signature by itself does not authorize CRM mutation.
  const provider = await fetchProviderResources({
    scheduledEventUri: normalized.scheduledEventUri,
    inviteeUri: normalized.inviteeId
  });

  if (!provider?.scheduledEvent || !provider?.invitee) {
    throw fail("Trusted Calendly records unavailable");
  }

  const event = provider.scheduledEvent;
  const invitee = provider.invitee;

  if (event.uri !== normalized.scheduledEventUri ||
      invitee.uri !== normalized.inviteeId ||
      invitee.event !== event.uri) {
    return review("provider-reference-mismatch");
  }

  const ownership = verifyOwnership(event);

  if (!ownership.verified) {
    return review(ownership.reason);
  }

  if (invitee.status !== "canceled") {
    return review("cancellation-not-confirmed");
  }

  // Only a previously trusted and persisted booking can identify
  // which CRM engagement is eligible for cancellation.
  const existing = await crm.store.get(
    "bookings", bookingId(normalized.inviteeId)
  );

  if (!existing ||
      existing.value.provider !== "calendly" ||
      existing.value.providerInviteeId !== normalized.inviteeId ||
      existing.value.propertyId !== ownership.propertyId ||
      !existing.value.engagementId ||
      !(
        ["scheduled", "cancelled"].includes(existing.value.status) ||
        (
          existing.value.status === "pending-review" &&
          existing.value.crmSyncStatus === "requires-review" &&
          existing.value.reviewReason === "competing-tour-ownership"
        )
      )) {
    return review("booking-ownership-unavailable");
  }

  const engagement = await crm.store.get(
    "engagements", existing.value.engagementId
  );

  const contact = engagement
    ? await crm.store.get(
        "contacts", engagement.value.contactId
      )
    : null;

  const email = typeof invitee.email === "string"
    ? invitee.email.trim().toLowerCase()
    : "";

  if (!engagement ||
      engagement.value.archivedAt ||
      (engagement.value.scope &&
       engagement.value.scope !== crm.scope) ||
      engagement.value.domain !== "rental" ||
      engagement.value.targetId !== ownership.propertyId ||
      !contact ||
      contact.value.archivedAt ||
      (contact.value.scope &&
       contact.value.scope !== crm.scope) ||
      !email ||
      contact.value.email?.trim().toLowerCase() !== email) {
    return review("crm-ownership-mismatch");
  }

  if (writesEnabled &&
      matchedWritesEnabled !== true &&
      !allowedTestEmail(email, allowedEmailHash)) {
    return review("prospect-not-allowlisted");
  }

  if (!writesEnabled) {
    return {
      status: "verified-dry-run",
      type: "canceled",
      crmUpdated: false
    };
  }

  const result = await processBooking(crm, {
    type: "canceled",
    inviteeId: normalized.inviteeId
  });

  return {
    status: result.status,
    type: "canceled",
    crmUpdated: result.status === "cancelled"
  };
}

module.exports = { dispatchCalendlyWebhook };
