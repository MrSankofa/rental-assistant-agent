"use strict";

const {
  getDetroitRentalPricing
}=require("./detroitRentalPricing");

const {
  renderDearbornResponse,
  dearbornResponseIntent
}=require("./dearbornFinancialResponse");

const {
  getApprovedPropertyKnowledge
}=require("./propertyKnowledgeTool");

const {
  classifyRentalIntent
}=require("./schedulingIntent");

function dollars(cents){

  return new Intl.NumberFormat("en-US",{
    style:"currency",
    currency:"USD",
    minimumFractionDigits:0,
    maximumFractionDigits:2
  }).format(cents/100);
}

function requestedRooms(question){

  return [...new Set(
    [...String(question).matchAll(
      /\b([12][abc])\b/gi
    )].map(match=>match[1].toUpperCase())
  )];
}

function financialIntent(question){

  return /\b(rent|rental price|price|prices|pricing|cost|costs|deposit|deposits|lease|leases|fees|fee|afford|payment|payments|how much|move.in total)\b/i
    .test(question);
}

function renderFinancialResponse({
  question="",
  answer="",
  inventory,
  verifiedProspect=null,
  followUpFormAvailable=false,
  verifiedPropertyIds=[]
}={}){

  const rooms=requestedRooms(question);

  const intent=classifyRentalIntent(question);

  const explicitDetroit=intent.detroit || rooms.length>0;

  const dearborn=
    intent.dearborn ||
    (
      !explicitDetroit &&
      (
        verifiedProspect?.propertyId==="ziegler" ||
        (
          !verifiedProspect?.propertyId &&
          verifiedPropertyIds.length===1 &&
          verifiedPropertyIds[0]==="ziegler"
        )
      )
    );

  if(dearborn && dearbornResponseIntent(question)){

    if(intent.dearborn && explicitDetroit){

      return "Detroit and Dearborn Heights have "+
        "separate rental policies. Please confirm "+
        "which property you would like priced first.";
    }

    return renderDearbornResponse({
      question,
      inventory,
      followUpFormAvailable
    });
  }

  if(!financialIntent(question)){
    return answer;
  }

  const detroit=
    intent.detroit ||
    rooms.length>0 ||
    verifiedProspect?.propertyId==="virginia" ||
    (
      verifiedPropertyIds.length===1 &&
      verifiedPropertyIds[0]==="virginia"
    );

  if(!detroit)return answer;

  const catalog=getDetroitRentalPricing("virginia");

  const selected=rooms.length
    ?rooms
    :catalog.rooms.map(row=>row.room);

  // Financial inquiries use a server-composed answer.
  // Unrestricted model prose is not appended.

  const sections=[
    "Detroit rental pricing and lease options:"
  ];

  for(const room of selected){

    const pricing=getDetroitRentalPricing(
      "virginia",{room}
    );

    const lines=["Detroit Room "+room];

    if(!pricing.found){

      lines.push(pricing.message);

      sections.push(lines.join("\n"));

      continue;
    }

    const offering=Array.isArray(inventory)
      ?inventory.find(row=>
        row.propertyId==="virginia" &&
        row.offeringId==="virginia-"+room.toLowerCase()
      )
      :null;

    const advertised=offering?.monthlyRent;

    if(
      typeof advertised==="number" &&
      !pricing.options.some(
        option=>
          option.monthlyRentCents===advertised*100
      )
    ){

      lines.push(
        "Advertised pricing requires staff confirmation "+
        "before a final quote can be provided."
      );
    }

    for(const term of [
      "12-month",
      "6-month",
      "month-to-month"
    ]){

      const option=pricing.options.find(
        item=>item.leaseTerm===term
      );

      const label=term==="month-to-month"
        ?"Month-to-month":term;

      if(!option){

        lines.push(label+": Not offered");

        continue;
      }

      lines.push(
        label+": "+
        dollars(option.monthlyRentCents)+" rent, "+
        dollars(option.depositCents)+" deposit, "+
        dollars(option.standardSigningCostCents)+
          " due at signing, "+
        dollars(option.standardInitialExpenditureCents)+
          " including application fee."
      );
    }

    if(
      offering?.moveInStatus==="future" &&
      typeof offering.availableFrom==="string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(
        offering.availableFrom
      )
    ){

      lines.push(
        "Room "+room+" earliest reported move-in: "+
        offering.availableFrom+
        ", subject to confirmation."
      );

    }else{

      lines.push(
        "Room "+room+" availability is not confirmed."
      );
    }

    sections.push(lines.join("\n"));
  }

  if(!rooms.length && catalog.unconfirmedRooms.length){

    sections.push(
      "Pricing is not confirmed for rooms "+
      catalog.unconfirmedRooms.join(", ")+"."
    );
  }

  sections.push(
    "The "+dollars(catalog.applicationFeeCents)+
    " application fee is paid separately to Zillow. "+
    "All utilities and high-speed Wi-Fi are included."
  );

  sections.push(
    "These are standard full-month estimates, "+
    "not a binding quote. Partial-month rent is "+
    "prorated; staff confirms the exact amount due. "+
    catalog.paymentTiming+
    " No deposit is required before a tour."
  );

  // Retrieve relevant additional approved facts rather
  // than reproduce unrestricted model-generated claims.

  const topics=[
    ["furnishings",/\b(furnished|furniture|bed|desk)\b/i],
    ["bedroom-security",/\b(lock|security)\b/i],
    ["shared-spaces",/\b(shared|bathroom|kitchen|living room)\b/i],
    ["occupancy",/\b(occupancy|housemates|residents|who else|how many people)\b/i],
    ["parking",/\b(parking|park)\b/i],
    ["laundry",/\b(laundry|washer|dryer)\b/i],
    ["visitors",/\b(visitors|guests)\b/i],
    ["quiet-hours",/\b(quiet|noise)\b/i],
    ["smoking",/\b(smoking|smoke)\b/i],
    ["pets",/\b(pets|animals)\b/i],
    ["maintenance",/\b(cleaning|maintenance)\b/i],
    ["application",/\b(apply|application|documents|screening)\b/i],
    ["neighborhood",/\b(location|address|cross streets|neighborhood|hospital)\b/i],
    ["transportation",/\b(transportation|transit|highway|freeway)\b/i],
    ["shopping",/\b(shopping|grocery|groceries|stores)\b/i]
  ];

  for(const [topic,pattern] of topics){

    if(!pattern.test(question))continue;

    const result=getApprovedPropertyKnowledge(
      "virginia",topic
    );

    if(
      result?.found===true &&
      Array.isArray(result.facts)
    ){

      const values=[...new Set(
        result.facts
          .map(fact=>fact.value)
          .filter(value=>typeof value==="string")
      )];

      if(values.length){

        sections.push(values.join(" "));
      }
    }
  }

  if(intent.tour){

    const eligible=Array.isArray(inventory) &&
      inventory.some(row=>
        row.propertyId==="virginia" &&
        selected.some(room=>
          row.offeringId===
            "virginia-"+room.toLowerCase()
        ) &&
        row.acceptingInquiries===true &&
        row.acceptingTourRequests===true
      );

    if(eligible && followUpFormAvailable){

      sections.push(
        'To request a tour, use "Schedule a tour" '+
        "and select Detroit. A submitted inquiry "+
        "does not itself confirm a booking."
      );

    }else{

      sections.push(
        "Tour availability is not confirmed here. "+
        "Staff can confirm available viewing options."
      );
    }
  }

  return sections.join("\n\n");
}

module.exports={
  renderFinancialResponse,
  financialIntent,
  requestedRooms
};
