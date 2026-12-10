"use strict";

const {
  normalizeAlternateIdentity,
  identityFingerprint
}=require("./alternateIdentityPolicy");

const {
  identityId
}=require("./contactIdentityRegistry");

const fail=(status,message)=>
  Object.assign(Error(message),{status});

const MAX_RECORDS=1000;

const COLLECTIONS=[
  "contacts",
  "contactidentities",
  "engagements",
  "bookings",
  "tasks",
  "prospect-auth-requests",
  "returnlinks",
  "prospectsessions",
  "appointment-association-commands"
];

const SAFE_UNSENT=new Set([
  "not-sent",
  "cancelled",
  "disabled"
]);

const DELIVERED=new Set([
  "accepted",
  "sent",
  "delivered"
]);

const CLOSED_BOOKINGS=new Set([
  "completed",
  "cancelled",
  "no-show"
]);

const CLOSED_COMMANDS=new Set([
  "associated",
  "completed",
  "cancelled",
  "rejected",
  "failed"
]);

function normalizedMatch(
  type,value,expected
){
  if(typeof value!=="string" ||
     !value.trim()){
    return false;
  }

  try{
    return normalizeAlternateIdentity({
      type,value
    }).value===expected;
  }catch(_){
    return false;
  }
}

function registryKeys(scope,identity){
  const values=new Set([
    identity.value
  ]);

  if(identity.type==="phone" &&
     /^\+1[0-9]{10}$/.test(identity.value)){
    values.add(identity.value.slice(1));
    values.add(identity.value.slice(2));
  }

  return new Set(
    [...values].map(value=>
      identityId(scope,{
        type:identity.type,
        value
      })
    )
  );
}

async function inspectIdentityDependencyRecords(
  crm,
  contactId,
  input,
  {now=new Date()}={}
){
  if(!crm?.store ||
     !["rental-live","rental-staging"]
       .includes(crm.scope) ||
     !/^c_[a-f0-9]{40}$/.test(contactId || "")){
    throw fail(400,"Invalid dependency inspection");
  }

  if(!(now instanceof Date) ||
     !Number.isFinite(now.getTime())){
    throw fail(400,"Invalid dependency inspection clock");
  }

  const identity=normalizeAlternateIdentity(input);
  const observations=[];

  const data={};

  for(const collection of COLLECTIONS){
    try{
      const records=await crm.store.list(
        collection,MAX_RECORDS+1
      );

      if(!Array.isArray(records)){
        throw Error("Invalid collection response");
      }

      if(records.length>MAX_RECORDS){
        observations.push({
          code:"COLLECTION_COVERAGE_INCOMPLETE",
          collection,
          resolutionAction:"refresh-dependency-review"
        });
      }

      data[collection]=records.slice(
        0,MAX_RECORDS
      );

    }catch(_){
      data[collection]=[];

      observations.push({
        code:"COLLECTION_UNAVAILABLE",
        collection,
        resolutionAction:"refresh-dependency-review"
      });
    }
  }

  const result={
    coverageComplete:false,
    ownershipConflict:false,
    activeAuthentication:false,
    unresolvedDelivery:false,
    activeAppointmentDependency:false,
    historicalUsage:false,
    observations
  };

  const keys=registryKeys(
    crm.scope,identity
  );

  keys.add(identityFingerprint(
    crm.scope,identity
  ));

  function observe(
    code,collection,record,resolutionAction
  ){
    observations.push({
      code,
      collection,
      ...(typeof record?.id==="string" &&
         /^[a-zA-Z0-9_-]{3,150}$/
           .test(record.id)
        ?{recordId:record.id}
        :{}),
      resolutionAction
    });
  }

  for(const contact of data.contacts){
    if(contact.id===contactId) continue;

    const alternate=Array.isArray(
      contact.alternateIdentities
    )
      ?contact.alternateIdentities
      :[];

    const matching=
      normalizedMatch(
        identity.type,
        contact[identity.type],
        identity.value
      ) ||
      alternate.some(record=>
        record.type===identity.type &&
        normalizedMatch(
          identity.type,
          record.value,
          identity.value
        )
      );

    if(matching){
      result.ownershipConflict=true;

      observe(
        "OTHER_CONTACT_OWNS_IDENTITY",
        "contacts",contact,
        "review-identity-ownership"
      );
    }
  }

  for(const record of data.contactidentities){
    if(keys.has(record.id) &&
       (
         record.scope!==crm.scope ||
         record.contactId!==contactId
       )){
      result.ownershipConflict=true;

      observe(
        "REGISTRY_OWNERSHIP_CONFLICT",
        "contactidentities",record,
        "review-identity-ownership"
      );
    }
  }

  const relatedEngagements=data.engagements
    .filter(record=>
      record.contactId===contactId
    );

  const engagementIds=new Set(
    relatedEngagements.map(record=>record.id)
  );

  function related(record){
    return (
      record.contactId===contactId ||
      record.recipientContactId===contactId ||
      engagementIds.has(record.engagementId)
    );
  }

  for(const record of relatedEngagements){
    if(record.activeTourBookingId){
      result.activeAppointmentDependency=true;

      observe(
        "ACTIVE_ENGAGEMENT_BOOKING",
        "engagements",record,
        "review-appointment"
      );
    }
  }

  for(const booking of data.bookings){
    if(!related(booking)) continue;

    if(CLOSED_BOOKINGS.has(booking.status)){
      result.historicalUsage=true;

      observe(
        "HISTORICAL_APPOINTMENT",
        "bookings",booking,
        "review-identity-history"
      );
    }else{
      result.activeAppointmentDependency=true;

      observe(
        "ACTIVE_APPOINTMENT",
        "bookings",booking,
        "review-appointment"
      );
    }
  }

  for(const task of data.tasks){
    if(!related(task)) continue;

    if(task.delivery){
      const status=task.delivery.status;

      if(DELIVERED.has(status)){
        result.historicalUsage=true;

        observe(
          "PREVIOUS_DELIVERY",
          "tasks",task,
          "review-identity-history"
        );

      }else if(!SAFE_UNSENT.has(status)){
        result.unresolvedDelivery=true;

        observe(
          "UNRESOLVED_DELIVERY",
          "tasks",task,
          "review-delivery"
        );
      }

    }else if(
      [
        "delivery-reserved",
        "delivery-needs-reconciliation"
      ].includes(task.status)
    ){
      result.unresolvedDelivery=true;

      observe(
        "DELIVERY_STATE_REQUIRES_REVIEW",
        "tasks",task,
        "review-delivery"
      );
    }
  }

  for(const request of data[
    "prospect-auth-requests"
  ]){
    const matches=identity.type==="email" &&
      normalizedMatch(
        "email",
        request.email,
        identity.value
      );

    const expiry=Date.parse(
      request.expiresAt
    );

    if(matches &&
       ["pending","processing"].includes(
         request.status
       ) &&
       (
         !Number.isFinite(expiry) ||
         expiry>now.getTime()
       )){
      result.activeAuthentication=true;

      observe(
        "PENDING_IDENTITY_AUTHENTICATION",
        "prospect-auth-requests",
        request,
        "review-authentication"
      );

    }else if(
      request.status==="processing" &&
      !request.email
    ){
      observe(
        "UNATTRIBUTED_AUTH_PROCESSING",
        "prospect-auth-requests",
        request,
        "review-authentication"
      );
    }
  }

  function potentiallyActive(record){
    const expires=Date.parse(record.expiresAt);

    return !Number.isFinite(expires) ||
      expires>now.getTime();
  }

  function authenticationEpochsCurrent(record){
    const contact=data.contacts.find(
      item=>item.id===record.contactId
    );

    const engagement=data.engagements.find(
      item=>item.id===record.engagementId
    );

    // Missing or inconsistent dependency records must
    // remain protected rather than presumed invalid.

    if(!contact ||
       !engagement ||
       engagement.contactId!==contact.id){
      return true;
    }

    return (
      (record.identityEpoch || null)===
        (contact.identityEpoch || null) &&
      (record.sessionEpoch || null)===
        (engagement.sessionEpoch || null)
    );
  }

  for(const link of data.returnlinks){
    if(!related(link)) continue;

    if(!link.consumedAt &&
       !link.revokedAt &&
       potentiallyActive(link) &&
       authenticationEpochsCurrent(link)){
      result.activeAuthentication=true;

      observe(
        "ACTIVE_RETURN_LINK",
        "returnlinks",link,
        "review-authentication"
      );
    }
  }

  for(const session of data.prospectsessions){
    if(!related(session)) continue;

    if(!session.revokedAt &&
       potentiallyActive(session) &&
       authenticationEpochsCurrent(session)){
      result.activeAuthentication=true;

      observe(
        "ACTIVE_PROSPECT_SESSION",
        "prospectsessions",session,
        "review-authentication"
      );
    }
  }

  for(const command of data[
    "appointment-association-commands"
  ]){
    if(!related(command)) continue;

    if(!CLOSED_COMMANDS.has(command.status)){
      result.activeAppointmentDependency=true;

      observe(
        "ACTIVE_ASSOCIATION_COMMAND",
        "appointment-association-commands",
        command,
        "review-appointment"
      );
    }
  }

  // Deliberately fail closed. A bounded record scan
  // cannot prove provider completeness, historical
  // recipient attribution, or concurrent-writer safety.
  //
  // The later execution service must establish those
  // guarantees before releasing identity ownership.

  observations.push({
    code:"EXECUTION_COVERAGE_NOT_ESTABLISHED",
    resolutionAction:"verify-coordinated-correction"
  });

  return result;
}

module.exports={
  inspectIdentityDependencyRecords
};
