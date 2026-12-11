"use strict";

const crypto = require("crypto");

const {
  identitySuspended
}=require("./contactIdentitySuspension");
const { StoreConflict, MemoryStore } = require("./storage");
const { isApprovedProperty } =
  require("./calendlyEventRegistry");

const fail = (status, message) =>
  Object.assign(new Error(message), { status });

const bookingId = inviteeId =>
  "b_" + crypto.createHash("sha256")
    .update(inviteeId).digest("hex").slice(0, 40);

function validate(event) {
  if (!event || typeof event !== "object" ||
      !["created", "canceled"].includes(event.type) ||
      typeof event.inviteeId !== "string" ||
      !/^https:\/\/api\.calendly\.com\/scheduled_events\/[a-zA-Z0-9-]+\/invitees\/[a-zA-Z0-9-]+$/.test(event.inviteeId)) {
    throw fail(400, "Invalid normalized booking event");
  }

  if (event.type === "created") {
    if (!isApprovedProperty(event.propertyId) ||
        typeof event.engagementId !== "string" ||
        typeof event.email !== "string" ||
        typeof event.startsAt !== "string" ||
        typeof event.endsAt !== "string" ||
        !Number.isFinite(Date.parse(event.startsAt)) ||
        !Number.isFinite(Date.parse(event.endsAt)) ||
        Date.parse(event.endsAt) <= Date.parse(event.startsAt)) {
      throw fail(400, "Invalid booking details");
    }
  }
}

async function matchedEngagement(crm, event) {
  const row = await crm.store.get("engagements", event.engagementId);
  if (!row) return null;

  const engagement = row.value;
  if (engagement.domain !== "rental" ||
      engagement.targetId !== event.propertyId ||
      engagement.archivedAt ||
      engagement.supersededBy ||
      (engagement.scope && engagement.scope !== crm.scope) ||
      engagement.stage !== "TOUR_OFFERED" ||
      (engagement.activeTourBookingId &&
       engagement.activeTourBookingId !==
         bookingId(event.inviteeId))) return null;

  const contactRow = await crm.store.get("contacts", engagement.contactId);
  if (!contactRow ||
      contactRow.value.archivedAt ||
      identitySuspended(contactRow.value,"email") ||
      (contactRow.value.scope &&
       contactRow.value.scope !== crm.scope) ||
      contactRow.value.email?.trim().toLowerCase() !==
        event.email.trim().toLowerCase()) {
    return null;
  }

  return {
    ...engagement,
    engagementVersion:row.version,
    contactVersion:contactRow.version,
    engagementValue:engagement,
    contactValue:contactRow.value
  };
}

// TRUST BOUNDARY: only invoke this from trusted internal code.
// A future HTTP adapter must verify Calendly signatures first.
// Never accept these fields directly from an unauthenticated caller.
async function processBooking(crm, event) {
  validate(event);
  if (!crm || !crm.store) throw fail(503, "CRM unavailable");

  const id = bookingId(event.inviteeId);
  const existing = await crm.store.get("bookings", id);

  if (event.type === "canceled") {
    if (!existing) {
      const now = new Date().toISOString();
      const inserted = await crm.store.create("bookings", id, {
        id,
        provider: "calendly",
        providerInviteeId: event.inviteeId,
        propertyId: null,
        engagementId: null,
        startsAt: null,
        endsAt: null,
        status: "cancelled",
        crmSyncStatus: "requires-review",
        cancellationReceivedBeforeBooking: true,
        createdAt: now,
        updatedAt: now
      });

      return {
        status: inserted ? "unmatched-cancellation" : "duplicate"
      };
    }

    // Record cancellation first. Any interrupted CRM update remains
    // discoverable and retryable without restoring a scheduled booking.
    for (let attempt = 0; attempt < 4; attempt++) {
      const row = await crm.store.get("bookings", id);
      if (!row) throw fail(503, "Booking disappeared");

      // Provider cancellation is evidence about the external
      // appointment, not proof of the landlord's attendance outcome.
      const resolvedAttendance=[
        "completed","no-show"
      ].includes(row.value.status);

      if(resolvedAttendance){

        if(row.value.provider!=="calendly" ||
           row.value.providerInviteeId!==event.inviteeId){

          throw fail(409,"Provider booking identity requires review");
        }

        if(row.value.providerStatus==="canceled" &&
           row.value.providerOutcomeConflict===true){

          return {status:"requires-review"};
        }

        try{

          const observedAt=new Date().toISOString();

          await crm.store.replace("bookings",id,{
            ...row.value,
            providerStatus:"canceled",
            providerCancellationObservedAt:observedAt,
            providerOutcomeConflict:true,
            updatedAt:observedAt
          },row.version);

          return {status:"requires-review"};

        }catch(error){

          if(!(error instanceof StoreConflict))throw error;

          if(attempt===3)throw error;

          continue;
        }
      }

      if (row.value.status === "cancelled") break;

      // A competing appointment never acquired the
      // engagement lifecycle. Its cancellation must
      // not transition that engagement.
      if (
        row.value.status === "pending-review" &&
        row.value.crmSyncStatus === "requires-review" &&
        row.value.reviewReason === "competing-tour-ownership"
      ) {
        try {
          await crm.store.replace("bookings", id, {
            ...row.value,
            status: "cancelled",
            crmSyncStatus: "requires-review",
            updatedAt: new Date().toISOString()
          }, row.version);

          return { status: "requires-review" };

        } catch (error) {
          if (!(error instanceof StoreConflict)) throw error;
          if (attempt === 3) throw error;
          continue;
        }
      }

      try {
        await crm.store.replace("bookings", id, {
          ...row.value,
          status: "cancelled",
          crmSyncStatus: row.value.engagementId
            ? "pending" : "requires-review",
          updatedAt: new Date().toISOString()
        }, row.version);
        break;
      } catch (error) {
        if (!(error instanceof StoreConflict)) throw error;
        if (attempt === 3) throw error;
      }
    }

    for (let attempt = 0; attempt < 4; attempt++) {
      const row = await crm.store.get("bookings", id);
      if (!row || row.value.status !== "cancelled") {
        throw fail(503, "Cancellation record unavailable");
      }

      const booking = row.value;
      if (booking.crmSyncStatus === "completed") {
        const currentEngagement = booking.engagementId
          ? await crm.store.get("engagements", booking.engagementId)
          : null;

        if (currentEngagement?.value.stage !== "TOUR_SCHEDULED" ||
            (currentEngagement.value.activeTourBookingId &&
             currentEngagement.value.activeTourBookingId !== id)) {
          return { status: "duplicate" };
        }

        // A late creation worker may have rescheduled the CRM after
        // cancellation was marked completed. Repair the stage.
        await crm.transition(
          booking.engagementId,
          { stage: "TOUR_CANCELLED", bookingId: id },
          "calendar-verified"
        );

        return { status: "cancelled" };
      }
      if (booking.crmSyncStatus === "requires-review" ||
          !booking.engagementId) {
        return { status: "requires-review" };
      }

      const engagement = await crm.store.get(
        "engagements", booking.engagementId
      );

      const stage = engagement?.value.stage;

      const differentActiveBooking =
        engagement?.value.activeTourBookingId &&
        engagement.value.activeTourBookingId !== id;

      if (differentActiveBooking) {
        try {
          await crm.store.replace("bookings", id, {
            ...booking,
            crmSyncStatus: "completed",
            updatedAt: new Date().toISOString()
          }, row.version);

          return { status: "duplicate" };
        } catch (error) {
          if (!(error instanceof StoreConflict)) throw error;
          continue;
        }
      }

      if (stage === "TOUR_SCHEDULED") {
        try {
          await crm.transition(
            booking.engagementId,
            { stage: "TOUR_CANCELLED", bookingId: id },
            "calendar-verified"
          );
        } catch (error) {
          // A concurrent worker might already have transitioned it.
          // Recheck on a later retry rather than overwrite the CRM.
          throw error;
        }
      } else if (stage !== "TOUR_OFFERED" &&
                 stage !== "TOUR_CANCELLED") {
        try {
          await crm.store.replace("bookings", id, {
            ...booking,
            crmSyncStatus: "requires-review",
            updatedAt: new Date().toISOString()
          }, row.version);
          return { status: "requires-review" };
        } catch (error) {
          if (!(error instanceof StoreConflict)) throw error;
          continue;
        }
      }

      const latest = await crm.store.get("bookings", id);
      if (!latest || latest.value.status !== "cancelled") {
        throw fail(503, "Cancellation changed during synchronization");
      }
      if (latest.value.crmSyncStatus === "completed") {
        return { status: "cancelled" };
      }

      try {
        await crm.store.replace("bookings", id, {
          ...latest.value,
          crmSyncStatus: "completed",
          updatedAt: new Date().toISOString()
        }, latest.version);
        return { status: "cancelled" };
      } catch (error) {
        if (!(error instanceof StoreConflict)) throw error;
      }
    }
    throw new StoreConflict();
  }

  // Preserve a genuine provider appointment that
  // lost CRM ownership, without presenting it as
  // the prospect's current scheduled tour.
  async function markOwnershipConflict() {
    for (let attempt = 0; attempt < 4; attempt++) {
      const current = await crm.store.get(
        "bookings", id
      );

      if (!current) {
        throw fail(503, "Booking disappeared");
      }

      if (current.value.status === "cancelled") {
        return { status: "requires-review" };
      }

      if (current.value.status === "pending-review" &&
          current.value.crmSyncStatus === "requires-review") {
        return { status: "requires-review" };
      }

      if (current.value.crmSyncStatus === "completed") {
        return { status: "requires-review" };
      }

      try {
        await crm.store.replace("bookings", id, {
          ...current.value,
          status: "pending-review",
          crmSyncStatus: "requires-review",
          reviewReason: "competing-tour-ownership",
          updatedAt: new Date().toISOString()
        }, current.version);

        return { status: "requires-review" };

      } catch (error) {
        if (!(error instanceof StoreConflict)) {
          throw error;
        }
      }
    }

    throw new StoreConflict();
  }

  async function competingOwnership(engagementId) {
    const row = await crm.store.get(
      "engagements", engagementId
    );

    return Boolean(
      row?.value.activeTourBookingId &&
      row.value.activeTourBookingId !== id
    );
  }

  async function markSynced() {
    for (let attempt = 0; attempt < 4; attempt++) {
      const current = await crm.store.get("bookings", id);
      if (!current) throw fail(503, "Booking disappeared");
      if (current.value.status !== "scheduled") {
        if (current.value.status === "cancelled") {
          // Reconcile after a creation/cancellation race.
          await processBooking(crm, {
            type: "canceled",
            inviteeId: event.inviteeId
          });
        }
        return { status: "requires-review" };
      }
      if (await competingOwnership(
        current.value.engagementId
      )) {
        return markOwnershipConflict();
      }

      if (current.value.crmSyncStatus === "completed") {
        return { status: "scheduled", bookingId: id };
      }
      try {
        await crm.store.replace("bookings", id, {
          ...current.value,
          crmSyncStatus: "completed",
          updatedAt: new Date().toISOString()
        }, current.version);
        return { status: "scheduled", bookingId: id };
      } catch (error) {
        if (!(error instanceof StoreConflict)) throw error;
      }
    }
    throw new StoreConflict();
  }

  if (existing) {
    const booking = existing.value;

    if (booking.status !== "scheduled" ||
        booking.engagementId !== event.engagementId ||
        booking.propertyId !== event.propertyId ||
        booking.providerInviteeId !== event.inviteeId) {
      return { status: "duplicate" };
    }

    const engagement = await crm.store.get(
      "engagements", booking.engagementId
    );

    if (engagement?.value.activeTourBookingId &&
        engagement.value.activeTourBookingId !== id) {
      return markOwnershipConflict();
    }

    if (engagement?.value.stage === "TOUR_SCHEDULED") {
      if (booking.crmSyncStatus !== "completed") {
        return markSynced();
      }
      return { status: "duplicate" };
    }

    if (engagement?.value.stage !== "TOUR_OFFERED") {
      return { status: "requires-review" };
    }

    const match = await matchedEngagement(crm, event);
    if (!match) return { status: "requires-review" };

    try {
      await crm.transition(
        booking.engagementId,
        { stage: "TOUR_SCHEDULED", bookingId: id },
        "calendar-verified"
      );
    } catch (error) {
      if (await competingOwnership(
        booking.engagementId
      )) {
        return markOwnershipConflict();
      }

      throw error;
    }

    return markSynced();
  }

  const match = await matchedEngagement(crm, event);
  const now = new Date().toISOString();

  // Lazy import avoids coupling module initialization
  // to the appointment snapshot dependency graph.
  const {
    COLLECTION:reviewCollection,
    reviewId
  }=require("./appointmentReviews");

  const reviewSupported=[
    "rental-staging",
    "rental-live"
  ].includes(crm.scope);

  // Preserve isolated in-memory workflows without
  // weakening persistent environment requirements.
  if(!reviewSupported &&
     !(crm.store instanceof MemoryStore)){

    throw fail(
      503,"Booking review environment unavailable"
    );

  }

  const reviewKey=reviewSupported
    ?reviewId(crm.scope,id)
    :null;

  const reviewRow=reviewSupported
    ?await crm.store.get(
      reviewCollection,reviewKey
    )
    :null;

  // A conflicting or malformed durable review
  // must never authorize automatic association.
  const reviewBlocksAssociation=Boolean(
    reviewRow &&
    (
      reviewRow.value.id!==reviewKey ||
      reviewRow.value.scope!==crm.scope ||
      reviewRow.value.bookingId!==id ||
      reviewRow.value.purpose!=="property-tour"
    )
  );

  const reviewGuard=!reviewSupported
    ?null
    :reviewRow
      ?{
        operation:"replace",
        collection:reviewCollection,
        id:reviewKey,
        expectedVersion:reviewRow.version,
        value:reviewRow.value
      }
      :{
        operation:"assertAbsent",
        collection:reviewCollection,
        id:reviewKey
      };

  const record = {
    id,
    provider: "calendly",
    providerInviteeId: event.inviteeId,
    propertyId: event.propertyId,
    engagementId:
      match && !reviewBlocksAssociation
        ?event.engagementId:null,
    startsAt: new Date(event.startsAt).toISOString(),
    endsAt: new Date(event.endsAt).toISOString(),
    status:
      match && !reviewBlocksAssociation
        ?"scheduled":"pending-review",
    crmSyncStatus:
      match && !reviewBlocksAssociation
        ?"pending":"requires-review",
    ...(reviewBlocksAssociation?{
      reviewReason:"landlord-purpose-review"
    }:{}),
    createdAt: now,
    updatedAt: now
  };

  if (!match || reviewBlocksAssociation) {
    const inserted=await crm.store.create(
      "bookings",id,record
    );

    return {
      status:inserted?"pending-review":"duplicate"
    };
  }

  // Coordinate the initial booking write with archive,
  // deletion and concurrent contact identity changes.
  try {
    await crm.store.commit([
      ...(reviewGuard?[reviewGuard]:[]),
      {
        operation:"replace",
        collection:"contacts",
        id:match.contactId,
        expectedVersion:match.contactVersion,
        value:match.contactValue
      },
      {
        operation:"replace",
        collection:"engagements",
        id:match.id,
        expectedVersion:match.engagementVersion,
        value:{
          ...match.engagementValue,
          dependencyRevision:
            crypto.randomBytes(16).toString("hex")
        }
      },
      {
        operation:"create",
        collection:"bookings",
        id,
        value:record
      }
    ]);
  }catch(error){
    if(!(error instanceof StoreConflict))throw error;

    if(await crm.store.get("bookings",id)){
      return {status:"duplicate"};
    }

    // Preserve the external appointment for review,
    // without attaching it to a stale prospect identity.
    const inserted=await crm.store.create(
      "bookings",id,{
        ...record,
        engagementId:null,
        status:"pending-review",
        crmSyncStatus:"requires-review",
        reviewReason:"prospect-changed-during-booking"
      }
    );

    return {
      status:inserted?"pending-review":"duplicate"
    };
  }

  try {
    await crm.transition(
      match.id,
      { stage: "TOUR_SCHEDULED", bookingId: id },
      "calendar-verified"
    );
  } catch (error) {
    if (await competingOwnership(match.id)) {
      return markOwnershipConflict();
    }

    // Preserve ordinary transient-failure recovery.
    throw error;
  }

  return markSynced();
}

module.exports = { processBooking, bookingId };
