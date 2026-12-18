"use strict";

const {
  classifyRentalIntent
}=require("./schedulingIntent");

const ROOM_IDS=Object.freeze({
  "2a":"virginia-2a",
  "2b":"virginia-2b"
});

function roomIds(text=""){
  const matches=String(text).matchAll(
    /\b(?:room\s*)?2([ab])\b/gi
  );

  return [...new Set(
    [...matches].map(
      match=>ROOM_IDS["2"+match[1].toLowerCase()]
    )
  )];
}

function listingIdentity(value){
  try{
    const url=new URL(value);

    if(url.protocol!=="https:" ||
       !["zillow.com","www.zillow.com"]
         .includes(url.hostname) ||
       url.username ||
       url.password ||
       url.port ||
       !url.pathname.startsWith("/homedetails/")){
      return null;
    }

    const zpid=url.pathname.match(
      /\/(\d+)_zpid(?:\/|$)/i
    );

    return zpid
      ?zpid[1]
      :url.pathname.replace(/\/+$/,"").toLowerCase();
  }catch{
    return null;
  }
}

function eligibleListing(row,inventory){
  if(row?.acceptingApplications!==true ||
     !row.listingUrl){
    return false;
  }

  const identity=listingIdentity(row.listingUrl);

  if(!identity)return false;

  // A duplicate listing cannot safely identify
  // two independently managed rental offerings.
  const owners=inventory.filter(
    item=>listingIdentity(item.listingUrl)===identity
  );

  return owners.length===1;
}

function renderGroundedListings({
  question="",
  answer="",
  inventory
}){
  if(!Array.isArray(inventory))return answer;

  const intent=classifyRentalIntent(question);

  // A tour-only request must not acquire an application
  // handoff merely because the model mentioned Zillow.
  if(intent.tour && !intent.application){
    return answer.replace(
      /\bhttps?:\/\/[^\s<>"')\]]+/gi,
      url=>/zillow/i.test(url)?"":url
    ).trim();
  }


  // Explicit property selection must take precedence over
  // property names or links contained in model output.
  if(intent.dearborn){

    const safeAnswer=answer.replace(
      /\bhttps?:\/\/[^\s<>"')\]]+/gi,
      url=>/zillow/i.test(url)?"":url
    ).trim();

    if(intent.detroit || roomIds(question).length){
      return safeAnswer;
    }

    if(!intent.application){
      return safeAnswer;
    }

    const candidates=inventory.filter(
      row=>row.propertyId==="ziegler" &&
        row.offeringId==="ziegler-home"
    );

    const offering=candidates.length===1
      ?candidates[0]
      :null;

    if(
      offering?.acceptingInquiries===true &&
      eligibleListing(offering,inventory)
    ){
      return safeAnswer+
        "\n\nDearborn Heights verified application listing:\n"+
        offering.listingUrl;
    }

    return safeAnswer+
      "\n\nA verified Dearborn Heights application link "+
      "is not currently available.";
  }

  const explicitRooms=roomIds(question);
  const answerRooms=roomIds(answer);

  const detroit=
    explicitRooms.length>0 ||
    answerRooms.length>0 ||
    /\b(detroit|virginia park)\b/i.test(
      question+" "+answer
    );

  if(!detroit)return answer;

  const mentionsListing=
    /\b(apply|application|applications|listing|zillow)\b/i
      .test(question+" "+answer);

  // Do not alter ordinary non-application answers.
  if(!mentionsListing)return answer;

  const bothRooms=
    /\b(both rooms|either room|all rooms|compare the rooms)\b/i
      .test(question);

  const selected=bothRooms
    ?Object.values(ROOM_IDS)
    :explicitRooms.length
      ?explicitRooms
      :answerRooms.length
        ?answerRooms
        :Object.values(ROOM_IDS);

  // Remove model-generated Zillow URLs.
  // Only the server may supply Detroit listing URLs.
  let safeAnswer=answer.replace(
    /\bhttps?:\/\/[^\s<>"')\]]+/gi,
    url=>/zillow/i.test(url)
      ?"[See verified listing information below]"
      :url
  );

  const sections=[];

  for(const id of selected){
    const row=inventory.find(
      item=>item.offeringId===id
    );

    if(!row)continue;

    const label=id==="virginia-2a"
      ?"Detroit Room 2A"
      :"Detroit Room 2B";

    if(eligibleListing(row,inventory)){
      sections.push(
        label+" - Verified listing and application:\n"+
        row.listingUrl
      );
    }else{
      sections.push(
        label+
        " - No separate verified application link is currently available."
      );
    }
  }

  if(sections.length===0)return safeAnswer;

  return safeAnswer.trim()+
    "\n\nRoom-specific application information:\n\n"+
    sections.join("\n\n");
}

module.exports={
  roomIds,
  listingIdentity,
  eligibleListing,
  renderGroundedListings
};
