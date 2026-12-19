"use strict";

const {
  getDearbornRentalPricing,
  calculateDearbornMoveIn
}=require("./dearbornRentalPricing");

const {
  getApprovedPropertyKnowledge
}=require("./propertyKnowledgeTool");

const {
  classifyRentalIntent
}=require("./schedulingIntent");

const {
  resolveDearbornPricing,
  describePetPolicy
}=require("./dearbornPricingAuthority");

const {
  eligibleListing
}=require("./roomListingGrounding");

const {
  parseCalendarDate
}=require("../crm/rentalProration");

const {
  extractCommencementDates,
  extractPetCount
}=require("./rentalConversationInputs");

function dollars(cents){
  return new Intl.NumberFormat("en-US",{
    style:"currency",
    currency:"USD",
    minimumFractionDigits:0,
    maximumFractionDigits:2
  }).format(cents/100);
}

function requestedPetCount(question){
  return extractPetCount(question);
}

function dearbornResponseIntent(question){
  return /\b(rent|price|prices|pricing|cost|costs|deposit|deposits|lease|fees|fee|payment|payments|how much|pets?|animals?|cleaning|prorat\w*|move.in|available|availability|tour|tours|showing|showings|viewing|apply|application|applications|zillow)\b/i
    .test(question);
}

function renderDearbornResponse({
  question="",
  inventory,
  followUpFormAvailable=false
}={}){
  question=String(question);

  const baselinePricing=getDearbornRentalPricing("ziegler");

  const candidates=Array.isArray(inventory)
    ?inventory.filter(row=>
      row.propertyId==="ziegler" &&
      row.offeringId==="ziegler-home"
    )
    :[];

  const offering=candidates.length===1
    ?candidates[0]
    :null;

  const resolvedPricing=
    resolveDearbornPricing(offering);

  const pricing=
    resolvedPricing || baselinePricing;

  const intent=classifyRentalIntent(question);

  const sections=["Dearborn Heights Rental"];

  const wantsCleaning=/\bcleaning\b/i.test(question);

  const wantsHolding=/\bholding\s+deposit\b/i
    .test(question);

  const wantsMoney=/\b(rent|price|prices|pricing|cost|costs|deposit|deposits|lease|fees|fee|payment|payments|how much|prorat\w*)\b/i
    .test(question);

  const wantsPets=/\b(pets?|animals?|dogs?|cats?)\b/i
    .test(question);

  const wantsAssistanceAnimal=
    /\b(service|assistance|emotional support|support)\s+(animal|dog|cat|pet)s?\b/i
      .test(question);

  const wantsMoveIn=/\b(move.in|available|availability)\b/i
    .test(question);

  const dateInput=extractCommencementDates(
    question
  );

  const dateMatches=dateInput.dates;

  const priceVerified=Boolean(resolvedPricing);

  if(wantsCleaning){
    sections.push(
      "A conditional move-out cleaning provision "+
      "has been proposed and is pending legal review "+
      "and approved lease publication. "+
      "It is not an established mandatory fee. "+
      "The proposed policy covers documented additional "+
      "cleaning expenses, excludes ordinary wear and "+
      "routine turnover, and does not authorize ordinary "+
      "cleaning deductions from the security deposit."
    );
  }

  if(wantsHolding){
    sections.push(
      "No holding deposit is required for Dearborn Heights. "+
      "The applicable rent and security deposit are due "+
      "at lease signing after approval."
    );
  }

  if(wantsAssistanceAnimal){
    sections.push(
      "Assistance animals are handled separately "+
      "from the standard pet policy. "+
      "Staff can explain the applicable process."
    );
  }

  const financialQuestion=question
    .replace(/\b(?:move[- ]out\s+)?cleaning\s+(?:fee|fees|charge|charges|cost|costs)\b/gi,"")
    .replace(/\bholding\s+deposit\b/gi,"");

  const independentMoneyQuestion=
    /\b(rent|price|prices|pricing|cost|costs|deposit|deposits|lease|fees|fee|payment|payments|prorat\w*)\b/i
      .test(financialQuestion);

  const quoteRequested=
    wantsMoney &&
    (
      (!wantsCleaning && !wantsHolding) ||
      independentMoneyQuestion
    );

  if(quoteRequested){

    if(!priceVerified){

      sections.push(
        "Current pricing requires staff confirmation "+
        "before a rental estimate can be provided."
      );

    }else{

      sections.push(
        pricing.leaseTermMonths+"-month lease: "+
        dollars(pricing.monthlyRentCents)+
        " base monthly rent and "+
        dollars(pricing.depositCents)+
        " security deposit."
      );

      const pets=requestedPetCount(question);

      if(wantsAssistanceAnimal){

        sections.push(
          "A personalized total involving an assistance "+
          "animal requires staff confirmation."
        );

      }else if(dateInput.invalid){

        sections.push(
          "Please provide a valid lease commencement date."
        );

      }else if(dateInput.requiresClarification){

        sections.push(
          "Please identify the intended lease "+
          "commencement date in YYYY-MM-DD format."
        );

      }else if(dateMatches.length>1){

        sections.push(
          "Please identify the intended lease "+
          "commencement date in YYYY-MM-DD format."
        );

      }else if(dateMatches.length===1){

        const date=dateMatches[0];

        let dateValid=true;

        try{
          parseCalendarDate(date);
        }catch{
          dateValid=false;
        }

        const managedDate=offering.availableFrom;

        let managedDateValid=true;

        if(managedDate!==null &&
           managedDate!==undefined){
          try{
            parseCalendarDate(managedDate);
          }catch{
            managedDateValid=false;
          }
        }

        const minimumDate=
          managedDateValid &&
          typeof managedDate==="string" &&
          managedDate>pricing.earliestMoveIn
            ?managedDate
            :pricing.earliestMoveIn;

        const available=
          managedDateValid &&
          offering.acceptingInquiries===true &&
          (
            offering.moveInStatus==="available" ||
            (
              offering.moveInStatus==="future" &&
              typeof managedDate==="string"
            )
          );

        if(!dateValid){

          sections.push(
            "Please provide a valid lease commencement date."
          );

        }else if(date<minimumDate){

          sections.push(
            "The requested commencement precedes the "+
            "reported earliest move-in date of "+
            minimumDate+"."
          );

        }else if(!available){

          sections.push(
            "Current move-in availability requires "+
            "staff confirmation before a dated estimate."
          );

        }else if(pets===null){

          sections.push(
            "How many approved pets would be included "+
            "in the rental, if any?"
          );

        }else if(
          !Number.isInteger(pets) ||
          pets<0 ||
          pets>pricing.maximumPets
        ){

          sections.push(
            "The standard pet policy allows up to "+
            (pricing.maximumPets===2
              ?"two":String(pricing.maximumPets))+
            " approved pets. Staff must confirm "+
            "any applicable exception."
          );

        }else{

          const estimate=calculateDearbornMoveIn({
            commencementDate:date,
            approvedPetCount:pets,
            pricing
          });

          sections.push([
            "Illustrative estimate for "+date+":",
            "Prorated base rent: "+
              dollars(estimate.firstMonthBaseRentCents),
            "Prorated pet rent: "+
              dollars(estimate.firstMonthPetRentCents),
            "Security deposit: "+
              dollars(estimate.securityDepositCents),
            "Due at signing: "+
              dollars(estimate.signingCostCents),
            "Including one separate application fee: "+
              dollars(estimate.initialExpenditureCents),
            "Regular monthly payment: "+
              dollars(estimate.regularMonthlyPaymentCents)
          ].join("\n"));

        }

      }else{

        sections.push(
          "Standard full-month signing estimate "+
          "without pets: "+
          dollars(
            pricing.monthlyRentCents+
            pricing.depositCents
          )+"."
        );

        if(/\b(prorat\w*|move.in)\b/i.test(question)){
          sections.push(
            "For an exact partial-month estimate, "+
            "provide your intended lease commencement "+
            "date (YYYY-MM-DD) and number of pets."
          );
        }
      }

      sections.push(
        "The "+dollars(pricing.applicationFeeCents)+
        " application fee is paid separately to Zillow. "+
        "Applicable rent and the security deposit are "+
        "due at lease signing after approval. "+
        "Estimates do not establish approval, "+
        "reservation or a binding lease."
      );
    }
  }

  if(wantsPets && !wantsAssistanceAnimal){

    if(priceVerified){

      sections.push(
        describePetPolicy(pricing)
      );

      sections.push(
        "The security deposit remains "+
        dollars(pricing.depositCents)+"."
      );

    }else{

      sections.push(
        "Current pet pricing requires staff confirmation."
      );

    }
  }

  const topics=[
    ["utilities",/\b(utilities|electricity|gas|water|trash)\b/i],
    ["parking",/\b(parking|park|driveway)\b/i],
    ["garage",/\bgarage\b/i],
    ["appliances",/\b(appliances|refrigerator|washer|dryer|laundry|stove|oven|dishwasher|microwave)\b/i],
    ["heating",/\b(heat|heating|furnace)\b/i],
    ["cooling",/\b(cooling|air conditioning|thermostat)\b/i],
    ["outdoor",/\b(yard|fence|fenced|porch|patio|deck)\b/i],
    ["foundation",/\b(basement|crawl space)\b/i],
    ["lawn-care",/\b(lawn|mowing|snow|leaves)\b/i],
    ["smoking",/\b(smoking|smoke)\b/i]
  ];

  for(const [topic,pattern] of topics){
    if(!pattern.test(question))continue;

    const result=getApprovedPropertyKnowledge(
      "ziegler",topic
    );

    sections.push(
      ...result.facts.map(fact=>fact.value)
    );
  }

  if(/\b(bedrooms?|bathrooms?)\b/i.test(question)){
    sections.push(
      "The rental is an entire residence with "+
      "three bedrooms and one bathroom."
    );
  }

  if(/\b(occupancy|occupants|residents|how many people)\b/i
      .test(question)){
    sections.push(
      "The currently configured occupancy limit "+
      "is "+pricing.maximumOccupancy+
      " residents, subject to applicable "+
      "requirements and staff review."
    );
  }

  if(wantsMoveIn){
    if(offering?.moveInStatus==="future" &&
       offering.availableFrom){

      sections.push(
        "Earliest reported move-in: "+
        (
          offering.availableFrom>pricing.earliestMoveIn
            ?offering.availableFrom
            :pricing.earliestMoveIn
        )+". Current availability requires confirmation."
      );

    }else if(offering?.moveInStatus==="available"){

      sections.push(
        "The approved earliest move-in date is "+
        pricing.earliestMoveIn+
        ", subject to current availability."
      );

    }else{

      sections.push(
        "Current move-in availability is not confirmed."
      );
    }
  }

  if(intent.tour){

    if(
      offering?.acceptingInquiries===true &&
      offering?.acceptingTourRequests===true
    ){

      sections.push(
        "Showing eligibility begins "+
        pricing.earliestShowing+
        ", subject to actual appointment availability."
      );

      if(followUpFormAvailable){

        sections.push(
          'Use "Schedule a tour" and select '+
          "Dearborn Heights. Submitting the request "+
          "does not book an appointment."
        );

      }else{

        sections.push(
          "Online inquiry submission is unavailable. "+
          "Actual appointment availability is not "+
          "confirmed here."
        );
      }

    }else{

      sections.push(
        "Tour requests are not currently open."
      );
    }
  }

  if(intent.application){

    sections.push(
      "Rental applications and screening "+
      "are handled through Zillow."
    );

    if(
      offering?.acceptingInquiries===true &&
      eligibleListing(offering,inventory)
    ){

      sections.push(
        "Verified application listing:\n"+
        offering.listingUrl
      );

    }else{

      sections.push(
        "A verified application link is not "+
        "currently available."
      );
    }
  }

  if(/\b(call|contact|human|staff|phone|speak)\b/i
      .test(question)){

    sections.push(
      followUpFormAvailable
        ?'Use "Speak with a human" to submit a request for staff review.'
        :"Online staff follow-up submission is unavailable."
    );
  }

  if(sections.length===1){
    sections.push(
      "Staff confirmation is required for this question."
    );
  }

  return [...new Set(sections)].join("\n\n");
}

module.exports={
  renderDearbornResponse,
  dearbornResponseIntent,
  requestedPetCount
};
