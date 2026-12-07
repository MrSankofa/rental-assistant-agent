"use strict";

const {
  bookingId:canonicalCalendlyBookingId
}=require("./calendlyBookings");

function validBookingIdentity(booking){
  if(booking.provider==="manual"){
    return /^mb_[a-f0-9]{32}$/.test(
      booking.id || ""
    );
  }

  if(booking.provider==="calendly"){
    return (
      typeof booking.providerInviteeId==="string" &&
      /^https:\/\/api\.calendly\.com\/scheduled_events\/[a-zA-Z0-9-]+\/invitees\/[a-zA-Z0-9-]+$/
        .test(booking.providerInviteeId) &&
      canonicalCalendlyBookingId(
        booking.providerInviteeId
      )===booking.id
    );
  }

  return false;
}

const PROPERTY_IDS=new Set([
  "virginia",
  "ziegler"
]);

function validTimestamp(value){
  if(typeof value!=="string" ||
     !/^\d{4}-\d{2}-\d{2}T/.test(value)){
    return null;
  }

  const time=Date.parse(value);

  return Number.isFinite(time)
    ?time
    :null;
}

function safeAppointment({
  engagement,
  booking,
  now=Date.now()
}){
  const unavailable={
    status:"confirmation-required"
  };

  if(!engagement ||
     !PROPERTY_IDS.has(engagement.targetId) ||
     engagement.archivedAt ||
     engagement.supersededBy ||
     engagement.domain!=="rental"){
    return unavailable;
  }

  if(engagement.stage!=="TOUR_SCHEDULED"){
    return {
      status:"not-currently-scheduled"
    };
  }

  if(!booking ||
     !validBookingIdentity(booking) ||
     booking.id!==engagement.activeTourBookingId ||
     booking.engagementId!==engagement.id ||
     (booking.contactId &&
       booking.contactId!==engagement.contactId) ||
     booking.propertyId!==engagement.targetId ||
     booking.status!=="scheduled" ||
     booking.crmSyncStatus!=="completed"){
    return unavailable;
  }

  if(booking.scope &&
     engagement.scope &&
     booking.scope!==engagement.scope){
    return unavailable;
  }

  const starts=validTimestamp(booking.startsAt);
  const ends=validTimestamp(booking.endsAt);

  if(starts===null ||
     ends===null ||
     ends<=starts ||
     !Number.isFinite(now)){
    return unavailable;
  }

  if(ends<=now){
    return {
      status:"outcome-unconfirmed"
    };
  }

  return {
    status:starts>now
      ?"upcoming"
      :"in-progress",
    startsAt:new Date(starts).toISOString(),
    endsAt:new Date(ends).toISOString(),
    timeZone:"America/Detroit",
    source:booking.provider==="manual"
      ?"staff-recorded-booking"
      :"crm-confirmed-booking"
  };
}

async function loadProspectOperationalContext(
  store,engagement,{
    now=Date.now()
  }={}
){
  if(!engagement ||
     !/^e_[0-9a-f]{40}$/.test(
       engagement.id || ""
     ) ||
     !/^c_[0-9a-f]{40}$/.test(
       engagement.contactId || ""
     ) ||
     !PROPERTY_IDS.has(engagement.targetId) ||
     engagement.domain!=="rental" ||
     engagement.archivedAt ||
     engagement.supersededBy){
    throw Object.assign(
      Error("Rental context unavailable"),
      {status:403}
    );
  }

  if(engagement.stage!=="TOUR_SCHEDULED"){
    return {
      appointment:{
        status:"not-currently-scheduled"
      },
      bookingRow:null
    };
  }

  const id=engagement.activeTourBookingId;

  if(typeof id!=="string" ||
     !/^[a-zA-Z0-9_-]{8,120}$/.test(id)){
    return {
      appointment:{
        status:"confirmation-required"
      },
      bookingRow:null
    };
  }

  const bookingRow=await store.get(
    "bookings",id
  );

  return {
    appointment:safeAppointment({
      engagement,
      booking:bookingRow?.value,
      now
    }),
    bookingRow,
    absentBookingId:bookingRow?null:id
  };
}

module.exports={
  safeAppointment,
  loadProspectOperationalContext
};
