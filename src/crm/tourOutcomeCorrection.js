"use strict";

const fail=(status,message)=>
  Object.assign(Error(message),{status});

const STAGES=Object.freeze({
  completed:"TOUR_COMPLETED",
  "no-show":"NO_SHOW",
  cancelled:"TOUR_CANCELLED"
});

function validateOutcomeRequest(input){

  if(
    typeof input.expectedBookingVersion!=="string" ||
    !input.expectedBookingVersion ||
    typeof input.reason!=="string" ||
    input.reason.trim().length<3 ||
    input.reason.length>300
  ){

    throw fail(
      400,
      "Confirmed booking version and outcome reason required"
    );
  }
}

function correctTourOutcome({
  engagement,
  booking,
  records,
  input,
  now
}){

  validateOutcomeRequest(input);

  if(!Object.hasOwn(STAGES,input.outcome)){

    throw fail(
      400,
      "Valid corrected tour outcome required"
    );
  }

  if(
    !Object.hasOwn(STAGES,booking.status) ||
    booking.status===input.outcome ||
    booking.status==="cancelled" &&
      booking.provider==="calendly" ||
    input.outcome==="cancelled" &&
      booking.provider==="calendly" ||
    engagement.stage!==STAGES[booking.status] ||
    engagement.activeTourBookingId ||
    engagement.application ||
    engagement.handoff ||
    engagement.parallelMoveIn ||
    engagement.supersededBy
  ){

    throw fail(
      409,
      "Current tour outcome requires separate review"
    );
  }

  const related=records.filter(record=>
    record.engagementId===engagement.id
  );

  // Restrict correction to the current unambiguous
  // appointment. Multiple historical appointments
  // require a more specific lifecycle attribution.

  const attribution=engagement.currentTourOutcome;

  const attributed=Boolean(
    attribution &&
    attribution.bookingId===booking.id &&
    attribution.status===booking.status &&
    Number.isFinite(
      Date.parse(attribution.recordedAt)
    ) &&
    /^staff:accounts\.google\.com:[0-9]{6,30}$/
      .test(attribution.recordedBy || "")
  );

  const legacyUnambiguous=Boolean(
    !attribution &&
    related.length===1 &&
    related[0].id===booking.id
  );

  if(
    (!attributed && !legacyUnambiguous) ||
    related.filter(
      record=>record.id===booking.id
    ).length!==1 ||
    related.some(record=>
      !Object.hasOwn(STAGES,record.status)
    ) ||
    related.some(record=>
      record.id!==booking.id &&
      (
        !Number.isFinite(
          Date.parse(record.startsAt)
        ) ||
        !Number.isFinite(
          Date.parse(booking.startsAt)
        ) ||
        Date.parse(record.startsAt)>=
          Date.parse(booking.startsAt)
      )
    )
  ){

    throw fail(
      409,
      "Select the current unambiguous tour outcome"
    );
  }

  const ends=Date.parse(booking.endsAt);

  if(
    input.outcome==="no-show" &&
    (
      !Number.isFinite(ends) ||
      ends>now.getTime()
    )
  ){

    throw fail(
      409,
      "Appointment has not ended"
    );
  }

  return {
    status:input.outcome,
    stage:STAGES[input.outcome]
  };
}

module.exports={
  validateOutcomeRequest,
  correctTourOutcome
};
