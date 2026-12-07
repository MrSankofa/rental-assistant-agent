"use strict";

const {
  StoreConflict
}=require("./storage");

const {
  bookingId
}=require("./calendlyBookings");

const {
  verifyApprovedCalendlyOwnership
}=require("./calendlyOwnership");

const COLLECTION="calendly-appointment-snapshots";

const SNAPSHOT_ID="provider-inventory-v1";

const MAX_APPOINTMENTS=1000;

const MAX_BYTES=700000;

const STALE_MS=2*60*60*1000;

const SCOPES=new Set([
  "rental-staging",
  "rental-live"
]);

const INVITEE_URI=
  /^https:\/\/api\.calendly\.com\/scheduled_events\/[A-Za-z0-9-]+\/invitees\/[A-Za-z0-9-]+$/;

function timestamp(value){
  if(typeof value!=="string"){
    throw Error("Invalid provider timestamp");
  }

  const time=Date.parse(value);

  if(!Number.isFinite(time)){
    throw Error("Invalid provider timestamp");
  }

  return new Date(time).toISOString();
}

function authorized(crm){
  if(!crm?.store || !SCOPES.has(crm.scope)){
    throw Error("Appointment inventory unavailable");
  }
}

function purpose(invitee){
  const answers=Array.isArray(
    invitee.questions_and_answers
  )?invitee.questions_and_answers:[];

  const matching=answers.filter(a=>
    typeof a?.question==="string" &&
    a.question.trim().toLowerCase()===
      "appointment purpose"
  );

  if(matching.length===1 &&
     typeof matching[0].answer==="string" &&
     matching[0].answer.trim().toLowerCase()===
       "property tour"){
    return "property-tour";
  }

  return "confirmation-required";
}

function safeName(value){
  if(typeof value!=="string"){
    return "Calendly invitee";
  }

  return value
    .replace(/[\u0000-\u001f\u007f]/g," ")
    .trim()
    .slice(0,120) || "Calendly invitee";
}

function projectProviderInventory(
  crm,inventory,{
    now=new Date(),
    runId
  }={}
){
  authorized(crm);

  if(inventory?.complete!==true ||
     !Array.isArray(inventory.appointments) ||
     inventory.appointments.length>MAX_APPOINTMENTS ||
     !(now instanceof Date) ||
     !Number.isFinite(now.getTime()) ||
     !/^[A-Za-z0-9_-]{12,100}$/.test(runId || "")){
    throw Error("Complete appointment inventory required");
  }

  const from=timestamp(inventory.from);
  const through=timestamp(inventory.through);

  if(Date.parse(from)>now.getTime() ||
     Date.parse(through)<now.getTime() ||
     Date.parse(through)<=Date.parse(from) ||
     Date.parse(through)-Date.parse(from)>
       90*86400000){
    throw Error("Invalid appointment coverage");
  }

  const appointments=[];
  const seen=new Set();

  for(const entry of inventory.appointments){

    const event=entry?.scheduledEvent;
    const invitee=entry?.invitee;

    const ownership=
      verifyApprovedCalendlyOwnership({
        scheduledEvent:event
      });

    if(!ownership.verified ||
       ownership.propertyId!==entry.propertyId ||
       !INVITEE_URI.test(invitee?.uri || "") ||
       invitee.event!==event.uri ||
       !invitee.uri.startsWith(
         event.uri+"/invitees/"
       )){
      throw Error("Invalid appointment ownership");
    }

    const id=bookingId(invitee.uri);

    if(seen.has(id)){
      throw Error("Duplicate provider appointment");
    }

    seen.add(id);

    // Never retain genuine production appointment
    // identities inside the staging environment.
    if(crm.scope==="rental-staging"){
      if(!/@example\.test$/i.test(
        invitee.email || ""
      )){
        continue;
      }
    }

    if(!["active","canceled"].includes(event.status) ||
       !["active","canceled"].includes(invitee.status)){
      throw Error("Invalid provider status");
    }

    const startsAt=timestamp(event.start_time);
    const endsAt=timestamp(event.end_time);

    if(Date.parse(endsAt)<=Date.parse(startsAt) ||
       Date.parse(startsAt)<Date.parse(from) ||
       Date.parse(startsAt)>Date.parse(through)){
      throw Error("Invalid appointment time");
    }

    let status;

    if(invitee.status==="canceled"){
      status="cancelled";
    }else if(event.status==="canceled"){
      status="confirmation-required";
    }else if(Date.parse(endsAt)<=now.getTime()){
      status="elapsed";
    }else if(Date.parse(startsAt)<=now.getTime()){
      status="in-progress";
    }else{
      status="upcoming";
    }

    appointments.push({
      bookingId:id,
      propertyId:ownership.propertyId,
      inviteeName:
        crm.scope==="rental-staging"
          ?"Fictional Calendly Invitee"
          :safeName(invitee.name),
      startsAt,
      endsAt,
      status,
      purpose:purpose(invitee),
      source:"calendly-provider"
    });
  }

  appointments.sort((a,b)=>
    a.startsAt.localeCompare(b.startsAt) ||
    a.bookingId.localeCompare(b.bookingId)
  );

  const snapshot={
    id:SNAPSHOT_ID,
    scope:crm.scope,
    schemaVersion:1,
    runId,
    observedAt:now.toISOString(),
    from,
    through,
    appointments
  };

  if(Buffer.byteLength(
    JSON.stringify(snapshot),"utf8"
  )>MAX_BYTES){
    throw Error("Appointment snapshot exceeds size limit");
  }

  return snapshot;
}

async function publishAppointmentSnapshot(
  crm,inventory,options={}
){
  const snapshot=projectProviderInventory(
    crm,inventory,options
  );

  for(let attempt=0;attempt<5;attempt++){

    const row=await crm.store.get(
      COLLECTION,SNAPSHOT_ID
    );

    if(row){
      if(row.value.scope!==crm.scope ||
         row.value.id!==SNAPSHOT_ID ||
         row.value.schemaVersion!==1 ||
         !Number.isFinite(
           Date.parse(row.value.observedAt)
         )){
        throw Error("Invalid stored appointment snapshot");
      }

      if(Date.parse(row.value.observedAt)>=
         Date.parse(snapshot.observedAt)){
        return {
          published:false,
          reason:"existing-snapshot-is-current"
        };
      }
    }

    try{
      await crm.store.commit([{
        operation:row?"replace":"create",
        collection:COLLECTION,
        id:SNAPSHOT_ID,
        value:snapshot,
        ...(row?{
          expectedVersion:row.version
        }:{})
      }]);

      return {
        published:true,
        count:snapshot.appointments.length,
        observedAt:snapshot.observedAt
      };

    }catch(error){
      if(!(error instanceof StoreConflict)){
        throw error;
      }
    }
  }

  throw Error("Concurrent appointment inventory update");
}

async function loadAppointmentSnapshot(
  crm,{
    now=new Date()
  }={}
){
  authorized(crm);

  if(!(now instanceof Date) ||
     !Number.isFinite(now.getTime())){
    throw Error("Invalid inventory read time");
  }

  const row=await crm.store.get(
    COLLECTION,SNAPSHOT_ID
  );

  if(!row){
    return {
      coverage:"unavailable",
      observedAt:null,
      appointments:[]
    };
  }

  const record=row.value;

  if(record.id!==SNAPSHOT_ID ||
     record.scope!==crm.scope ||
     record.schemaVersion!==1 ||
     !Array.isArray(record.appointments) ||
     record.appointments.length>MAX_APPOINTMENTS ||
     !Number.isFinite(Date.parse(record.observedAt)) ||
     Date.parse(record.observedAt)>now.getTime() ||
     !Number.isFinite(Date.parse(record.from)) ||
     !Number.isFinite(Date.parse(record.through))){
    throw Error("Invalid stored appointment inventory");
  }

  const stale=
    now.getTime()-Date.parse(record.observedAt)>
      STALE_MS ||
    now.getTime()>Date.parse(record.through);

  const appointments=record.appointments.map(a=>{
    if(!/^b_[a-f0-9]{40}$/.test(a.bookingId || "") ||
       !["virginia","ziegler"].includes(a.propertyId) ||
       !["property-tour","confirmation-required"]
         .includes(a.purpose) ||
       ![
         "upcoming","in-progress","elapsed",
         "cancelled","confirmation-required"
       ].includes(a.status)){
      throw Error("Invalid stored appointment record");
    }

    const startsAt=timestamp(a.startsAt);
    const endsAt=timestamp(a.endsAt);

    if(Date.parse(endsAt)<=Date.parse(startsAt)){
      throw Error("Invalid stored appointment time");
    }

    let status=a.status;

    if(["upcoming","in-progress","elapsed"]
       .includes(status)){
      status=Date.parse(endsAt)<=now.getTime()
        ?"elapsed"
        :Date.parse(startsAt)<=now.getTime()
          ?"in-progress"
          :"upcoming";
    }

    return {
      bookingId:a.bookingId,
      propertyId:a.propertyId,
      inviteeName:safeName(a.inviteeName),
      startsAt,
      endsAt,
      status,
      purpose:a.purpose,
      source:"calendly-provider"
    };
  });

  if(new Set(
    appointments.map(a=>a.bookingId)
  ).size!==appointments.length){
    throw Error("Duplicate stored appointment");
  }

  return {
    coverage:stale?"stale":"complete",
    observedAt:record.observedAt,
    from:record.from,
    through:record.through,
    appointments
  };
}

module.exports={
  COLLECTION,
  SNAPSHOT_ID,
  STALE_MS,
  projectProviderInventory,
  publishAppointmentSnapshot,
  loadAppointmentSnapshot
};
