const http = require("http");
const fs = require("fs");
const path = require("path");
const {
  serveAngularStaffAsset
} = require("./src/http/angularStaffAssets");

const { requestPath } = require("./src/http/requestPath");
const {handleLeaseOwnerRoute} = require("./src/http/leaseOwnerRoutes");
const {enabled:leaseEnabled,makeWorkflow:makeLeaseWorkflow} = require("./src/crm/leaseStaffIntegration");
const { verifyIapIdentity } = require("./src/http/iapIdentity");
const {
  ownerProspectsEnabled,
  manualToursEnabled,
  prospectArchiveEnabled,
  handleOwnerProspectRoute
} = require("./src/http/ownerProspectRoutes");
const { handleCalendlyWebhook } = require("./src/http/calendlyWebhookRoute");
const { askAI } = require("./src/agent/openai");
const inventoryRoutes =
  require("./src/http/rentalInventoryRoutes");
const liveInventory =
  require("./src/agent/liveRentalInventory");
const { handleProspectSession, parseSessionCookie, hasSessionCookie, authorizedOrigin } = require("./src/http/prospectSessionRoutes");
const {
  getProspectContext,
  getProspectAuthorizationRows
}=require("./src/crm/prospectIdentity");

const {
  loadProspectMemory
}=require("./src/crm/prospectMemory");

const {
  loadProspectOperationalContext
}=require("./src/crm/prospectOperationalContext");

const {safeProspectContext} =
  require("./src/crm/prospectSafeContext");

const {handleProspectAuthRoute} =
  require("./src/http/prospectAuthRoutes");

const { loadConversation, appendConversation } = require("./src/crm/prospectConversation");


const { actionsEnabled, validateMilestone } = require("./src/crm/liveStaffActions");
const {recordParallelMilestone} = require("./src/crm/parallelMilestones");
const {buildPhase24ExceptionReport} = require("./src/crm/phase24ExceptionReport");
const {phase24Enabled,phase24Response,legacyStageBlocked} = require("./src/crm/phase24StaffGate");
const {recordTourOutcome} = require("./src/crm/tourOutcomeAutomation");
const {approveInvitationForReview} = require("./src/crm/applicationInvitation");
const {PROPERTIES,getApplicationLink,setApplicationLink}=require("./src/crm/propertyApplicationLinks");
const {prepareAwaitingInvitation}=require("./src/crm/awaitingApplicationLink");
const {enabled: stagingPropertyLinkAcceptanceEnabled}=require("./src/crm/stagingPropertyLinkAcceptance");
const { featureEnabled: reminderStaffEnabled, decideReminder } =
  require("./src/crm/staffReminderActions");
const { makeStore } = require("./src/crm/storage");
const { CRM } = require("./src/crm/workflows");
const { generateFollowupTasks } = require("./src/crm/followups");
const { planTourReminders } = require("./src/crm/tourReminderPlanner");
const { overlayReminderStatus } =
  require("./src/crm/reminderPresentation");
const { prepareDraft, editDraft, approveAndSend, deliveryMode } = require("./src/crm/messaging");
const { staffEnabled, liveStaffEnabled, legacyAdminEnabled, summarizeDashboard } = require("./src/crm/staff");
const {
  buildCalendlyDashboard
}=require("./src/crm/calendlyDashboard");

const {
  buildAppointmentWorkspace
}=require("./src/crm/appointmentWorkspace");

const {
  appointmentActionsEnabled,
  associationActionsEnabled
}=require("./src/crm/appointmentActionPolicy");

const {
  operationalBriefingEnabled,
  buildOperationalBriefing
}=require("./src/crm/landlordOperationalBriefing");




const { stagingIntakeEnabled, requireStagingOrigin, validateFictionalIntake } = require("./src/crm/stagingIntake");
const { stagingNextSteps } = require("./src/crm/prospectJourney");
const { getPropertyInformation } = require("./dist/agent/tools");
const { intakeStatus, acceptPublicInquiry } = require("./src/crm/publicIntake");
const crypto = require("crypto");
const {LocalAbuseGuard,peerIdentity} = require("./src/http/localAbuseGuard");
const crmStore = makeStore();
const crm = crmStore ? new CRM(crmStore, process.env.CRM_SCOPE || "rental-mvp") : null;
const crmPublicIntakeEnabled = stagingIntakeEnabled(process.env, Boolean(crm));
const privateStaffMode = Boolean(crm && staffEnabled(process.env));
const liveStaffMode = Boolean(crm && liveStaffEnabled(process.env));
const publicIntakeStatus = intakeStatus(process.env, Boolean(crm));
// The owner lease workflow is staging-only, off by default, and has no public route.
const leaseWorkflowEnabled = privateStaffMode && leaseEnabled(process.env, crm);
let leaseWorkflow = null;
if (leaseWorkflowEnabled) {
  // Storage SDK is loaded only for the explicitly enabled private staging service.
  const {Storage} = require("@google-cloud/storage");
  const bucket = new Storage({projectId:"altruistic-platform"})
    .bucket(process.env.LEASE_OWNER_BUCKET);
  leaseWorkflow = makeLeaseWorkflow({crm, env:process.env, bucket});
}
const allowedOrigin = process.env.PUBLIC_ORIGIN || "";
function staffAuthorized(req) {
  const secret = process.env.CRM_ADMIN_TOKEN;
  if (!secret || secret.length < 32) return false;
  const header = req.headers.authorization || "";
  const provided = header.startsWith("Bearer ") ? header.slice(7) : "";
  const a = Buffer.from(secret), b = Buffer.from(provided);
  return a.length === b.length && crypto.timingSafeEqual(a,b);
}
async function readJsonBody(req, res, limit = 10000) {
  let chunks = [], size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if(size > limit) {
      sendJson(res, 413, {error:"Request too large"});
      return null;
    }
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { sendJson(res,400,{error:"Invalid JSON"}); return null; }
}
function checkSameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // Non-browser clients require bearer token for staff API.
  if (!allowedOrigin) return false;
  return origin === allowedOrigin;
}

const PORT = process.env.PORT || 3000;

const intakeGuard = new LocalAbuseGuard({maxRequests:12,maxInFlight:4,maxTotal:200});
const chatGuard = new LocalAbuseGuard({maxRequests:30,maxInFlight:4,maxTotal:450});

function sendJson(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  const pathname = requestPath(req.url);

  if (await handleProspectAuthRoute({
    req,res,crm,env:process.env,pathname
  })) return;

  // Opt-in prospect authentication. Existing production requests remain unchanged.
  if (await handleProspectSession({req,res,crm,env:process.env,pathname})) return;

  // Calendly integration is staging-only and read-only at this phase.
  if (req.method === "POST" &&
      pathname === "/api/integrations/calendly/webhook") {
    const outcome = await handleCalendlyWebhook({
      req,
      crm,
      env: process.env
    });

    sendJson(res, outcome.statusCode, outcome.body);
    return;
  }

  // Health check for Cloud Run.
  if (req.method === "GET" && (pathname === "/healthz" || pathname === "/health")) {
    sendJson(res, 200, {
      status: "ok"
    });

    return;
  }

  // Dedicated public social sharing image.
  if (req.method === "GET" &&
      pathname === "/assets/brand/og-rental-assistant.jpg") {
    const imagePath = path.join(
      __dirname,"public","assets","brand",
      "og-rental-assistant.jpg"
    );

    fs.readFile(imagePath,(error,image)=>{
      if(error){
        sendJson(res,404,{error:"Image not found"});
        return;
      }

      res.writeHead(200,{
        "Content-Type":"image/jpeg",
        "Content-Length":image.length,
        "Cache-Control":"public, max-age=3600",
        "X-Content-Type-Options":"nosniff"
      });

      res.end(image);
    });

    return;
  }

  // Serve the shared Sankofa brand logo.
  if (
    req.method === "GET" &&
    pathname === "/assets/brand/logo-mark-64.png"
  ) {
    const logoPath = path.join(
      __dirname,
      "public",
      "assets",
      "brand",
      "logo-mark-64.png"
    );

    fs.readFile(logoPath, (error, image) => {
      if (error) {
        sendJson(res, 404, { error: "Logo not found" });
        return;
      }

      res.writeHead(200, {
        "Content-Type": "image/png",
        "Cache-Control": "public, max-age=3600",
        "X-Content-Type-Options": "nosniff"
      });

      res.end(image);
    });

    return;
  }

  // Serve vetted, read-only conversation suggestions; never user-provided HTML.
  if (req.method === "GET" && pathname === "/assets/suggested-questions.js") {
    res.writeHead(200, {
      "Content-Type": "application/javascript; charset=utf-8",
      "Cache-Control": "public, max-age=300",
      "X-Content-Type-Options": "nosniff"
    });
    fs.createReadStream(path.join(__dirname, "src", "ui", "suggestedQuestions.js")).pipe(res);
    return;
  }

  // Public rental assistant page.
  if (req.method === "GET" && pathname === "/") {
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    });

    fs.createReadStream(
      path.join(__dirname, "public", "index.html")
    ).pipe(res);

    return;
  }


  // Angular staff workspace. Disabled unless explicitly enabled.
  // Uses the same private Cloud Run boundary as the existing CRM.
  if (serveAngularStaffAsset({
    req,
    res,
    pathname,
    root:path.join(__dirname,"public","staff-v3"),
    privateStaffMode:!!privateStaffMode,
    enabled:process.env.PHASE26_ANGULAR_STAFF_ENABLED==="true"
  })) return;

  // Dedicated, IAM-private Cloud Run staff service. Never available on chat or production services.
  if (pathname === "/staff" || pathname.startsWith("/api/staff/")) {
    if (!privateStaffMode) { sendJson(res, 404, {error:"Not found"}); return; }
    if (req.method === "GET" && pathname === "/staff") {
      res.writeHead(200, {"Content-Type":"text/html; charset=utf-8",
        "Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});
      fs.createReadStream(path.join(__dirname,"public","staff.html")).pipe(res);
      return;
    }
    if (req.method === "GET" &&
        pathname === "/api/staff/message-templates.js") {
      res.writeHead(200,{
        "Content-Type":"application/javascript; charset=utf-8",
        "Cache-Control":"private, no-store",
        "X-Content-Type-Options":"nosniff"
      });
      fs.createReadStream(
        path.join(__dirname,"public","staff-message-templates.js")
      ).pipe(res);
      return;
    }
    if (req.method === "GET" && pathname === "/api/staff/identity") {
      if (!liveStaffMode) {
        sendJson(res,404,{error:"Not found"});
        return;
      }

      try {
        const staff=await verifyIapIdentity(
          req.headers["x-goog-iap-jwt-assertion"],
          {allowedEmails:process.env.CRM_STAFF_ALLOWED_EMAILS}
        );

        sendJson(res,200,{
          verified:true,
          email:staff.email
        });
      } catch (_) {
        sendJson(res,403,{
          verified:false,
          error:"Verified staff identity required"
        });
      }
      return;
    }
    if (
      pathname === "/api/staff/prospects" ||
      pathname.startsWith("/api/staff/prospects/") ||
      pathname.startsWith("/api/staff/appointments/") ||
      pathname.startsWith("/api/staff/calendly-exceptions/")
    ) {
      if (await handleOwnerProspectRoute({
        req,res,pathname,crm,
        env:process.env,
        verifyActor:async assertion => {
          const staff = await verifyIapIdentity(
            assertion,{
              allowedEmails:process.env.CRM_STAFF_ALLOWED_EMAILS,
              audience:liveStaffMode
                ? "/projects/951837038410/locations/us-east5/services/rental-assistant-staff-live"
                : "/projects/951837038410/locations/us-east5/services/rental-assistant-staff-staging"
            }
          );
          return staff.actor;
        }
      })) return;

      sendJson(res,404,{error:"Not found"});
      return;
    }
    if (pathname === "/api/staff/rental-inventory" ||
        pathname.startsWith("/api/staff/rental-inventory/")) {
      if (await inventoryRoutes.handleRentalInventoryRoute({
        req,res,pathname,crm,env:process.env,
        verifyActor:async assertion=>{
          const staff=await verifyIapIdentity(assertion,{
            allowedEmails:process.env.CRM_STAFF_ALLOWED_EMAILS,
            audience:liveStaffMode
              ? "/projects/951837038410/locations/us-east5/services/rental-assistant-staff-live"
              : "/projects/951837038410/locations/us-east5/services/rental-assistant-staff-staging"
          });

          return staff.actor;
        }
      })) return;

      sendJson(res,404,{error:"Not found"});
      return;
    }
    if (pathname.startsWith("/api/staff/leases/")) {
      if (await handleLeaseOwnerRoute({req,res,pathname,
        workflow:leaseWorkflow,enabled:leaseWorkflowEnabled})) return;
      sendJson(res,404,{error:"Not found"});return;
    }
    if (req.method === "GET" && pathname === "/api/staff/dashboard") {
      try {
        const contacts = await crm.listContacts();
        const engagements = await crm.listEngagements();
        const tasks = await crm.listTasks();
        const dashboard = summarizeDashboard(
          contacts, engagements, tasks,
          {deliveryMode:deliveryMode(process.env),workspace:liveStaffMode?"live":"staging",actionsEnabled:liveStaffMode&&actionsEnabled(process.env)});
        dashboard.ownerProspectsEnabled =
          ownerProspectsEnabled(process.env);

        dashboard.angularStaffEnabled =
          process.env.PHASE26_ANGULAR_STAFF_ENABLED==="true";

        dashboard.planningEnabled =
          dashboard.angularStaffEnabled &&
          dashboard.ownerProspectsEnabled;

        dashboard.flexibleProgressEnabled =
          dashboard.angularStaffEnabled &&
          dashboard.ownerProspectsEnabled &&
          process.env.PHASE26_FLEXIBLE_PROGRESS_ENABLED==="true";



        dashboard.calendlyReconciliation =
          await buildCalendlyDashboard(crm,{
            env:process.env
          });

        dashboard.appointmentWorkspace =
          await buildAppointmentWorkspace(crm,{
            env:process.env
          });

        dashboard.appointmentActionsEnabled =
          dashboard.ownerProspectsEnabled===true &&
          appointmentActionsEnabled(
            crm,process.env
          );

        dashboard.associationActionsEnabled =
          dashboard.appointmentActionsEnabled===true &&
          associationActionsEnabled(
            crm,process.env
          );

        dashboard.operationalBriefing=null;

        if(operationalBriefingEnabled(crm,process.env)){
          try{
            dashboard.operationalBriefing=
              buildOperationalBriefing(dashboard);
          }catch(_){
            // A briefing failure must not disable the CRM.
            dashboard.operationalBriefing=null;
          }
        }



        dashboard.contactIdentitiesEnabled =
          dashboard.ownerProspectsEnabled === true &&
          require("./src/http/contactIdentityRoutes")
            .identityActionsEnabled(process.env);

        dashboard.workloadActionsEnabled =
          dashboard.ownerProspectsEnabled === true &&
          require("./src/http/prospectWorkloadRoutes")
            .workloadActionsEnabled(process.env) &&
          prospectArchiveEnabled(process.env);

        dashboard.manualToursEnabled =
          manualToursEnabled(process.env);

        dashboard.prospectArchiveEnabled =
          prospectArchiveEnabled(process.env);

        dashboard.fullContactEditEnabled =
          dashboard.ownerProspectsEnabled===true &&
          process.env.PHASE26_FULL_CONTACT_EDIT_ENABLED==="true";

        dashboard.combinedFGHEnabled =
          dashboard.ownerProspectsEnabled===true &&
          process.env.PHASE26_FGH_ENABLED==="true";

        dashboard.personalizedLinksEnabled =
          dashboard.combinedFGHEnabled &&
          process.env.PHASE26_PERSONALIZED_LINKS_ENABLED==="true";

        dashboard.rentalInventoryEnabled =
          inventoryRoutes.enabled(process.env,crm);
        dashboard.leaseOwnerWorkflowEnabled = leaseWorkflowEnabled;
        dashboard.phase24Enabled = liveStaffMode && phase24Enabled(process.env);
        if (dashboard.phase24Enabled) {
          try {
            dashboard.phase24Exceptions = await buildPhase24ExceptionReport({
              store:crm.store,
              engagements,
              scope:crm.scope
            });
            if (engagements.length >= 200) {
              dashboard.phase24Exceptions.coverage = "partial";
              dashboard.phase24Exceptions.requiresStaffReview = true;
            }
          } catch (_) {
            dashboard.phase24Exceptions = {
              coverage:"unavailable",
              requiresStaffReview:true,
              issues:[],
              issueCount:null
            };
          }
        }
        dashboard.reminderStaffActionsEnabled =
          liveStaffMode && reminderStaffEnabled(process.env);
        dashboard.outcomeActionsEnabled = liveStaffMode &&
          actionsEnabled(process.env) &&
          process.env.PHASE22_TOUR_OUTCOMES_ENABLED === "true";
        dashboard.applicationInvitationApprovalEnabled = liveStaffMode &&
          actionsEnabled(process.env) &&
          process.env.PHASE22_APPLICATION_INVITATIONS_ENABLED === "true";
        dashboard.propertyApplicationLinksEnabled = (liveStaffMode &&
          actionsEnabled(process.env) &&
          process.env.PHASE22_PROPERTY_APPLICATION_LINKS_ENABLED === "true") ||
          stagingPropertyLinkAcceptanceEnabled(process.env);
        dashboard.propertyApplicationLinks = dashboard.propertyApplicationLinksEnabled
          ? await Promise.all(Object.keys(PROPERTIES).map(id=>getApplicationLink(crm,id)))
          : [];
        dashboard.outcomeBookings = dashboard.outcomeActionsEnabled
          ? (await crm.store.list("bookings",200)).filter(b =>
              b.provider === "calendly" &&
              b.status === "scheduled" &&
              b.crmSyncStatus === "completed" &&
              Number.isFinite(Date.parse(b.endsAt)) &&
              Date.parse(b.endsAt) <= Date.now()
            ).map(b => ({id:b.id,engagementId:b.engagementId,
              startsAt:b.startsAt,endsAt:b.endsAt})) : [];
        dashboard.reminders = liveStaffMode
          ? overlayReminderStatus(
              planTourReminders(
                engagements, await crm.store.list("bookings"),
                {now:new Date()}
              ),
              tasks
            )
          : [];
        sendJson(res,200,dashboard);
      } catch(e) { sendJson(res,500,{error:"Unable to load staff dashboard"}); }
      return;
    }
    // Live actions remain disabled unless explicitly released on the private service.
    if (liveStaffMode) {
      const propertyLinkPath = pathname.match(
        /^\/api\/staff\/properties\/(ziegler|virginia)\/application-link$/
      );
      const propertyLinkRequest = Boolean(propertyLinkPath &&
        actionsEnabled(process.env) &&
        process.env.PHASE22_PROPERTY_APPLICATION_LINKS_ENABLED === "true");
      const prepareLinkPath = pathname.match(
        /^\/api\/staff\/tasks\/(to_[a-f0-9]{40})\/prepare-application-link$/
      );
      const prepareLinkRequest = Boolean(prepareLinkPath &&
        actionsEnabled(process.env) &&
        process.env.PHASE22_PROPERTY_APPLICATION_LINKS_ENABLED === "true");
      const invitationPath = pathname.match(
        /^\/api\/staff\/tasks\/(to_[a-f0-9]{40})\/approve-application-invitation$/
      );
      const invitationRequest = Boolean(invitationPath &&
        actionsEnabled(process.env) &&
        process.env.PHASE22_APPLICATION_INVITATIONS_ENABLED === "true");
      const outcomePath = pathname.match(
        /^\/api\/staff\/bookings\/([a-zA-Z0-9_-]{8,120})\/outcome$/
      );
      const outcomeRequest = Boolean(outcomePath &&
        actionsEnabled(process.env) &&
        process.env.PHASE22_TOUR_OUTCOMES_ENABLED === "true");
      const reminderPath = pathname.match(
        /^\/api\/staff\/reminders\/(tr_[0-9a-f]{40})\/decision$/
      );
      const stagePath = pathname.match(
        /^\/api\/staff\/engagements\/([a-zA-Z0-9_-]+)\/stage$/
      );
      const reminderRequest = Boolean(
        reminderPath && reminderStaffEnabled(process.env)
      );
      const parallelPath = pathname.match(
        /^\/api\/staff\/engagements\/([a-zA-Z0-9_-]{8,120})\/parallel-milestones$/
      );
      const parallelRequest = Boolean(
        parallelPath && phase24Enabled(process.env)
      );
      const milestoneRequest = Boolean(
        stagePath && actionsEnabled(process.env)
      );
      if (req.method !== "POST" ||
          (!reminderRequest && !milestoneRequest && !outcomeRequest && !invitationRequest && !propertyLinkRequest && !prepareLinkRequest && !parallelRequest)) {
        sendJson(res,403,{error:"Live staff actions disabled"});
        return;
      }

      // Require an actual same-origin browser request. Cloud Run IAM
      // remains the authentication perimeter, not a browser cookie.
      const origin=req.headers.origin||"";
      const host=req.headers.host||"";
      if (!host.endsWith(".run.app") ||
          !origin || origin !== "https://"+host) {
        sendJson(res,403,{error:"Origin not allowed"});
        return;
      }

      let verifiedStaff;
      try {
        verifiedStaff=await verifyIapIdentity(
          req.headers["x-goog-iap-jwt-assertion"],
          {allowedEmails:process.env.CRM_STAFF_ALLOWED_EMAILS}
        );
      } catch {
        sendJson(res,403,{error:"Verified staff identity required"});
        return;
      }

      const body=await readJsonBody(req,res,4096);
      if (!body) return;

      try {
        if (propertyLinkRequest) {
          const result=await setApplicationLink(crm,propertyLinkPath[1],body,
            {env:process.env,actor:verifiedStaff.actor});
          sendJson(res,200,result);
          return;
        }
        if (prepareLinkRequest) {
          const result=await prepareAwaitingInvitation(crm,prepareLinkPath[1],
            {env:process.env,actor:verifiedStaff.actor,confirmed:body.confirmed});
          sendJson(res,200,result);
          return;
        }
        if (invitationRequest) {
          const result=await approveInvitationForReview(
            crm,invitationPath[1],
            {env:process.env,actor:verifiedStaff.actor,confirmed:body.confirmed}
          );
          sendJson(res,200,result);
          return;
        }
        if (outcomeRequest) {
          const result=await recordTourOutcome(crm,
            {...body,bookingId:outcomePath[1]},
            {env:process.env,actor:verifiedStaff.actor});
          sendJson(res,200,result);
          return;
        }
        if (reminderRequest) {
          const result=await decideReminder(
            crm,reminderPath[1],body,verifiedStaff.actor
          );
          sendJson(res,200,result);
          return;
        }

        if (parallelRequest) {
          const result=await recordParallelMilestone(
            crm,parallelPath[1],body,verifiedStaff.actor
          );
          sendJson(res,200,phase24Response(result));
          return;
        }

        if (legacyStageBlocked(body.stage,process.env)) {
          sendJson(res,409,{
            error:"Use the Phase 24 parallel leasing workflow"
          });
          return;
        }
        const current=await crm.history(stagePath[1]);
        const milestone=validateMilestone(current,body);
        const result=await crm.transition(
          stagePath[1],milestone,verifiedStaff.actor
        );
        sendJson(res,200,{
          id:result.id,stage:result.stage,
          updatedAt:result.updatedAt
        });
      } catch(error) {
        sendJson(res,error.status||500,{
          error:error.status?error.message:"Staff update unavailable"
        });
      }
      return;
    }
    // Mutating actions require an explicit same-origin request and no proxy-based bearer bypass.
    // Cloud Run IAM is the authentication perimeter of this private staff service.
    if (req.method === "POST" && !requireStagingOrigin(req.headers.origin,allowedOrigin)) {
      sendJson(res,403,{error:"Origin not allowed"});return;
    }
    // Isolated staging property-link acceptance only. Existing origin guard
    // above must execute first. Cloud Run invoker IAM stays enabled.
    const stagingLinkPath=pathname.match(
      /^\/api\/staff\/properties\/(ziegler|virginia)\/application-link$/
    );
    if (req.method === "POST" && stagingLinkPath &&
        stagingPropertyLinkAcceptanceEnabled(process.env)) {
      const body=await readJsonBody(req,res,4096);
      if (!body) return;
      try {
        const result=await setApplicationLink(crm,stagingLinkPath[1],body,{
          env:process.env,
          // Fixed synthetic actor, never a claim of verified human identity.
          actor:"staff:accounts.google.com:999999999999"
        });
        sendJson(res,200,result);
      } catch(error) {
        sendJson(res,error.status||500,{
          error:error.status?error.message:"Staging property link update unavailable"
        });
      }
      return;
    }
    if (req.method === "POST" && pathname === "/api/staff/followups/run") {
      try { sendJson(res,200,await generateFollowupTasks(crm)); }
      catch(e) {sendJson(res,500,{error:"Follow-up generation unavailable"});}
      return;
    }
    const stagePath=pathname.match(/^\/api\/staff\/engagements\/([a-zA-Z0-9_-]+)\/stage$/);
    if (req.method === "POST" && stagePath) {
      const data=await readJsonBody(req,res,4096);
      if(!data)return;
      if(!["TOUR_OFFERED","TOUR_SCHEDULED"].includes(data.stage)) {
        sendJson(res,403,{error:"This milestone requires a separate staff review workflow"});return;
      }
      try { sendJson(res,200,await crm.transition(stagePath[1],{
        stage:data.stage,nextAction:data.nextAction||""
      },"staff")); }
      catch(e) {sendJson(res,e.status||500,{error:e.status?e.message:"Unable to update stage"});}
      return;
    }
    const draftPath=pathname.match(/^\/api\/staff\/tasks\/([a-zA-Z0-9_-]+)\/(generate-draft|edit-draft|send-approved)$/);
    if(req.method==="POST" && draftPath) {
      try {
        let result;
        if(draftPath[2]==="generate-draft")result=await prepareDraft(crm,draftPath[1]);
        else if(draftPath[2]==="edit-draft") {
          const body=await readJsonBody(req,res,4096);if(!body)return;
          result=await editDraft(crm,draftPath[1],body.draft);
        } else result=await approveAndSend(crm,draftPath[1]);
        sendJson(res,200,result);
      }catch(e){sendJson(res,e.status||500,{error:e.status?e.message:"Message workflow unavailable"});}
      return;
    }
    const taskPath=pathname.match(/^\/api\/staff\/tasks\/([a-zA-Z0-9_-]+)\/(approve|complete|cancel)$/);
    if (req.method === "POST" && taskPath) {
      try { sendJson(res,200,await crm.actTask(taskPath[1],taskPath[2])); }
      catch(e) {sendJson(res,e.status||500,{error:e.status?e.message:"Task update unavailable"});}
      return;
    }
    sendJson(res,404,{error:"Not found"});return;
  }

  // Publicly readable only when explicitly in fictional staging; never creates a booking.
  if (req.method === "GET" && pathname === "/api/crm/staging-next-steps") {
    if (!publicIntakeStatus.publicIntakeEnabled) { sendJson(res,404,{error:"Not found"}); return; }
    sendJson(res,200,stagingNextSteps("ziegler",getPropertyInformation));
    return;
  }

  if (req.method === "GET" && pathname === "/api/crm/status") {
    sendJson(res, 200, publicIntakeStatus);
    return;
  }

  // The CRM is disabled unless explicitly configured. This preserves existing chat behavior.
  if (pathname === "/api/crm/intake" && req.method === "POST") {
    if(!publicIntakeStatus.publicIntakeEnabled) {sendJson(res,503,{error:"Public intake not enabled"});return;}
    if(!intakeGuard.allow(peerIdentity(req))) {sendJson(res,429,{error:"Rate limited"});return;}
    if(!intakeGuard.enter()) {sendJson(res,429,{error:"Service busy"});return;}
    try {
      const data=await readJsonBody(req,res,4096); if(!data) return;
      sendJson(res,202,await acceptPublicInquiry({
        env:process.env,crm,headers:req.headers,body:data,lookupProperty:getPropertyInformation
      }));
    } catch(error) {
      sendJson(res,error.status || 500,{error:error.status?error.message:"CRM unavailable"});
    } finally {intakeGuard.leave();}
    return;
  }
  if(pathname.startsWith("/api/crm/admin/")) {
    if(!legacyAdminEnabled(process.env)) {sendJson(res,404,{error:"Not found"});return;}
    if(!crm) {sendJson(res,503,{error:"CRM not configured"});return;}
    if(!staffAuthorized(req)) {sendJson(res,401,{error:"Unauthorized"});return;}
    if(!checkSameOrigin(req)) {sendJson(res,403,{error:"Origin not allowed"});return;}
    const url = new URL(req.url, "http://localhost");
    try {
      if(req.method==="GET" && url.pathname==="/api/crm/admin/engagements"){
        sendJson(res,200,{engagements:await crm.listEngagements()});return;
      }
      if(req.method==="GET" && url.pathname==="/api/crm/admin/contacts"){
        sendJson(res,200,{contacts:await crm.listContacts()});return;
      }
      if(req.method==="GET" && url.pathname==="/api/crm/admin/tasks"){
        sendJson(res,200,{tasks:await crm.listTasks()});return;
      }
      if(req.method==="POST" && url.pathname==="/api/crm/admin/intake"){
        const body=await readJsonBody(req,res,4096);if(!body)return;
        sendJson(res,201,await crm.intake(body,{actor:"staff",origin:"staff"}));return;
      }
      const stage=url.pathname.match(/^\/api\/crm\/admin\/engagements\/([a-zA-Z0-9_-]+)\/stage$/);
      if(req.method==="POST"&&stage){
        const body=await readJsonBody(req,res,4096);if(!body)return;
        sendJson(res,200,await crm.transition(stage[1],body));return;
      }
      if(req.method==="POST"&&url.pathname==="/api/crm/admin/tasks"){
        const body=await readJsonBody(req,res,4096);if(!body)return;
        sendJson(res,201,await crm.createTask(body));return;
      }
      const task=url.pathname.match(/^\/api\/crm\/admin\/tasks\/([a-zA-Z0-9_-]+)\/(approve|complete|cancel)$/);
      if(req.method==="POST"&&task){
        sendJson(res,200,await crm.actTask(task[1],task[2]));return;
      }
    } catch(error) {
      sendJson(res,error.status||500,{error:error.status?error.message:"CRM unavailable"});return;
    }
    sendJson(res,404,{error:"Not found"});return;
  }

  if (req.method === "POST" && pathname === "/api/chat") {
    if (!chatGuard.allow(peerIdentity(req))) {
      sendJson(res, 429, {
        error:
          "Too many messages. Please wait a few minutes and try again."
      });

      return;
    }

    if (!chatGuard.enter()) {sendJson(res,429,{error:"Service busy"});return;}
    let body = "";

    try {
      for await (const chunk of req) {
        body += chunk.toString();

        if (Buffer.byteLength(body) > 10000) {
          sendJson(res, 413, {
            error: "Request too large"
          });

          return;
        }
      }

      const data = JSON.parse(body);

      if (
        typeof data.message !== "string" ||
        !data.message.trim() ||
        data.message.length > 2000
      ) {
        sendJson(res, 400, {
          error: "Invalid message"
        });

        return;
      }

      const previousResponseId =
        typeof data.previousResponseId === "string" &&
        data.previousResponseId.length <= 200
          ? data.previousResponseId
          : null;

      // Only a verified cookie may activate persisted personalized context.
      // Browser-supplied contact IDs or previousResponseId are never trusted.
      let verifiedProspect = null;
      let verifiedEngagementRow = null;
      let history = null;
      let authorizationRows = null;
      let loadedMemory = null;
      let operationalContext = null;

      const intelligenceEnabled =
        process.env.PHASE28_AGENT_INTELLIGENCE_ENABLED==="true" &&
        process.env.PHASE28_SAFE_PROSPECT_CONTEXT_ENABLED==="true" &&
        process.env.PROSPECT_SESSION_ENABLED==="true" &&
        (
          (
            process.env.K_SERVICE==="rental-assistant-staging" &&
            crm?.scope==="rental-staging" &&
            crm.store.databaseId==="rental-email-staging"
          ) ||
          (
            process.env.K_SERVICE==="rental-assistant-live-candidate" &&
            crm?.scope==="rental-live" &&
            crm.store.databaseId==="rental-leads-prod" &&
            process.env.PHASE28_AGENT_INTELLIGENCE_LIVE_ENABLED==="true"
          )
        ) &&
        process.env.CRM_BACKEND==="firestore" &&
        process.env.GOOGLE_CLOUD_PROJECT==="altruistic-platform" &&
        process.env.CRM_SCOPE===crm?.scope &&
        process.env.CRM_DATABASE===crm?.store?.databaseId &&
        process.env.CRM_STAFF_ENABLED!=="true" &&
        process.env.CRM_REAL_STAFF_ENABLED!=="true" &&
        !process.env.FIRESTORE_EMULATOR_HOST;
      if (crm && process.env.PROSPECT_SESSION_ENABLED === "true" &&
          hasSessionCookie(req.headers.cookie,process.env)) {
        if (!authorizedOrigin(req.headers,process.env.PUBLIC_ORIGIN,process.env)) {
          sendJson(res,403,{error:"Request not permitted"});return;
        }
        const sessionToken = parseSessionCookie(req.headers.cookie,process.env);
        if (!sessionToken) {sendJson(res,401,{error:"Session expired"});return;}
        try {
          verifiedProspect=await getProspectContext(
            crm.store,sessionToken
          );

          authorizationRows=
            await getProspectAuthorizationRows(
              crm.store,sessionToken
            );

          verifiedEngagementRow=
            authorizationRows.engagementRow;

          if(verifiedEngagementRow.value.id!==
               verifiedProspect.engagementId ||
             verifiedEngagementRow.value.targetId!==
               verifiedProspect.propertyId ||
             verifiedEngagementRow.value.stage!==
               verifiedProspect.stage ||
             authorizationRows.contactRow.value.name!==
               verifiedProspect.prospectName){

            sendJson(res,409,{
              error:"Your rental status changed. Please try again."
            });
            return;

          }

          history=await loadConversation(
            crm.store,
            verifiedProspect.engagementId,
            {authorizationRows}
          );

          if(intelligenceEnabled){

            loadedMemory=await loadProspectMemory(
              crm.store,
              verifiedEngagementRow.value,
              {
                contact:authorizationRows.contactRow.value
              }
            );

            operationalContext=
              await loadProspectOperationalContext(
                crm.store,
                verifiedEngagementRow.value
              );

          }
        } catch (error) {
          sendJson(res,error.status === 403 ? 403 : 401,
            {error:"Session unavailable"});return;
        }
      }

      const currentInventory =
        liveInventory.enabled(process.env,crm)
          ? await liveInventory.readAgentInventory(crm)
          : null;

      const result = await askAI(
        data.message.trim(),
        verifiedProspect ? null : previousResponseId,
        { followUpFormAvailable: publicIntakeStatus.publicIntakeEnabled,
          guidedShowingFormAvailable: publicIntakeStatus.stagingTestMode,
          verifiedProspect:
            verifiedProspect &&
            process.env.PHASE28_SAFE_PROSPECT_CONTEXT_ENABLED==="true"
              ?safeProspectContext(verifiedProspect)
              :verifiedProspect,
          priorTurns:history?.turns || [],
          currentInventory,
          intelligenceEnabled:Boolean(
            intelligenceEnabled && verifiedProspect
          ),
          prospectMemory:loadedMemory?.facts || {},
          operationalContext:operationalContext
            ?{
              appointment:
                operationalContext.appointment
            }
            :null }
      );

      if (verifiedProspect) {
        await appendConversation(crm.store,verifiedProspect.engagementId,
          history.version,[
            {role:"user",content:data.message.trim()},
            {role:"assistant",content:result.answer}
          ],{
            engagementRow:verifiedEngagementRow,
            loadedMemory,
            authorizationRows,
            bookingRow:operationalContext?.bookingRow || null,
            absentBookingId:
              operationalContext?.absentBookingId || null
          });
        // Do not return a provider response ID for an authenticated session.
        sendJson(res,200,{answer:result.answer,propertyId:verifiedProspect.propertyId});
        return;
      }
      sendJson(res, 200, result);

    } catch (error) {
      console.error("Chat error:", error.message);

      sendJson(res, 500, {
        error: "Unable to process your message."
      });
    } finally {chatGuard.leave();}

    return;
  }

  sendJson(res, 404, {
    error: "Not found"
  });
});

if (require.main === module) {
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`Rental Assistant running on port ${PORT}`);
  });
}

module.exports = {server};
