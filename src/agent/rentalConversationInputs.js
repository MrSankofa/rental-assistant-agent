"use strict";

const {
  parseCalendarDate
}=require("../crm/rentalProration");

const MONTHS=Object.freeze({
  january:1,jan:1,
  february:2,feb:2,
  march:3,mar:3,
  april:4,apr:4,
  may:5,
  june:6,jun:6,
  july:7,jul:7,
  august:8,aug:8,
  september:9,sep:9,sept:9,
  october:10,oct:10,
  november:11,nov:11,
  december:12,dec:12
});

function detroitCalendarDate(){
  const parts=new Intl.DateTimeFormat(
    "en-US",{
      timeZone:"America/Detroit",
      year:"numeric",
      month:"2-digit",
      day:"2-digit"
    }
  ).formatToParts(new Date());

  const values=Object.fromEntries(
    parts.map(part=>[
      part.type,part.value
    ])
  );

  return [
    values.year,
    values.month,
    values.day
  ].join("-");
}

function calendarString(year,month,day){
  const value=[
    String(year).padStart(4,"0"),
    String(month).padStart(2,"0"),
    String(day).padStart(2,"0")
  ].join("-");

  parseCalendarDate(value);

  return value;
}

function extractCommencementDates(
  question,
  {
    referenceDate=detroitCalendarDate()
  }={}
){
  parseCalendarDate(referenceDate);

  const referenceYear=
    Number(referenceDate.slice(0,4));

  const text=String(question);

  const matches=[];

  let invalid=false;

  function add(index,value){
    try{
      parseCalendarDate(value);
      matches.push({index,value});
    }catch{
      invalid=true;
    }
  }

  function resolve(index,month,day,year){

    try{

      if(year!==undefined){
        add(
          index,
          calendarString(year,month,day)
        );

        return;
      }

      let value=calendarString(
        referenceYear,month,day
      );

      // An omitted year means the next occurrence.
      // Explicit years are never silently changed.

      if(value<referenceDate){

        value=calendarString(
          referenceYear+1,month,day
        );

      }

      add(index,value);

    }catch{
      invalid=true;
    }
  }

  for(const match of text.matchAll(
    /\b\d{4}-\d{2}-\d{2}\b/g
  )){
    add(match.index,match[0]);
  }

  const monthPattern=new RegExp(
    "\\b("+Object.keys(MONTHS).join("|")+
    ")\\s+(\\d{1,2})(?:st|nd|rd|th)?"+
    "(?:\\s*,?\\s+(\\d{4}))?\\b",
    "gi"
  );

  for(const match of text.matchAll(
    monthPattern
  )){

    resolve(
      match.index,
      MONTHS[match[1].toLowerCase()],
      Number(match[2]),
      match[3]===undefined
        ?undefined
        :Number(match[3])
    );

  }

  for(const match of text.matchAll(
    /\b(?:the\s+)?day after Christmas\b/gi
  )){

    resolve(
      match.index,12,26,undefined
    );

  }

  const dates=[...new Set(
    matches.sort(
      (a,b)=>a.index-b.index
    ).map(match=>match.value)
  )];

  const unsupportedRelativeDate=
    /\b(?:tomorrow|next\s+(?:month|week|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|the\s+\d{1,2}(?:st|nd|rd|th))\b/i
      .test(text);

  return {
    dates,
    invalid,
    requiresClarification:
      unsupportedRelativeDate ||
      dates.length>1
  };
}

function extractPetCount(question){

  const text=String(question)
    .toLowerCase();

  if(
    /\b(?:service|assistance|emotional support|support)\s+(?:animal|dog|cat|pet)s?\b/
      .test(text)
  ){
    return null;
  }

  if(
    /\b\d+\.\d+\s+(?:pets?|dogs?|cats?)\b/
      .test(text) ||
    /\b(?:one|two|three|\d+)\s+or\s+(?:one|two|three|\d+)\b/
      .test(text) ||
    /\b(?:might|maybe|possibly|except)\b/
      .test(text)
  ){
    return null;
  }

  const words={
    zero:0,one:1,two:2,
    three:3,four:4,five:5,
    no:0,a:1,an:1,my:1
  };

  const matches=[...text.matchAll(
    /\b(\d+|zero|one|two|three|four|five|no|a|an|my)\s+(?:approved\s+)?(pets?|dogs?|cats?)\b/g
  )];

  if(!matches.length){
    return null;
  }

  if(
    matches.length>1 &&
    matches.some(match=>
      /^pets?$/.test(match[2])
    )
  ){
    // Avoid double-counting a total and its components.
    return null;
  }

  const amounts=matches.map(
    match=>words[match[1]] ??
      Number(match[1])
  );

  if(
    amounts.length>1 &&
    amounts.includes(0)
  ){
    return null;
  }

  const total=amounts.reduce(
    (sum,value)=>sum+value,0
  );

  return Number.isSafeInteger(total)
    ?total
    :null;
}

module.exports={
  detroitCalendarDate,
  extractCommencementDates,
  extractPetCount
};
