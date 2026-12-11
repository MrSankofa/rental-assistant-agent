"use strict";

const {
  identityActionsEnabled,
  matchIdentityPath,
  executeIdentityAction
}=require("./contactIdentityRoutes");

const {
  workloadActionsEnabled,
  matchWorkloadPath,
  executeWorkloadAction
}=require("./prospectWorkloadRoutes");

const {stagingStaffEnabled,liveStaffEnabled} =
  require("../crm/staff");

const {createManualProspect} =
  require("../crm/manualProspects");

const {editContact} =
  require("../crm/contactEditing");

const {
  listTours,
  manageManualTour
}=require("../crm/manualTours");

const {
  inspectArchive,
  listArchivedProspects,
  changeArchiveState
}=require("../crm/prospectArchive");

const {
  inspectEngagement,
  editEngagement
}=require("../crm/engagementEditing");

const {
  previewPersistentDeletion,
  deletePersistentTestProspect
}=require("../crm/persistentTestDeletion");

const {
  listCustomTemplates,
  saveCustomTemplate,
  deleteCustomTemplate
}=require("../crm/customCommunicationTemplates");

const {
  createStaffProspectLink
}=require("../crm/staffProspectLinks");

const {
  listCatalog,
  saveCatalogRecord,
  assignProspectUnit
}=require("../crm/ownerPropertyCatalog");

const {
  inspectPlanning,
  savePlanning
}=require("../crm/staffProspectPlanning");

const {
  inspectProspectHistory
}=require("../crm/staffProspectHistory");

const {
  inspectProgress,
  updateProgress
}=require("../crm/ownerProspectProgress");

const {
  appointmentActionsEnabled,
  associationActionsEnabled
}=require("../crm/appointmentActionPolicy");

const {
  inspectAssociation,
  requestAssociation
}=require("../crm/appointmentAssociationCommands");

const {
  inspectAppointmentReview,
  confirmAppointmentPurpose
}=require("../crm/appointmentReviews");

const {
  inspectOwnerException,
  resolveOwnerException
}=require("../crm/ownerCalendlyExceptions");

const fail = (status,message) =>
  Object.assign(new Error(message),{status});

const creationFields = new Set([
  "name","email","phone","source",
  "externalReference","targetId","interest",
  "notes","recordingConfirmed"
]);

function liveOwnerProspectsEnabled(env) {
  const origin = env.PUBLIC_ORIGIN || "";

  return Boolean(
    liveStaffEnabled(env) &&
    env.PHASE26_OWNER_PROSPECTS_ENABLED === "true" &&
    env.PHASE26_OWNER_PROSPECTS_LIVE_ENABLED === "true" &&
    env.CRM_DELIVERY_MODE === "disabled" &&
    env.CRM_PRODUCTION_EMAIL_ENABLED === "false" &&
    typeof env.CRM_STAFF_ALLOWED_EMAILS === "string" &&
    env.CRM_STAFF_ALLOWED_EMAILS.trim() &&
    (
      origin === "https://rental-assistant-staff-live-mucnnafpaa-ul.a.run.app" ||
      origin === "https://p26-live---rental-assistant-staff-live-mucnnafpaa-ul.a.run.app"
    )
  );
}

function ownerProspectsEnabled(env) {
  if (liveOwnerProspectsEnabled(env)) return true;

  return Boolean(
    stagingStaffEnabled(env) &&
    env.PHASE26_OWNER_PROSPECTS_ENABLED === "true" &&
    env.CRM_DELIVERY_MODE === "disabled" &&
    env.CRM_REAL_STAFF_ENABLED !== "true" &&
    env.CRM_REAL_INTAKE_ENABLED !== "true" &&
    env.CRM_PUBLIC_INTAKE_ENABLED !== "true" &&
    env.CRM_PRODUCTION_EMAIL_ENABLED !== "true" &&
    !env.FIRESTORE_EMULATOR_HOST
  );
}

function manualToursEnabled(env){
  return ownerProspectsEnabled(env) &&
    env.PHASE26_MANUAL_TOURS_ENABLED==="true";
}

function prospectArchiveEnabled(env){
  return ownerProspectsEnabled(env) &&
    env.PHASE26_PROSPECT_ARCHIVE_ENABLED==="true";
}

function reply(res,status,value) {
  res.writeHead(status,{
    "Content-Type":"application/json; charset=utf-8",
    "Cache-Control":"private, no-store",
    "X-Content-Type-Options":"nosniff"
  });

  res.end(JSON.stringify(value));
}

async function readBody(req) {
  const chunks = [];
  let bytes = 0;

  for await (const chunk of req) {
    const buffer = Buffer.from(chunk);

    bytes += buffer.length;

    if (bytes > 8192) {
      throw fail(413,"Request too large");
    }

    chunks.push(buffer);
  }

  let body;

  try {
    body = JSON.parse(
      Buffer.concat(chunks).toString("utf8")
    );
  } catch (_) {
    throw fail(400,"Invalid JSON");
  }

  if (!body ||
      typeof body !== "object" ||
      Array.isArray(body)) {
    throw fail(400,"JSON object required");
  }

  return body;
}

// Deliberately fictional-only until production acceptance.
function requireFictional(body) {
  if (Object.hasOwn(body,"name") &&
      (
        typeof body.name !== "string" ||
        !/^Fictional\s+/i.test(body.name.trim())
      )) {
    throw fail(400,"Use a fictional staging name");
  }

  if (body.email &&
      (
        typeof body.email !== "string" ||
        !/@example\.test$/i.test(body.email.trim())
      )) {
    throw fail(400,"Use an example.test email");
  }

  if (body.phone) {
    throw fail(400,"Phone numbers disabled in staging");
  }
}

async function loadContact(crm,contactId,live=false) {
  const row = await crm.store.get(
    "contacts",contactId
  );

  if (!row) {
    throw fail(404,"Contact not found");
  }

  if (
    row.value.archivedAt ||
    (row.value.scope && row.value.scope !== crm.scope)
  ) {
    throw fail(409,"Contact requires staff review");
  }

  if (!live) requireFictional(row.value);

  return {
    contactId,
    name:row.value.name,
    email:row.value.email || "",
    phone:row.value.phone || "",
    provisional:row.value.provisional === true,
    version:row.version
  };
}

async function handleOwnerProspectRoute({
  req,res,pathname,crm,
  env={},verifyActor
}) {
  const collection =
    pathname === "/api/staff/prospects";

  const contactPath = pathname.match(
    /^\/api\/staff\/prospects\/(c_[a-f0-9]{40})$/
  );

  const engagementPath = pathname.match(
    /^\/api\/staff\/prospects\/by-engagement\/(e_[a-f0-9]{40})$/
  );

  const tourPath=pathname.match(
    /^\/api\/staff\/prospects\/by-engagement\/(e_[a-f0-9]{40})\/tours$/
  );

  const archivePath=pathname.match(
    /^\/api\/staff\/prospects\/by-engagement\/(e_[a-f0-9]{40})\/archive$/
  );

  const editEngagementPath=pathname.match(
    /^\/api\/staff\/prospects\/by-engagement\/(e_[a-f0-9]{40})\/edit$/
  );

  const deleteTestPath=pathname.match(
    /^\/api\/staff\/prospects\/by-engagement\/(e_[a-f0-9]{40})\/delete-test$/
  );

  const templatesPath=
    pathname==="/api/staff/prospects/templates";

  const catalogPath=
    pathname==="/api/staff/prospects/property-catalog";

  const personalizedPath=pathname.match(
    /^\/api\/staff\/prospects\/by-engagement\/(e_[a-f0-9]{40})\/personalized-link$/
  );

  const unitPath=pathname.match(
    /^\/api\/staff\/prospects\/by-engagement\/(e_[a-f0-9]{40})\/unit$/
  );

  const planningPath=pathname.match(
    /^\/api\/staff\/prospects\/by-engagement\/(e_[a-f0-9]{40})\/planning$/
  );

  const historyPath=pathname.match(
    /^\/api\/staff\/prospects\/by-engagement\/(e_[a-f0-9]{40})\/history$/
  );

  const progressPath=pathname.match(
    /^\/api\/staff\/prospects\/by-engagement\/(e_[a-f0-9]{40})\/progress$/
  );

  const appointmentReviewPath=pathname.match(
    /^\/api\/staff\/appointments\/(b_[a-f0-9]{40})\/review$/
  );

  const calendlyExceptionPath=pathname.match(
    /^\/api\/staff\/calendly-exceptions\/(ce_[a-f0-9]{40})$/
  );

  const appointmentAssociationPath=pathname.match(
    /^\/api\/staff\/appointments\/(b_[a-f0-9]{40})\/association$/
  );

  const appointmentActionPath=
    appointmentReviewPath ||
    calendlyExceptionPath ||
    appointmentAssociationPath;

  const combinedPath=templatesPath ||
    catalogPath || personalizedPath || unitPath;

  const identityPath=matchIdentityPath(pathname);

  const workloadPath=matchWorkloadPath(pathname);

  const archiveList=
    pathname==="/api/staff/prospects/archived";

  if (!collection && !contactPath &&
      !engagementPath && !tourPath &&
      !archivePath && !archiveList &&
      !editEngagementPath && !deleteTestPath &&
      !combinedPath &&
      !planningPath && !historyPath &&
      !progressPath &&
      !workloadPath &&
      !identityPath &&
      !appointmentActionPath) {
    return false;
  }

  if((planningPath || historyPath || progressPath) &&
     env.PHASE26_ANGULAR_STAFF_ENABLED!=="true"){
    reply(res,404,{error:"Not found"});
    return true;
  }

  if(combinedPath &&
     env.PHASE26_FGH_ENABLED!=="true"){
    reply(res,404,{error:"Not found"});
    return true;
  }

  const combinedReading=
    (templatesPath || catalogPath || unitPath) &&
    req.method==="GET";

  const combinedWriting=
    combinedPath && req.method==="POST";

  const live = liveOwnerProspectsEnabled(env);

  const expectedScope = live
    ? "rental-live"
    : "rental-staging";

  const expectedDatabase = live
    ? "rental-leads-prod"
    : "rental-email-staging";

  if (
    !ownerProspectsEnabled(env) ||
    crm?.scope !== expectedScope ||
    crm.store?.databaseId !== expectedDatabase ||
    typeof verifyActor !== "function"
  ) {
    reply(res,404,{error:"Not found"});
    return true;
  }

  if(identityPath &&
     !identityActionsEnabled(env)){
    reply(res,404,{error:"Not found"});
    return true;
  }

  if(workloadPath &&
     (!workloadActionsEnabled(env) ||
      !prospectArchiveEnabled(env))){
    reply(res,404,{error:"Not found"});
    return true;
  }

  if(appointmentActionPath &&
     !appointmentActionsEnabled(crm,env)){
    reply(res,404,{error:"Not found"});
    return true;
  }

  if(appointmentAssociationPath &&
     !associationActionsEnabled(crm,env)){
    reply(res,404,{error:"Not found"});
    return true;
  }

  if(tourPath && !manualToursEnabled(env)){
    reply(res,404,{error:"Not found"});
    return true;
  }

  if((archivePath || archiveList) &&
     !prospectArchiveEnabled(env)){
    reply(res,404,{error:"Not found"});
    return true;
  }

  if(editEngagementPath &&
     env.PHASE26_FULL_CONTACT_EDIT_ENABLED!=="true"){
    reply(res,404,{error:"Not found"});
    return true;
  }

  const engagementReading=
    editEngagementPath && req.method==="GET";

  const engagementWriting=
    editEngagementPath && req.method==="POST";

  if(deleteTestPath &&
     (
       !prospectArchiveEnabled(env) ||
       env.PHASE26_TEST_DELETION_ENABLED!=="true"
     )){
    reply(res,404,{error:"Not found"});
    return true;
  }

  const deleteReading=
    deleteTestPath && req.method==="GET";

  const deleteWriting=
    deleteTestPath && req.method==="POST";

  const identityReading=
    identityPath && req.method==="GET";

  const identityWriting=
    identityPath && req.method==="POST";

  const workloadReading=
    workloadPath && req.method==="GET";

  const workloadWriting=
    workloadPath && req.method==="POST";

  const archiveReading=
    archivePath && req.method==="GET";

  const archiveWriting=
    archivePath && req.method==="POST";

  const archiveListing=
    archiveList && req.method==="GET";

  const tourReading=tourPath && req.method==="GET";
  const tourWriting=tourPath && req.method==="POST";

  const planningReading=
    planningPath && req.method==="GET";

  const planningWriting=
    planningPath && req.method==="POST";

  const historyReading=
    historyPath && req.method==="GET";

  const progressReading=
    progressPath && req.method==="GET";

  const progressWriting=
    progressPath && req.method==="POST";

  const appointmentActionReading=
    appointmentActionPath &&
    req.method==="GET";

  const appointmentActionWriting=
    appointmentActionPath &&
    req.method==="POST";

  const creating = collection && req.method === "POST";
  const editing = contactPath && req.method === "POST";
  const reading = (contactPath || engagementPath) &&
    req.method === "GET";

  if (!creating && !editing && !reading &&
      !tourReading && !tourWriting &&
      !archiveReading && !archiveWriting &&
      !workloadReading && !workloadWriting &&
      !identityReading && !identityWriting &&
      !archiveListing &&
      !engagementReading && !engagementWriting &&
      !deleteReading && !deleteWriting &&
      !combinedReading && !combinedWriting &&
      !planningReading && !planningWriting &&
      !historyReading &&
      !progressReading && !progressWriting &&
      !appointmentActionReading &&
      !appointmentActionWriting) {
    reply(res,405,{error:"Method not allowed"});
    return true;
  }

  if (creating || editing ||
      tourWriting || archiveWriting ||
      engagementWriting || deleteWriting ||
      combinedWriting || planningWriting ||
      progressWriting ||
      workloadWriting || identityWriting ||
      appointmentActionWriting) {
    if (!env.PUBLIC_ORIGIN ||
        req.headers.origin !== env.PUBLIC_ORIGIN ||
        req.headers["sec-fetch-site"] === "cross-site") {
      reply(res,403,{error:"Origin not allowed"});
      return true;
    }

    if (!/^application\/json(?:\s*;\s*charset=utf-8)?\s*$/i
      .test(req.headers["content-type"] || "")) {
      reply(res,415,{error:"JSON request required"});
      return true;
    }
  }

  let actor;

  try {
    const assertion =
      req.headers["x-goog-iap-jwt-assertion"];

    if (typeof assertion !== "string" ||
        !assertion || assertion.length > 8192) {
      throw Error("Missing assertion");
    }

    actor = await verifyActor(assertion);

    if (
      typeof actor !== "string" ||
      !/^staff:accounts\.google\.com:[0-9]{6,30}$/
        .test(actor)
    ) {
      throw Error("Invalid verified identity");
    }
  } catch (_) {
    reply(res,403,{
      error:"Verified staff identity required"
    });

    return true;
  }

  try {
    if(appointmentActionPath){

      const id=appointmentActionPath[1];

      let result;

      if(appointmentAssociationPath){
        result=appointmentActionReading
          ?await inspectAssociation(
            crm,id,{actor}
          )
          :await requestAssociation(
            crm,id,await readBody(req),{actor}
          );
      }else if(appointmentReviewPath){
        result=appointmentActionReading
          ?await inspectAppointmentReview(
            crm,id,{actor}
          )
          :await confirmAppointmentPurpose(
            crm,id,await readBody(req),{actor}
          );
      }else{
        result=appointmentActionReading
          ?await inspectOwnerException(
            crm,id,{actor}
          )
          :await resolveOwnerException(
            crm,id,await readBody(req),{actor}
          );
      }

      reply(res,200,result);
      return true;
    }

    if(progressReading || progressWriting){

      if(env.PHASE26_FLEXIBLE_PROGRESS_ENABLED!=="true"){
        reply(res,404,{error:"Not found"});
        return true;
      }

      const id=progressPath[1];

      const result=progressReading
        ?await inspectProgress(crm,id,{actor})
        :await updateProgress(
          crm,id,await readBody(req),{actor}
        );

      reply(res,200,result);
      return true;
    }

    if(planningReading || planningWriting ||
       historyReading){

      const id=(planningPath || historyPath)[1];

      const row=await crm.store.get(
        "engagements",id
      );

      if(!row ||
         row.value.archivedAt ||
         row.value.domain!=="rental" ||
         (row.value.scope &&
          row.value.scope!==expectedScope)){
        throw fail(404,"Inquiry unavailable");
      }

      await loadContact(
        crm,row.value.contactId,live
      );

      const result=historyReading
        ?await inspectProspectHistory(crm,id,{actor})
        :planningReading
          ?await inspectPlanning(crm,id,{actor})
          :await savePlanning(
            crm,id,await readBody(req),{actor}
          );

      reply(res,200,result);
      return true;
    }

    if(combinedPath){
      let result;

      if(templatesPath){
        if(combinedReading){
          result={
            templates:await listCustomTemplates(
              crm,{actor}
            )
          };
        }else{
          const body=await readBody(req);

          result=body.action==="delete"
            ?await deleteCustomTemplate(
              crm,body,{actor}
            )
            :await saveCustomTemplate(
              crm,body,{actor}
            );
        }

      }else if(catalogPath){
        result=combinedReading
          ?await listCatalog(crm,{actor})
          :await saveCatalogRecord(
            crm,await readBody(req),{actor}
          );

      }else{
        const id=(personalizedPath || unitPath)[1];

        const row=await crm.store.get(
          "engagements",id
        );

        if(!row ||
           row.value.archivedAt ||
           row.value.domain!=="rental" ||
           (row.value.scope &&
            row.value.scope!==expectedScope)){
          throw fail(404,"Inquiry unavailable");
        }

        await loadContact(
          crm,row.value.contactId,live
        );

        if(personalizedPath){
          result=await createStaffProspectLink(
            crm,id,await readBody(req),{actor,env}
          );
        }else if(combinedReading){
          result={
            engagementId:id,
            propertyId:row.value.targetId,
            requestedOfferingId:
              row.value.requestedOfferingId || null,
            version:row.version
          };
        }else{
          result=await assignProspectUnit(
            crm,id,await readBody(req),{actor}
          );
        }
      }

      reply(res,200,result);
      return true;
    }

    if(deleteReading || deleteWriting){
      const id=deleteTestPath[1];

      const row=await crm.store.get(
        "engagements",id
      );

      if(!row){
        throw fail(404,"Inquiry not found");
      }

      await loadContact(
        crm,row.value.contactId,live
      );

      const result=deleteReading
        ?await previewPersistentDeletion(
          crm,id,{actor}
        )
        :await deletePersistentTestProspect(
          crm,id,await readBody(req),{actor}
        );

      reply(res,200,result);
      return true;
    }

    if(engagementReading || engagementWriting){
      const id=editEngagementPath[1];

      const row=await crm.store.get(
        "engagements",id
      );

      if(!row){
        throw fail(404,"Inquiry not found");
      }

      await loadContact(
        crm,row.value.contactId,live
      );

      const result=engagementReading
        ?await inspectEngagement(crm,id,{actor})
        :await editEngagement(
          crm,id,await readBody(req),{actor}
        );

      reply(res,200,result);
      return true;
    }

    if(archiveListing){
      const records=await listArchivedProspects(
        crm,{actor}
      );

      const visible=[];

      for(const record of records){
        const engagement=await crm.store.get(
          "engagements",record.engagementId
        );

        if(!engagement?.value.archivedAt){
          continue;
        }

        try{
          await loadContact(
            crm,engagement.value.contactId,live
          );

          visible.push(record);

        }catch(error){
          if(![400,404,409].includes(error.status)){
            throw error;
          }
        }
      }

      reply(res,200,{records:visible});
      return true;
    }

    if(identityReading || identityWriting){
      const id=identityPath.engagementId;

      const row=await crm.store.get(
        "engagements",id
      );

      if(!row ||
         row.value.archivedAt ||
         row.value.domain!=="rental" ||
         (row.value.scope &&
          row.value.scope!==expectedScope)){
        throw fail(404,"Engagement unavailable");
      }

      await loadContact(
        crm,row.value.contactId,live
      );

      const result=await executeIdentityAction({
        crm,
        env,
        contactId:row.value.contactId,
        method:req.method,
        actor,
        readBody:()=>readBody(req)
      });

      reply(res,200,result);
      return true;
    }

    if(workloadReading || workloadWriting){
      const id=workloadPath.engagementId;

      const row=await crm.store.get(
        "engagements",id
      );

      if(!row ||
         row.value.archivedAt ||
         row.value.domain!=="rental" ||
         (row.value.scope &&
          row.value.scope!==expectedScope)){
        throw fail(404,"Engagement unavailable");
      }

      await loadContact(
        crm,row.value.contactId,live
      );

      const result=await executeWorkloadAction({
        crm,
        env,
        path:workloadPath,
        method:req.method,
        actor,
        readBody:()=>readBody(req)
      });

      reply(res,200,result);
      return true;
    }

    if(archiveReading || archiveWriting){
      const engagementId=archivePath[1];

      const row=await crm.store.get(
        "engagements",engagementId
      );

      if(!row ||
         row.value.domain!=="rental" ||
         (row.value.scope &&
          row.value.scope!==expectedScope)){
        throw fail(404,"Engagement unavailable");
      }

      await loadContact(
        crm,row.value.contactId,live
      );

      const result=archiveReading
        ?await inspectArchive(
          crm,engagementId,{actor}
        )
        :await changeArchiveState(
          crm,engagementId,
          await readBody(req),
          {actor}
        );

      reply(res,200,result);
      return true;
    }

    if(tourReading || tourWriting){
      const engagementId=tourPath[1];

      const engagement=await crm.store.get(
        "engagements",engagementId
      );

      if(!engagement ||
         engagement.value.domain!=="rental" ||
         engagement.value.archivedAt ||
         (engagement.value.scope &&
          engagement.value.scope!==expectedScope)){
        throw fail(404,"Engagement unavailable");
      }

      // Reuse the existing live/staging contact guard.
      await loadContact(
        crm,engagement.value.contactId,live
      );

      const result=tourReading
        ?await listTours(
          crm,engagementId,{actor}
        )
        :await manageManualTour(
          crm,engagementId,
          await readBody(req),
          {actor}
        );

      reply(res,200,result);
      return true;
    }

    if (creating) {
      const body = await readBody(req);

      if (Object.keys(body).some(
        key => !creationFields.has(key)
      )) {
        throw fail(400,"Unexpected prospect field");
      }

      if (!live) requireFictional(body);

      const result = await createManualProspect(
        crm,body,{actor}
      );

      reply(
        res,
        result.engagementCreated ? 201 : 200,
        result
      );

      return true;
    }

    if (editing) {
      await loadContact(crm,contactPath[1],live);

      const body = await readBody(req);

      if (!live) requireFictional(body);

      // Initial production release permits name corrections
      // only. Recipient identities must remain unchanged.
      if (live &&
          env.PHASE26_FULL_CONTACT_EDIT_ENABLED!=="true" && (
        Object.hasOwn(body,"email") ||
        Object.hasOwn(body,"phone")
      )) {
        throw fail(
          409,
          "Email and phone editing is temporarily restricted"
        );
      }

      const result = await editContact(
        crm,contactPath[1],body,{actor}
      );

      reply(res,200,result);

      return true;
    }

    let contactId = contactPath?.[1];

    if (engagementPath) {
      const row = await crm.store.get(
        "engagements",engagementPath[1]
      );

      if (!row ||
          row.value.domain !== "rental" ||
          (row.value.scope &&
            row.value.scope !== expectedScope) ||
          row.value.archivedAt) {
        throw fail(404,"Engagement unavailable");
      }

      contactId = row.value.contactId;
    }

    reply(
      res,200,
      await loadContact(crm,contactId,live)
    );
  } catch (error) {
    const status = [400,403,404,405,409,413,415]
      .includes(error.status)
      ? error.status
      : 500;

    reply(res,status,{
      error:status === 500
        ? "Prospect operation unavailable"
        : error.message
    });
  }

  return true;
}

module.exports = {
  ownerProspectsEnabled,
  manualToursEnabled,
  prospectArchiveEnabled,
  handleOwnerProspectRoute
};
