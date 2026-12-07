"use strict";

const crypto=require("crypto");

const {
  ownershipBinding,
  matchesOwnership
}=require("./prospectMemoryOwnership");

const RETENTION_DAYS=90;

const COLLECTION="prospect-memory";

const LANGUAGES=Object.freeze({
  english:"en",
  spanish:"es",
  arabic:"ar",
  french:"fr",
  italian:"it",
  portuguese:"pt",
  chinese:"zh",
  hindi:"hi",
  bengali:"bn",
  urdu:"ur"
});

const LANGUAGE_CODES=new Set(
  Object.values(LANGUAGES)
);

const fail=(status,message)=>
  Object.assign(Error(message),{status});

function memoryId(engagementId){
  if(!/^e_[0-9a-f]{40}$/.test(
    engagementId || ""
  )){
    throw fail(400,"Invalid engagement");
  }

  return "pm_"+crypto
    .createHash("sha256")
    .update(engagementId)
    .digest("hex");
}

function validDate(value){
  if(typeof value!=="string" ||
     !/^\d{4}-\d{2}-\d{2}$/.test(value)){
    return false;
  }

  const time=Date.parse(
    value+"T00:00:00.000Z"
  );

  return Number.isFinite(time) &&
    new Date(time).toISOString().slice(0,10)
      ===value;
}


const MONTH_NAMES=Object.freeze([
  "january","february","march","april",
  "may","june","july","august",
  "september","october","november","december"
]);

function normalizeExplicitDate(input){

  if(typeof input!=="string"){
    return null;
  }

  const text=input.trim();

  if(validDate(text)){
    return text;
  }

  const monthFirst=text.match(
    /^([a-z]+)\s+(\d{1,2}),?\s+(\d{4})$/i
  );

  const dayFirst=text.match(
    /^(\d{1,2})\s+([a-z]+)\s+(\d{4})$/i
  );

  if(!monthFirst && !dayFirst){
    return null;
  }

  const monthName=(
    monthFirst?monthFirst[1]:dayFirst[2]
  ).toLowerCase();

  const day=Number(
    monthFirst?monthFirst[2]:dayFirst[1]
  );

  const year=(
    monthFirst?monthFirst[3]:dayFirst[3]
  );

  const month=MONTH_NAMES.findIndex(name=>
    monthName===name ||
    monthName===name.slice(0,3) ||
    (name==="september" && monthName==="sept")
  )+1;

  if(month===0){
    return null;
  }

  const result=[
    year,
    String(month).padStart(2,"0"),
    String(day).padStart(2,"0")
  ].join("-");

  return validDate(result)?result:null;
}

function projectFacts(input){
  const result={};

  if(!input ||
     typeof input!=="object" ||
     Array.isArray(input)){
    return result;
  }

  if(validDate(input.preferredMoveInDate)){
    result.preferredMoveInDate=
      input.preferredMoveInDate;
  }

  if(["2A","2B"].includes(input.roomInterest)){
    result.roomInterest=input.roomInterest;
  }

  if(LANGUAGE_CODES.has(input.preferredLanguage)){
    result.preferredLanguage=
      input.preferredLanguage;
  }

  return result;
}

// Only recognize narrow, explicit first-person
// preference statements. Never infer approval,
// financial status, eligibility or protected traits.
function extractProspectPreferences(
  message,{propertyId}={}
){
  if(typeof message!=="string" ||
     message.length>2000 ||
     !message.trim()){
    return {};
  }

  const text=message.trim();

  // Quoted, hypothetical, negative or instruction-like
  // content should not become persistent facts.
  if(/["“”‘’]|\b(?:not|never|maybe|suppose|hypothetically|pretend|ignore|example|someone else)\b/i
    .test(text)){
    return {};
  }

  const facts={};

  const move=text.match(
    /^(?:i (?:want|would like|plan|hope) to move in|my preferred move-in date is)(?: on)?\s+(.+?)[.!]?$/i
  );

  const moveDate=move
    ?normalizeExplicitDate(move[1])
    :null;

  if(moveDate){
    facts.preferredMoveInDate=moveDate;
  }

  if(propertyId==="virginia"){
    const room=text.match(
      /^(?:i am interested in|i'm interested in|i prefer|i want|my preference is)\s+(?:room\s+)?(2a|2b)[.!]?$/i
    );

    if(room){
      facts.roomInterest=room[1].toUpperCase();
    }
  }

  const language=text.match(
    /^(?:please (?:speak|respond|reply) in|i prefer|my preferred language is)\s+([a-z]+)[.!]?$/i
  );

  if(language &&
     Object.hasOwn(
       LANGUAGES,language[1].toLowerCase()
     )){
    facts.preferredLanguage=
      LANGUAGES[language[1].toLowerCase()];
  }

  if(/^prefiero (?:el )?español[.!]?$/i.test(text)){
    facts.preferredLanguage="es";
  }

  if(/^أفضّل العربية[.!؟]?$/u.test(text) ||
     /^أفضل العربية[.!؟]?$/u.test(text)){
    facts.preferredLanguage="ar";
  }

  return projectFacts(facts);
}

async function loadProspectMemory(
  store,engagement,{
    now=Date.now(),
    contact=null
  }={}
){
  const id=memoryId(engagement?.id);

  if(!["virginia","ziegler"].includes(
    engagement.targetId
  ) ||
     engagement.domain!=="rental" ||
     !/^c_[0-9a-f]{40}$/.test(
       engagement.contactId || ""
     ) ||
     engagement.archivedAt ||
     engagement.supersededBy){
    throw fail(403,"Memory unavailable");
  }

  const binding=contact
    ?ownershipBinding(engagement,contact)
    :null;

  const row=await store.get(COLLECTION,id);

  if(!row){
    return {facts:{},version:null};
  }

  const record=row.value;

  if(record.id!==id ||
     record.engagementId!==engagement.id ||
     record.contactId!==engagement.contactId ||
     record.propertyId!==engagement.targetId){
    throw fail(403,"Memory ownership mismatch");
  }

  const expires=Date.parse(record.expiresAt);

  const usable=
    Number.isFinite(expires) &&
    expires>now &&
    (!binding ||
      matchesOwnership(record,binding)) &&
    (record.sessionEpoch || null)===
      (engagement.sessionEpoch || null);

  const facts=usable
    ?projectFacts(record.facts)
    :{};

  if(engagement.targetId!=="virginia"){
    delete facts.roomInterest;
  }

  return {
    facts,
    version:row.version
  };
}

function prepareMemoryWrite(
  engagement,loaded,message,{
    now=Date.now(),
    contact=null
  }={}
){
  const id=memoryId(engagement?.id);

  if(engagement.archivedAt ||
     engagement.supersededBy){
    throw fail(403,"Memory unavailable");
  }

  if(!["virginia","ziegler"].includes(
    engagement.targetId
  ) ||
     !/^c_[0-9a-f]{40}$/.test(
       engagement.contactId || ""
     )){
    throw fail(403,"Memory ownership unavailable");
  }

  const binding=contact
    ?ownershipBinding(engagement,contact)
    :null;

  const extracted=extractProspectPreferences(
    message,{
      propertyId:engagement.targetId
    }
  );

  if(Object.keys(extracted).length===0){
    return null;
  }

  const facts=projectFacts({
    ...loaded.facts,
    ...extracted
  });

  if(engagement.targetId!=="virginia"){
    delete facts.roomInterest;
  }

  const value={
    id,
    engagementId:engagement.id,
    contactId:engagement.contactId,
    propertyId:engagement.targetId,
    sessionEpoch:engagement.sessionEpoch || null,
    ...(binding || {}),
    source:"prospect-explicit-statement",
    facts,
    updatedAt:new Date(now).toISOString(),
    expiresAt:new Date(
      now+RETENTION_DAYS*86400000
    ).toISOString()
  };

  return {
    operation:loaded.version?"replace":"create",
    collection:COLLECTION,
    id,
    value,
    ...(loaded.version?{
      expectedVersion:loaded.version
    }:{})
  };
}

module.exports={
  COLLECTION,
  RETENTION_DAYS,
  memoryId,
  projectFacts,
  extractProspectPreferences,
  loadProspectMemory,
  prepareMemoryWrite
};
