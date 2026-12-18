"use strict";

// Calendar dates are independent of local time zones.

function parseCalendarDate(value){
  if(
    typeof value!=="string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ){
    throw new Error("Valid calendar date required");
  }

  const date=new Date(value+"T00:00:00Z");

  if(
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0,10)!==value
  ){
    throw new Error("Invalid calendar date");
  }

  return date;
}

function calendarMonthDetails(value){
  const date=parseCalendarDate(value);

  const lastDay=new Date(date.getTime());

  lastDay.setUTCMonth(
    lastDay.getUTCMonth()+1,
    0
  );

  const daysInMonth=lastDay.getUTCDate();

  return Object.freeze({
    daysInMonth,
    occupancyDays:
      daysInMonth-date.getUTCDate()+1
  });
}

function prorateMonthlyCents(monthlyCents,date){
  if(
    !Number.isSafeInteger(monthlyCents) ||
    monthlyCents<0
  ){
    throw new Error(
      "Monthly amount must be nonnegative integer cents"
    );
  }

  const {
    daysInMonth,
    occupancyDays
  }=calendarMonthDetails(date);

  // BigInt preserves exact intermediate arithmetic.
  // Round once to the nearest cent, with half-up ties.

  const numerator=
    BigInt(monthlyCents)*BigInt(occupancyDays);

  const denominator=BigInt(daysInMonth);

  const rounded=
    (numerator*2n+denominator)/
    (denominator*2n);

  return Number(rounded);
}

module.exports={
  parseCalendarDate,
  calendarMonthDetails,
  prorateMonthlyCents
};
