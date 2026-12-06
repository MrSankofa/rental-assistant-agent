"use strict";

const {
  listApprovedEvents,
  getApprovedEvent
}=require("./calendlyEventRegistry");

const {
  verifyApprovedCalendlyOwnership
}=require("./calendlyOwnership");

const EVENT=
  /^https:\/\/api\.calendly\.com\/scheduled_events\/[A-Za-z0-9-]+$/;

const INVITEE=
  /^https:\/\/api\.calendly\.com\/scheduled_events\/[A-Za-z0-9-]+\/invitees\/[A-Za-z0-9-]+$/;

const HOSTS=[
  ...new Set(
    listApprovedEvents().map(e=>e.hostUri)
  )
];

const DAY=86400000;

function makeCalendlyProviderInventory({
  token,
  fetchFn=globalThis.fetch
}={}){
  if(typeof token!=="string" ||
     token.length<16 ||
     typeof fetchFn!=="function"){
    throw Error("Provider inventory configuration unavailable");
  }

  async function list(path,params,{
    maxPages=20
  }={}){
    const records=[];
    const seen=new Set();

    let pageToken="";

    for(let page=0;page<maxPages;page++){
      const url=new URL(
        path,"https://api.calendly.com"
      );

      if(url.origin!=="https://api.calendly.com"){
        throw Error("Untrusted provider endpoint");
      }

      for(const [key,value] of Object.entries(params)){
        url.searchParams.set(key,String(value));
      }

      url.searchParams.set("count","100");

      if(pageToken){
        url.searchParams.set(
          "page_token",pageToken
        );
      }

      const controller=new AbortController();

      const timeout=setTimeout(
        ()=>controller.abort(),5000
      );

      try{
        const response=await fetchFn(
          url.toString(),{
            method:"GET",
            redirect:"error",
            headers:{
              Authorization:"Bearer "+token,
              Accept:"application/json"
            },
            signal:controller.signal
          }
        );

        if(!response.ok){
          throw Error("Provider inventory unavailable");
        }

        const body=await response.json();

        if(!Array.isArray(body?.collection) ||
           !body.pagination ||
           body.collection.length>100){
          throw Error("Invalid provider inventory");
        }

        records.push(...body.collection);

        const next=body.pagination.next_page_token;

        if(!next){
          if(body.pagination.next_page){
            throw Error("Incomplete provider pagination");
          }

          return records;
        }

        if(typeof next!=="string" ||
           next.length>4096 ||
           seen.has(next)){
          throw Error("Invalid provider pagination");
        }

        seen.add(next);
        pageToken=next;

      }finally{
        clearTimeout(timeout);
      }
    }

    throw Error("Provider inventory page limit exceeded");
  }

  async function discover({
    now=new Date(),
    lookbackDays=14,
    futureDays=30
  }={}){
    if(!(now instanceof Date) ||
       !Number.isFinite(now.getTime()) ||
       !Number.isInteger(lookbackDays) ||
       lookbackDays<1 ||
       lookbackDays>30 ||
       !Number.isInteger(futureDays) ||
       futureDays<1 ||
       futureDays>60){
      throw Error("Invalid provider inventory window");
    }

    const min=new Date(
      now.getTime()-lookbackDays*DAY
    );

    const max=new Date(
      now.getTime()+futureDays*DAY
    );

    const seenEvents=new Set();
    const seenInvitees=new Set();
    const appointments=[];

    for(const host of HOSTS){
      const events=await list(
        "/scheduled_events",{
          user:host,
          min_start_time:min.toISOString(),
          max_start_time:max.toISOString()
        }
      );

      for(const event of events){

        const ownership=
          verifyApprovedCalendlyOwnership({
            scheduledEvent:event
          });

        if(!ownership.verified){
          if(getApprovedEvent(event?.event_type)){
            throw Error("Approved event ownership could not be verified");
          }

          continue;
        }

        if(!EVENT.test(event.uri || "") ||
           !["active","canceled"].includes(
             event.status
           )){
          throw Error("Invalid approved provider event");
        }

        const starts=Date.parse(event.start_time);
        const ends=Date.parse(event.end_time);

        if(!Number.isFinite(starts) ||
           !Number.isFinite(ends) ||
           ends<=starts ||
           starts<min.getTime() ||
           starts>max.getTime()){
          throw Error("Invalid provider event window");
        }

        if(seenEvents.has(event.uri)){
          throw Error("Duplicate provider event");
        }

        seenEvents.add(event.uri);

        if(seenEvents.size>500){
          throw Error("Approved event inventory limit exceeded");
        }

        const path=new URL(event.uri).pathname+
          "/invitees";

        const invitees=await list(path,{});

        for(const invitee of invitees){

          if(!INVITEE.test(invitee.uri || "") ||
             !invitee.uri.startsWith(
               event.uri+"/invitees/"
             ) ||
             invitee.event!==event.uri ||
             !["active","canceled"].includes(
               invitee.status
             )){
            throw Error("Invalid provider invitee");
          }

          if(seenInvitees.has(invitee.uri)){
            throw Error("Duplicate provider invitee");
          }

          seenInvitees.add(invitee.uri);

          appointments.push({
            propertyId:ownership.propertyId,
            scheduledEvent:event,
            invitee
          });

          if(appointments.length>1000){
            throw Error("Provider appointment limit exceeded");
          }
        }
      }
    }

    return {
      complete:true,
      from:min.toISOString(),
      through:max.toISOString(),
      appointments
    };
  }

  return {discover};
}

module.exports={
  makeCalendlyProviderInventory
};
