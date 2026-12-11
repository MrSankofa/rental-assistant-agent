"use strict";
const {
  isDashboardDeferred,
  protectedDeferredTask
}=require("./prospectWorkloadPolicy");
const { summarizePipeline } = require("./staffInsights");
const {evaluatePossessionReadiness} = require("./possessionReadiness");

// Cloud Run IAM is the authentication boundary for both dedicated staff services.
// Never enable staff endpoints on a public prospect-facing service.
function stagingStaffEnabled(env) {
  return env.K_SERVICE === "rental-assistant-staff-staging" &&
    env.CRM_STAFF_ENABLED === "true" &&
    env.CRM_BACKEND === "firestore" &&
    env.CRM_DATABASE === "rental-email-staging" &&
    env.CRM_SCOPE === "rental-staging" &&
    env.GOOGLE_CLOUD_PROJECT === "altruistic-platform";
}

function liveStaffEnabled(env) {
  return env.K_SERVICE === "rental-assistant-staff-live" &&
    env.CRM_STAFF_ENABLED === "true" &&
    env.CRM_REAL_STAFF_ENABLED === "true" &&
    env.CRM_PUBLIC_INTAKE_ENABLED !== "true" &&
    env.CRM_REAL_INTAKE_ENABLED !== "true" &&
    env.CRM_STAGING_TEST_MODE !== "true" &&
    env.CRM_BACKEND === "firestore" &&
    env.CRM_DATABASE === "rental-leads-prod" &&
    env.CRM_SCOPE === "rental-live" &&
    env.GOOGLE_CLOUD_PROJECT === "altruistic-platform" &&
    env.CRM_DELIVERY_MODE !== "simulation" &&
    !env.FIRESTORE_EMULATOR_HOST;
}

function staffEnabled(env) {
  return stagingStaffEnabled(env) || liveStaffEnabled(env);
}

function legacyAdminEnabled(env) {
  // Old token-based admin APIs must never read or mutate live prospect records.
  return env.CRM_DATABASE !== "rental-leads-prod" &&
    env.CRM_SCOPE !== "rental-live" &&
    env.CRM_REAL_STAFF_ENABLED !== "true" &&
    env.CRM_REAL_INTAKE_ENABLED !== "true";
}

function summarizeDashboard(contacts, engagements, tasks, {deliveryMode="disabled", workspace="staging",actionsEnabled=false,now=new Date()}={}) {
  const byId = new Map(contacts.map(c => [c.id, c]));
  const archivedIds=new Set(
    engagements
      .filter(e=>e.archivedAt)
      .map(e=>e.id)
  );

  const protectedTaskIds=new Set(
    tasks.filter(protectedDeferredTask)
      .map(t=>t.engagementId)
  );

  const deferredIds=new Set(
    engagements.filter(e=>
      isDashboardDeferred(e,now) &&
      !e.activeTourBookingId &&
      !e.application &&
      !e.handoff &&
      !e.parallelMoveIn &&
      !protectedTaskIds.has(e.id)
    ).map(e=>e.id)
  );

  const allProspects = engagements
    .filter(e=>!archivedIds.has(e.id))
    .map(e => {
    const contact = byId.get(e.contactId);
    return {
      id:e.id, property:e.targetId, interest:e.interest||"", stage:e.stage,
      nextAction:e.nextAction||"", updatedAt:e.updatedAt, createdAt:e.createdAt,
      deferredUntil:e.deferredUntil||null,
      nextActionAt:e.nextActionAt||null,
      source:e.source||"",
      staffNotes:e.staffNotes||"",
      requestedOfferingId:e.requestedOfferingId||null,
      preferredMoveInDate:e.preferredMoveInDate||null,
      staffMilestoneDueAt:e.staffMilestoneDueAt||null,
      application:e.application||null,
      handoff:e.handoff||null,
      parallelMoveIn:e.parallelMoveIn||null,
      possessionReadiness:e.domain==="rental" ? evaluatePossessionReadiness(e) : null,
      contact:contact ? {name:contact.name,email:contact.email,phone:contact.phone,
        consent:contact.consent,preferredChannel:contact.preferredChannel} : null
    };
  }).sort((a,b)=>String(b.updatedAt||"").localeCompare(String(a.updatedAt||"")));

  const deferredProspects=allProspects
    .filter(e=>deferredIds.has(e.id));

  const pipeline=allProspects
    .filter(e=>!deferredIds.has(e.id));

  const unreviewed = pipeline.filter(e => e.stage === "CONTACT_CAPTURED");
  return {
    workspace,
    actionsEnabled:workspace==="live" && actionsEnabled===true,
    deliveryMode:workspace === "live" ? "disabled" : deliveryMode,
    attention: {
      newInquiryCount:unreviewed.length,
      newestInquiryAt:unreviewed.reduce(
        (latest,e)=>String(e.createdAt||"")>latest?String(e.createdAt):latest,""
      ) || null
    },
    pipeline,
    deferredProspects,
    overview:summarizePipeline(pipeline),
    tasks:tasks
      .filter(t=>
        !archivedIds.has(t.engagementId) &&
        !deferredIds.has(t.engagementId)
      )
      .map(t => ({
      id:t.id,engagementId:t.engagementId,status:t.status,
      summary:t.summary,dueAt:t.dueAt,draft:t.draft||"",
      draftOrigin:t.draftOrigin||"template",deliveryStatus:t.delivery?.status||"not-sent",
      approved:Boolean(t.approved),automatedDelivery:false,
      source:t.source||"",type:t.type||"",
      policyVersion:t.policyVersion||"",
      staffResolution:t.staffResolution||null
    }))
  };
}
module.exports={staffEnabled,stagingStaffEnabled,liveStaffEnabled,legacyAdminEnabled,summarizeDashboard};
