"use strict";

const {LeaseTemplateVersionStore, identity, APPROVALS} = require("./leaseTemplateVersionStore");
const {validateLeaseTemplate} = require("./leaseTemplateValidation");
const {renderLeaseDocument} = require("./leaseDocument");
const PizZip = require("pizzip");
const Docxtemplater = require("docxtemplater");

const {
  parseManagedLeaseRequest
}=require("./managedLeaseRequest");

const {
  prepareDearbornLeaseFinancials
}=require("./dearbornLeaseFinancialAuthority");

const {
  renderManagedLeaseDocument
}=require("./dearbornManagedLeaseDocument");

function fail(message, status = 400) {
  throw Object.assign(new Error(message), {status});
}

function trustedActor(actor) {
  if (!actor || typeof actor.actor !== "string" ||
      !/^staff:accounts\.google\.com:[0-9]{6,30}$/.test(actor.actor) ||
      typeof actor.email !== "string" || !actor.email) {
    fail("Verified staff identity required", 403);
  }
  return actor;
}

/**
 * Internal-only Phase 23M draft preparation boundary.
 * No HTTP route, template upload, activation, signing, or dispatch occurs here.
 * `verifyActor` and `authorizeOwner` MUST be server-configured trusted callbacks.
 * Returned DOCX bytes are sensitive and must never be logged or cached publicly.
 */
class LeaseOwnerDraftService {
  constructor({store, objects, verifyActor, authorizeOwner, crm=null}) {
    if (!store || ["get", "create", "replace"].some(k => typeof store[k] !== "function") ||
        !objects || typeof objects.get !== "function" ||
        typeof verifyActor !== "function" ||
        typeof authorizeOwner !== "function") {
      fail("Trusted owner draft dependencies required");
    }
    this.store = store;
    this.crm = crm;
    this.versions = new LeaseTemplateVersionStore(store);
    this.objects = objects;
    this.verifyActor = verifyActor;
    this.authorizeOwner = authorizeOwner;
  }

  async prepare({engagement, fields, assertion}) {
    // Fail before any sensitive read when no verified staff/owner authority.
    const actor = trustedActor(await this.verifyActor(assertion));
    const propertyId = engagement && engagement.targetId;
    if (!["ziegler", "virginia"].includes(propertyId) ||
        await this.authorizeOwner({actor, propertyId}) !== true) {
      fail("Owner draft access forbidden", 403);
    }

    // A valid lease applicant decision is separate from template approval.
    if (!engagement || engagement.domain !== "rental" ||
        engagement.stage !== "APPROVED" ||
        engagement.handoff?.decision?.status !== "approved" ||
        !engagement.handoff.decision.reference) {
      fail("Recorded landlord approval required", 409);
    }

    const guarantorFields = ["guarantorName", "guarantorRelationship", "guarantorAddress",
      "guarantorPhone", "guarantorEmail"];
    const hasGuarantor = propertyId === "virginia" &&
      guarantorFields.some(key => typeof fields?.[key] === "string" && fields[key].trim());
    const variant = hasGuarantor ? "guarantor" : "standard";
    const pointer = await this.versions.getActive(propertyId, variant);
    if (!pointer.sha256) fail("Approved active template required", 409);
    const version = await this.versions.getVersion(propertyId, pointer.sha256);
    if (!version) fail("Active template metadata unavailable", 409);

    const approvalRow = await this.store.get(APPROVALS, identity(propertyId, pointer.sha256));
    const approval = approvalRow && approvalRow.value;
    if (!approval || approval.verified !== true ||
        approval.propertyId !== propertyId || approval.sha256 !== pointer.sha256 ||
        !(
          (typeof approval.legalReviewReference === "string" && !!approval.legalReviewReference) ||
          (approval.approvalBasis === "owner-attestation" &&
            approval.ownerApprovedWithoutLegalReview === true)
        ) ||
        typeof approval.ownerApprovalReference !== "string" || !approval.ownerApprovalReference ||
        typeof approval.approvedBy !== "string" || !approval.approvedBy.startsWith("staff:accounts.google.com:")) {
      fail("Verified template approval evidence required", 403);
    }

    const templateBuffer = await this.objects.get({propertyId, sha256: pointer.sha256});
    const validation = validateLeaseTemplate(templateBuffer, propertyId);

    const managedRequested=
      fields?.managedFinancials===true;

    const managedTemplate=
      validation.managedFinancials===true;

    if(managedRequested!==managedTemplate){
      fail(
        "Lease request does not match the active template format",
        409
      );
    }

    if(managedRequested){

      if(propertyId!=="ziegler" || !this.crm){
        fail("Managed lease preparation unavailable",409);
      }

      if(
        typeof approval.legalReviewReference!=="string" ||
        !approval.legalReviewReference.trim()
      ){
        fail("Managed template legal review required",403);
      }

      const {
        applicantFields,
        financialRequest
      }=parseManagedLeaseRequest(fields);

      const financialSnapshot=
        await prepareDearbornLeaseFinancials(
          this.crm,
          financialRequest
        );

      const rendered=renderManagedLeaseDocument({
        engagement,
        applicantFields,
        financialSnapshot,
        templateBuffer,
        staffConfirmed:true,
        templateApproved:true
      });

      return {
        ...rendered,
        engagementId:engagement.id,
        propertyId,
        templateSha256:pointer.sha256,
        templateRevision:pointer.revision,
        approvedTemplateEvidence:{
          legalReviewReference:
            approval.legalReviewReference,
          approvalBasis:
            approval.approvalBasis || "legal-review",
          ownerApprovalReference:
            approval.ownerApprovalReference
        },
        draftApproved:false,
        downloadAuthorized:false
      };

    }
    if (propertyId === "virginia") {
      const tags = new Set(validation.placeholders);
      const templateHasGuarantor = guarantorFields.every(key => tags.has(key));
      const templateHasNone = guarantorFields.every(key => !tags.has(key));
      if (hasGuarantor ? !templateHasGuarantor : !templateHasNone) {
        fail("Active Detroit template does not match guarantor selection", 409);
      }
      const contents = new Docxtemplater(new PizZip(templateBuffer)).getFullText();
      // For the standard version, exclude the complete legal addendum, not just its fields.
      if (!hasGuarantor && /Guarantor Addendum|Guaranty of Tenant Obligations/i.test(contents)) {
        fail("No-guarantor template still contains a guaranty addendum", 409);
      }
    }
    if (validation.needsLegalReview ||
        validation.placeholders.some(tag => /^holdingDeposit/i.test(tag)) ||
        /holding\s*deposit/i.test(new Docxtemplater(new PizZip(templateBuffer)).getFullText())) {
      fail("No-holding approved lease template required", 409);
    }

    // Approval flag is derived here from persisted evidence, never request input.
    const rendered = renderLeaseDocument({
      engagement, fields, templateBuffer,
      staffConfirmed: true,
      templateApproved: true
    });
    return {
      ...rendered,
      engagementId: engagement.id,
      propertyId,
      templateSha256: pointer.sha256,
      templateRevision: pointer.revision,
      approvedTemplateEvidence: {
        legalReviewReference: approval.legalReviewReference || null,
        approvalBasis: approval.approvalBasis || "legacy-legal-review",
        ownerApprovalReference: approval.ownerApprovalReference
      },
      // Download approval of this exact draft is a separate future step.
      draftApproved: false,
      downloadAuthorized: false
    };
  }
}

module.exports = {LeaseOwnerDraftService};
