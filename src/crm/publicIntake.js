"use strict";

const {allowedPublicOrigin} =
  require("../http/publicOrigins");

const {stagingIntakeEnabled, validateFictionalIntake} = require("./stagingIntake");
const {realIntakeEnabled, validateRealRentalIntake} = require("./realIntake");
const {turnstileConfigured,verifyRealInquiry} = require("../http/turnstile");
const {offerStagingShowing}=require("./stagingShowingHandoff");
const {safeCalendlyLink}=require("./prospectJourney");

const {
  dearbornTourHandoff
}=require("./dearbornTourHandoff");
const {
  detroitSchedulingEnabled,
  detroitTourHandoff
}=require("./detroitTourHandoff");

const {
  detroitReconciliationEnabled,
  markDetroitTourOffered
}=require("./detroitTourLifecycle");

const crypto = require("crypto");
const {resolvePublicContactId} =
  require("./publicIdentityCompatibility");

// Called only after the real inquiry has passed validation,
// Turnstile verification, and durable CRM intake.
async function offerRealTour(crm, validated) {
  if (validated.interest !== "Tour inquiry" ||
      validated.targetId !== "ziegler" ||
      !validated.email ||
      crm.scope !== "rental-live") return false;

  const hash = value => crypto.createHash("sha256")
    .update(value).digest("hex").slice(0, 40);

  const contactId = await resolvePublicContactId(
    crm, validated
  );
  const engagementId = "e_" + hash(
    contactId + "|rental|ziegler"
  );

  const contact = await crm.store.get("contacts", contactId);
  const engagement = await crm.store.get(
    "engagements", engagementId
  );

  if (!contact || !engagement ||
      contact.value.email !== validated.email ||
      engagement.value.contactId !== contactId ||
      engagement.value.domain !== "rental" ||
      engagement.value.targetId !== "ziegler") {
    throw Object.assign(
      new Error("Tour handoff requires staff review"),
      {status: 503}
    );
  }

  // Never rewind an existing booking or later lifecycle stage.
  if (engagement.value.stage !== "CONTACT_CAPTURED") {
    return engagement.value.stage === "TOUR_OFFERED";
  }

  try {
    await crm.transition(
      engagementId,
      {stage: "TOUR_OFFERED"},
      "verified-intake"
    );
  } catch (error) {
    const current = await crm.history(engagementId);
    if (!["TOUR_OFFERED", "TOUR_SCHEDULED"].includes(
      current.stage
    )) throw error;
  }

  const current = await crm.history(engagementId);
  return current.stage === "TOUR_OFFERED";
}

const httpError=(status,message)=>Object.assign(new Error(message),{status});

function intakeStatus(env, crmConfigured) {
  const staging = stagingIntakeEnabled(env, crmConfigured);
  const real = !staging && realIntakeEnabled(env, crmConfigured) && turnstileConfigured(env);
  return {
    publicIntakeEnabled: staging || real,
    stagingTestMode: staging,
    realIntakeEnabled: real,
    privacyUrl: real ? env.CRM_PRIVACY_URL : null,
    turnstileSiteKey: real ? env.CRM_TURNSTILE_SITE_KEY : null,
    ...(real && detroitSchedulingEnabled(env)
      ? {detroitSchedulingEnabled:true}
      : {})
  };
}

// Browser-originated JSON only; no CORS allowance. This is a CSRF barrier,
// not bot protection, authentication, or a replacement for edge rate limits.
function requireIntakeRequest(headers, origin) {
  if (!headers || typeof headers.origin !== "string" ||
      headers.origin !== origin ||
      (headers["sec-fetch-site"] &&
        !["same-origin","none"].includes(headers["sec-fetch-site"])) ||
      !/^application\/json(?:\s*;\s*charset=utf-8)?\s*$/i.test(
        String(headers["content-type"] || "")
      )) throw httpError(403,"Inquiry submission not permitted");
}

async function acceptPublicInquiry({env, crm, headers, body, lookupProperty, verify=verifyRealInquiry}) {
  const status=intakeStatus(env,Boolean(crm));
  if (!status.publicIntakeEnabled) throw httpError(503,"Public intake not enabled");
  if (!allowedPublicOrigin(headers?.origin,env)) {
    throw httpError(403,"Inquiry submission not permitted");
  }
  requireIntakeRequest(headers,headers.origin);
  const validated=status.stagingTestMode
    ? validateFictionalIntake(body)
    : validateRealRentalIntake(body,lookupProperty);
  if (status.realIntakeEnabled) await verify({
    env,
    token:body.turnstileToken,
    requestOrigin:headers.origin
  });
  const receipt=await crm.intake(validated,{origin:"public",actor:"prospect"});
  if(!status.stagingTestMode) {
    if(status.realIntakeEnabled) {
      if(validated.targetId==="virginia" &&
         detroitSchedulingEnabled(env)){
        // Intake has already been durably recorded.
        // Calendly confirms the appointment; staff
        // reconciles Detroit bookings until webhook
        // automation is enabled.
        try{
          const nextSteps=await detroitTourHandoff({
            env,crm,validated
          });

          if(nextSteps){
            if(detroitReconciliationEnabled(env)){
              try{
                await markDetroitTourOffered({
                  env,crm,validated
                });
              }catch(error){
                // Preserve the durable inquiry and
                // usable scheduling link. Failed
                // lifecycle matching needs review.
                console.error(
                  "Detroit tour lifecycle requires review"
                );
              }
            }

            return {...receipt,nextSteps};
          }
        }catch(error){
          console.error("Detroit scheduling handoff unavailable");
        }

        return receipt;
      }

      // When managed inventory is enabled, the published
      // offering controls Dearborn tour handoffs.
      // Preserve durable intake even when scheduling is closed.
      if(
        validated.targetId==="ziegler" &&
        env.PHASE26_DYNAMIC_INVENTORY_ENABLED==="true"
      ){

        const nextSteps=await dearbornTourHandoff({
          crm,validated
        });

        if(!nextSteps)return receipt;

        try{

          const tourOffered=await offerRealTour(
            crm,validated
          );

          return tourOffered
            ?{...receipt,nextSteps}
            :receipt;

        }catch{

          console.error(
            "Dearborn tour handoff requires staff review"
          );

          return receipt;

        }
      }

      const tourOffered = await offerRealTour(crm,validated);

      if(tourOffered) {
        const result = lookupProperty("ziegler");
        const property = result?.found === true
          ? result.property : null;
        const showingUrl = safeCalendlyLink(property);

        if(showingUrl) {
          return {
            ...receipt,
            nextSteps: {
              propertyId: "ziegler",
              showingAvailable: true,
              showingUrl,
              bookingRecorded: false
            }
          };
        }
      }
    }
    return receipt;
  }
  // Only fictional private staging offers a tour automatically. Never expose CRM IDs.
  // Intake is already durable: a failed handoff must remain a staff-reviewed inquiry.
  try {
    const nextSteps=await offerStagingShowing(crm,validated,lookupProperty);
    return nextSteps ? {...receipt,nextSteps} : receipt;
  } catch (_) {
    return receipt;
  }
}

module.exports={intakeStatus,requireIntakeRequest,acceptPublicInquiry,offerRealTour};
