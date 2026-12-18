"use strict";

const {
  getOffering,
  publicOffering
}=require("./rentalInventory");

const {
  getPropertyEvent
}=require("./calendlyEventRegistry");

const {
  resolveDearbornPricing
}=require("../agent/dearbornPricingAuthority");

const {
  parseCalendarDate
}=require("./rentalProration");

function validateDearbornAppointmentDate({
  startsAt,
  earliestShowing
}={}){

  try{

    parseCalendarDate(earliestShowing);

    if(
      typeof startsAt!=="string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/
        .test(startsAt)
    ){
      return false;
    }

    parseCalendarDate(
      startsAt.slice(0,10)
    );

    const date=new Date(startsAt);

    if(!Number.isFinite(date.getTime())){
      return false;
    }

    const parts=new Intl.DateTimeFormat(
      "en-US",{
        timeZone:"America/Detroit",
        year:"numeric",
        month:"2-digit",
        day:"2-digit"
      }
    ).formatToParts(date);

    const value=type=>
      parts.find(part=>part.type===type).value;

    const localDate=[
      value("year"),
      value("month"),
      value("day")
    ].join("-");

    return localDate>=earliestShowing;

  }catch{

    return false;

  }

}

async function dearbornTourHandoff({
  crm,
  validated
}={}){

  if(
    !crm?.store ||
    !["rental-staging","rental-live"].includes(
      crm.scope
    ) ||
    validated?.targetId!=="ziegler" ||
    validated?.interest!=="Tour inquiry" ||
    validated?.consent?.recording!==true
  ){
    return null;
  }

  try{

    const offering=await getOffering(
      crm,"ziegler-home"
    );

    if(
      offering.financialConfigurationPublished!==true ||
      offering.acceptingInquiries!==true ||
      offering.acceptingTourRequests!==true
    ){
      return null;
    }

    const pricing=resolveDearbornPricing(
      publicOffering(offering)
    );

    if(!pricing)return null;

    const event=getPropertyEvent("ziegler");

    if(
      !event ||
      event.propertyId!=="ziegler" ||
      event.purpose!=="tour"
    ){
      return null;
    }

    return {

      propertyId:"ziegler",

      showingAvailable:true,

      showingUrl:event.schedulingUrl,

      earliestShowing:pricing.earliestShowing,

      bookingRecorded:false,

      providerAvailabilityRequiresVerification:true

    };

  }catch{

    return null;

  }

}

module.exports={
  dearbornTourHandoff,
  validateDearbornAppointmentDate
};
