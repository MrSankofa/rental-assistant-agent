"use strict";

const crypto=require("crypto");

const {
  StoreConflict
}=require("./storage");

const {
  COLLECTION:SNAPSHOT_COLLECTION,
  SNAPSHOT_ID,
  loadAppointmentSnapshot
}=require("./calendlyAppointmentSnapshot");

const COLLECTION="appointment-reviews";

const PURPOSES=new Set([
  "property-tour",
  "other-appointment"
]);

const fail=(status,message)=>
  Object.assign(Error(message),{status});

function authorize(crm,actor){
  if(!crm?.store ||
     !["rental-staging","rental-live"]
       .includes(crm.scope)){
    throw fail(503,"Appointment review unavailable");
  }

  if(!/^staff:accounts\.google\.com:[0-9]{6,30}$/
    .test(actor || "")){
    throw fail(403,"Verified staff identity required");
  }
}

function reviewId(scope,bookingId){
  if(!["rental-staging","rental-live"].includes(scope) ||
     !/^b_[a-f0-9]{40}$/.test(bookingId || "")){
    throw fail(400,"Invalid appointment");
  }

  return "ar_"+crypto
    .createHash("sha256")
    .update(JSON.stringify([
      scope,bookingId
    ]))
    .digest("hex")
    .slice(0,40);
}

function fingerprint(appointment){
  if(!appointment ||
     !/^b_[a-f0-9]{40}$/.test(
       appointment.bookingId || ""
     ) ||
     !["virginia","ziegler"].includes(
       appointment.propertyId
     ) ||
     !Number.isFinite(
       Date.parse(appointment.startsAt)
     ) ||
     !Number.isFinite(
       Date.parse(appointment.endsAt)
     )){
    throw fail(400,"Invalid appointment context");
  }

  return crypto
    .createHash("sha256")
    .update(JSON.stringify([
      appointment.bookingId,
      appointment.propertyId,
      new Date(appointment.startsAt).toISOString(),
      new Date(appointment.endsAt).toISOString(),
      appointment.purpose,
      appointment.inviteeName
    ]))
    .digest("hex");
}

function applicableReview(
  record,appointment,scope
){
  if(!record ||
     record.scope!==scope ||
     record.bookingId!==appointment.bookingId ||
     record.id!==reviewId(
       scope,appointment.bookingId
     ) ||
     record.fingerprint!==fingerprint(appointment) ||
     !PURPOSES.has(record.purpose)){
    return null;
  }

  if(!Number.isFinite(Date.parse(record.reviewedAt))){
    return null;
  }

  return {
    purpose:record.purpose,
    reviewedAt:record.reviewedAt,
    source:"landlord-confirmed"
  };
}

async function inspectAppointmentReview(
  crm,bookingId,{
    actor,
    now=new Date()
  }={}
){
  authorize(crm,actor);

  const id=reviewId(
    crm.scope,bookingId
  );

  const snapshotRow=await crm.store.get(
    SNAPSHOT_COLLECTION,SNAPSHOT_ID
  );

  const snapshot=await loadAppointmentSnapshot(
    crm,{now}
  );

  const verifiedRow=await crm.store.get(
    SNAPSHOT_COLLECTION,SNAPSHOT_ID
  );

  if(!snapshotRow ||
     !verifiedRow ||
     snapshotRow.version!==verifiedRow.version ||
     snapshot.coverage!=="complete"){
    throw fail(409,"Refresh provider appointments first");
  }

  const appointment=snapshot.appointments.find(
    a=>a.bookingId===bookingId
  );

  if(!appointment){
    throw fail(404,"Appointment not found");
  }

  if(!["upcoming","in-progress","elapsed"]
       .includes(appointment.status)){
    throw fail(409,"Appointment status requires review");
  }

  const review=await crm.store.get(
    COLLECTION,id
  );

  return {
    bookingId,
    propertyId:appointment.propertyId,
    displayName:appointment.inviteeName,
    startsAt:appointment.startsAt,
    endsAt:appointment.endsAt,
    status:appointment.status,
    providerPurpose:appointment.purpose,
    review:applicableReview(
      review?.value,
      appointment,
      crm.scope
    ),
    expectedVersion:review?.version || null,
    snapshotVersion:snapshotRow.version,
    observedAt:snapshot.observedAt
  };
}

async function confirmAppointmentPurpose(
  crm,bookingId,input,{
    actor,
    now=new Date()
  }={}
){
  authorize(crm,actor);

  const id=reviewId(
    crm.scope,bookingId
  );

  if(!input ||
     typeof input!=="object" ||
     Array.isArray(input) ||
     Object.keys(input).some(key=>
       ![
         "purpose","confirmed",
         "expectedVersion","snapshotVersion"
       ].includes(key)
     ) ||
     !PURPOSES.has(input.purpose) ||
     input.confirmed!==true ||
     (
       input.expectedVersion!==null &&
       typeof input.expectedVersion!=="string"
     ) ||
     typeof input.snapshotVersion!=="string"){
    throw fail(400,"Explicit appointment confirmation required");
  }

  const snapshotRow=await crm.store.get(
    SNAPSHOT_COLLECTION,SNAPSHOT_ID
  );

  if(!snapshotRow ||
     snapshotRow.version!==input.snapshotVersion){
    throw fail(409,"Appointment inventory changed");
  }

  const context=await inspectAppointmentReview(
    crm,bookingId,{actor,now}
  );

  if(context.snapshotVersion!==input.snapshotVersion ||
     context.expectedVersion!==input.expectedVersion){
    throw fail(409,"Appointment review changed");
  }

  const appointment=snapshotRow.value.appointments.find(
    a=>a.bookingId===bookingId
  );

  if(!appointment){
    throw fail(404,"Appointment not found");
  }

  const bookingRow=await crm.store.get(
    "bookings",bookingId
  );

  // Do not classify an existing attached rental
  // tour as unrelated without resolving its CRM
  // relationship through a separate guarded workflow.
  if(input.purpose==="other-appointment" &&
     bookingRow?.value.engagementId){
    throw fail(409,"Existing rental association requires review");
  }

  const previous=await crm.store.get(
    COLLECTION,id
  );

  if((previous?.version || null)!==
     input.expectedVersion){
    throw fail(409,"Appointment review changed");
  }

  if(previous &&
     (
       previous.value.scope!==crm.scope ||
       previous.value.bookingId!==bookingId ||
       previous.value.id!==id
     )){
    throw fail(409,"Appointment review ownership conflict");
  }

  const at=now.toISOString();

  const value={
    id,
    scope:crm.scope,
    bookingId,
    propertyId:appointment.propertyId,
    fingerprint:fingerprint(appointment),
    purpose:input.purpose,
    reviewedBy:actor,
    reviewedAt:at,
    source:"landlord-confirmed"
  };

  const auditId="ara_"+crypto
    .randomBytes(20)
    .toString("hex");

  const writes=[
    {
      operation:"replace",
      collection:SNAPSHOT_COLLECTION,
      id:SNAPSHOT_ID,
      expectedVersion:snapshotRow.version,
      value:snapshotRow.value
    },
    {
      operation:previous?"replace":"create",
      collection:COLLECTION,
      id,
      value,
      ...(previous?{
        expectedVersion:previous.version
      }:{})
    },
    {
      operation:"create",
      collection:"audits",
      id:auditId,
      value:{
        id:auditId,
        scope:crm.scope,
        actor,
        type:"appointment-purpose-confirmed",
        entityId:bookingId,
        at,
        details:{
          propertyId:appointment.propertyId,
          previousPurpose:
            previous?.value.purpose || null,
          purpose:input.purpose
        }
      }
    }
  ];

  // Protect against concurrent booking changes.
  if(bookingRow){
    writes.push({
      operation:"replace",
      collection:"bookings",
      id:bookingId,
      expectedVersion:bookingRow.version,
      value:bookingRow.value
    });
  }else{
    writes.push({
      operation:"assertAbsent",
      collection:"bookings",
      id:bookingId
    });
  }

  try{
    await crm.store.commit(writes);
  }catch(error){
    if(error instanceof StoreConflict){
      throw fail(409,"Concurrent appointment update");
    }

    throw error;
  }

  return {
    bookingId,
    purpose:input.purpose,
    reviewedAt:at,
    providerModified:false,
    crmStageChanged:false,
    deliveryEnabled:false
  };
}

module.exports={
  COLLECTION,
  reviewId,
  fingerprint,
  applicableReview,
  inspectAppointmentReview,
  confirmAppointmentPurpose
};
