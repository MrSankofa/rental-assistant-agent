"use strict";

function classifyRentalIntent(question=""){
  const text=String(question).trim();

  const tour=
    /\b(tour|tours|showing|showings|viewing|viewings|visit|visiting|calendly)\b/i
      .test(text) ||
    /\b(?:see|view|look at|walk through)\s+(?:the|this|that|a|room|it|both)\b/i
      .test(text);

  const application=
    /\b(apply|applying|application|applications|zillow|listing|listings)\b/i
      .test(text);

  const additionalQuestion=
    /\b(rent|price|pricing|cost|deposit|payment|utilities|pets|parking|lease|move.in|bedrooms|bathrooms|requirements|available|availability|call|contact|human|phone|email|address|location)\b/i
      .test(text);

  const detroit=
    /\b(detroit|virginia park|(?:room\s*)?2[ab])\b/i
      .test(text);

  const dearborn=
    /\b(dearborn(?: heights)?|ziegler)\b/i
      .test(text);

  return {
    tour,
    application,
    additionalQuestion,
    detroit,
    dearborn,
    tourOnly:tour && !application && !additionalQuestion
  };
}

function groundTourAnswer({
  question,
  answer,
  inventory,
  followUpFormAvailable=false
}){
  if(!Array.isArray(inventory))return answer;

  const intent=classifyRentalIntent(question);

  // Preserve mixed-intent answers. The operational
  // policy supplies separate application and tour steps.
  if(!intent.tourOnly ||
     !intent.detroit ||
     intent.dearborn){
    return answer;
  }

  const specificRoom=String(question).match(
    /\b(?:room\s*)?2([ab])\b/i
  );

  const bothRooms=
    /\b(?:both|all|either)\s+(?:detroit\s+)?rooms\b/i
      .test(question) ||
    /\b2a\b.*\b2b\b|\b2b\b.*\b2a\b/i.test(question);

  const requestedId=specificRoom && !bothRooms
    ?"virginia-2"+specificRoom[1].toLowerCase()
    :null;

  const eligible=inventory.some(row=>
    row.propertyId==="virginia" &&
    (!requestedId || row.offeringId===requestedId) &&
    row.acceptingInquiries===true &&
    row.acceptingTourRequests===true
  );

  const propertyLabel=requestedId
    ?"Detroit Room "+requestedId.slice(-2).toUpperCase()
    :"the Detroit rental";

  if(!eligible){
    return "Tour requests are not currently open for "+
      propertyLabel+".";
  }

  if(!followUpFormAvailable){
    return "Tour requests are accepted for "+
      propertyLabel+
      ", but online inquiry submission is currently unavailable.";
  }

  return "To request a tour for "+propertyLabel+
    ', select "Schedule a tour" below and choose Detroit. '+
    "Complete the contact and consent form. "+
    "If online scheduling is enabled, you can then "+
    "select an available appointment through Calendly. "+
    "Submitting the inquiry does not book a tour.";
}

module.exports={
  classifyRentalIntent,
  groundTourAnswer
};
