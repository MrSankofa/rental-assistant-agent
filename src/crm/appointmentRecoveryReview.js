"use strict";

const {
  COLLECTION,
  reviewId
}=require("./appointmentReviews");

// Recovery must not silently override an explicit
// landlord classification. Cancellation processing
// is separate and must remain available.
async function loadRecoveryReview(
  crm,booking
){

  if(!["rental-staging","rental-live"]
       .includes(crm?.scope) ||
     !/^b_[a-f0-9]{40}$/.test(
       booking?.id || ""
     )){

    throw Error(
      "Recovery review context unavailable"
    );

  }

  const id=reviewId(
    crm.scope,booking.id
  );

  const row=await crm.store.get(
    COLLECTION,id
  );

  if(!row){

    return {
      blocked:false,
      guard:{
        operation:"assertAbsent",
        collection:COLLECTION,
        id
      }
    };

  }

  const value=row.value;

  const valid=
    value.id===id &&
    value.scope===crm.scope &&
    value.bookingId===booking.id &&
    value.propertyId===booking.propertyId &&
    value.purpose==="property-tour" &&
    /^[a-f0-9]{64}$/.test(
      value.fingerprint || ""
    ) &&
    Number.isFinite(
      Date.parse(value.reviewedAt)
    );

  if(!valid){

    return {
      blocked:true,
      guard:null
    };

  }

  return {
    blocked:false,
    guard:{
      operation:"replace",
      collection:COLLECTION,
      id,
      expectedVersion:row.version,
      value
    }
  };

}

module.exports={
  loadRecoveryReview
};
