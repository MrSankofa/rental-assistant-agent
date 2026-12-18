"use strict";

const crypto=require("node:crypto");
const PizZip=require("pizzip");
const Docxtemplater=require("docxtemplater");

const {
  MemoryStore
}=require("./storage");

const {
  updateOffering
}=require("./rentalInventory");

const {
  defaultDearbornFinancialConfiguration
}=require("./rentalFinancialConfiguration");

const {
  LeaseTemplateVersionStore,
  APPROVALS:templateApprovals,
  identity
}=require("./leaseTemplateVersionStore");

const {
  LeaseOwnerDraftService
}=require("./leaseOwnerDraftService");

const {
  LeaseOwnerReviewWorkflow,
  DRAFTS
}=require("./leaseOwnerReviewWorkflow");

const {
  validateLeaseTemplate
}=require("./leaseTemplateValidation");

const ACTOR={
  actor:"staff:accounts.google.com:123456789",
  email:"owner@example.test"
};

const ENGAGEMENT={
  id:"e_fictional_managed_lease",
  targetId:"ziegler",
  domain:"rental",
  stage:"APPROVED",
  handoff:{
    decision:{
      status:"approved",
      reference:"FICTIONAL_DECISION_30"
    }
  }
};

function template({managed=true}={}){

  const tags=[
    "tenantName",
    "tenantPrevAddress",
    "tenantPhone",
    "tenantEmail",
    "rentAmount",
    "depositAmount",
    "totalAmount",
    "startDate",
    "endDate",
    ...(managed?[
      "firstMonthRentAmount",
      "approvedPetCount",
      "monthlyPetRentAmount",
      "firstMonthPetRentAmount",
      "regularMonthlyPaymentAmount",
      "firstMonthPaymentAmount"
    ]:[])
  ];

  const paragraphs=tags.map(key=>
    '<w:p><w:r><w:t>'+
    key+": &lt;&lt;"+key+"&gt;&gt;"+
    '</w:t></w:r></w:p>'
  ).join("");

  const padding=Array.from(
    {length:120},
    (_,index)=>crypto
      .createHash("sha256")
      .update("phase30-workflow-fixture-"+index)
      .digest("hex")
  ).join(" ");

  return new PizZip()
    .file(
      "[Content_Types].xml",
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'+
      '<Override PartName="/word/document.xml" '+
      'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'+
      '</Types>'
    )
    .file("_rels/.rels","<Relationships/>")
    .file(
      "word/document.xml",
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'+
      '<w:body>'+paragraphs+
      '<w:p><w:r><w:t>'+padding+
      '</w:t></w:r></w:p>'+
      '</w:body></w:document>'
    )
    .generate({
      type:"nodebuffer",
      compression:"STORE"
    });

}

function fields(overrides={}){

  return {
    managedFinancials:true,
    tenantName:"Fictional Applicant",
    tenantPrevAddress:"100 Example Street",
    tenantPhone:"3135550100",
    tenantEmail:"fictional@example.test",
    startDate:"2026-12-26",
    signingDate:"2026-12-23",
    approvedPetCount:"2",
    ...overrides
  };

}

function configuration(overrides={}){

  return {
    rentCents:155000,
    acceptingInquiries:true,
    moveInStatus:"future",
    availableFrom:"2026-12-26",
    acceptingTourRequests:true,
    acceptingApplications:false,
    listingUrl:null,
    confirmed:true,
    expectedVersion:null,

    financialConfiguration:
      defaultDearbornFinancialConfiguration(),

    ...overrides
  };

}

async function harness({
  managed=true,
  legalReview=true,
  approved=true,
  published=true,
  authorized=true
}={}){

  const store=new MemoryStore();

  const crm={
    scope:"rental-staging",
    store
  };

  const inventory=published
    ?await updateOffering(
      crm,
      "ziegler-home",
      configuration(),
      {actor:ACTOR.actor}
    )
    :null;

  const bytes=template({managed});

  const templateSha=crypto
    .createHash("sha256")
    .update(bytes)
    .digest("hex");

  const versions=new LeaseTemplateVersionStore(
    store,{
      authorizeActivation:async()=>true
    }
  );

  await versions.createVersion({
    propertyId:"ziegler",
    sha256:templateSha,

    storageReference:
      "lease-templates/ziegler/sha256/"+
      templateSha+".docx",

    size:bytes.length,
    uploadedBy:"FICTIONAL_OWNER_123"
  });

  if(approved){

    await store.create(
      templateApprovals,
      identity("ziegler",templateSha),
      {
        propertyId:"ziegler",
        sha256:templateSha,
        verified:true,

        ...(legalReview?{
          legalReviewReference:"FICTIONAL_LEGAL_REVIEW"
        }:{
          approvalBasis:"owner-attestation",
          ownerApprovedWithoutLegalReview:true
        }),

        ownerApprovalReference:
          "FICTIONAL_OWNER_APPROVAL",

        approvedBy:ACTOR.actor
      }
    );

    await versions.setActive({
      propertyId:"ziegler",
      sha256:templateSha,
      expectedRevision:null
    });

  }

  const templateObjects={
    get:jest.fn(async()=>bytes)
  };

  const saved=new Map();

  const objects={

    put:jest.fn(async({
      propertyId,document
    })=>{

      const sha256=crypto
        .createHash("sha256")
        .update(document)
        .digest("hex");

      saved.set(sha256,document);

      return {
        sha256,
        name:
          "lease-drafts/"+propertyId+
          "/sha256/"+sha256+".docx",
        size:document.length
      };
    }),

    get:jest.fn(async({sha256})=>
      saved.get(sha256)
    )

  };

  const verifyActor=async()=>ACTOR;

  const authorizeOwner=async()=>authorized;

  const preparer=new LeaseOwnerDraftService({
    crm,
    store,
    objects:templateObjects,
    verifyActor,
    authorizeOwner
  });

  const workflow=new LeaseOwnerReviewWorkflow({
    store,
    objects,
    preparer,
    verifyActor,
    authorizeOwner,
    loadEngagement:async()=>ENGAGEMENT
  });

  const request={
    propertyId:"ziegler",
    engagementId:ENGAGEMENT.id,
    fields:fields(),
    assertion:"fictional-signed-assertion"
  };

  return {
    crm,
    store,
    inventory,
    bytes,
    templateObjects,
    objects,
    workflow,
    request
  };

}

describe("Managed Dearborn owner lease workflow",()=>{

  test("recognizes managed template in existing registry validator",
    ()=>{

      const result=validateLeaseTemplate(
        template(),"ziegler"
      );

      expect(result.managedFinancials).toBe(true);

    }
  );

  test("prepares and persists an authoritative financial snapshot",
    async()=>{

      const h=await harness();

      const result=await h.workflow.prepare(
        h.request
      );

      const record=await h.store.get(
        DRAFTS,result.draftId
      );

      expect(record.value.financialSnapshot)
        .toMatchObject({
          inventoryVersion:h.inventory.version,
          monthlyBaseRentCents:155000,
          monthlyPetRentCents:20000,
          firstMonthBaseRentCents:30000,
          firstMonthPetRentCents:3871,
          signingCostCents:183871,
          paymentInitiated:false
        });

      expect(result.approved).toBe(false);
      expect(result.downloadAuthorized).toBe(false);

      expect(
        JSON.stringify(record.value)
      ).not.toContain("Fictional Applicant");

    }
  );

  test("renders actual document from authoritative financial terms",
    async()=>{

      const h=await harness();

      const result=await h.workflow.prepare(
        h.request
      );

      const preview=await h.workflow.preview({
        propertyId:"ziegler",
        sha256:result.sha256,
        assertion:h.request.assertion
      });

      const text=new Docxtemplater(
        new PizZip(preview.document)
      ).getFullText();

      expect(text).toContain("totalAmount: 1838.71");
      expect(text).toContain("rentAmount: 1550.00");
      expect(text).toContain("firstMonthRentAmount: 300.00");
      expect(text).toContain("firstMonthPetRentAmount: 38.71");

      expect(text).not.toMatch(/<<|>>/);

    }
  );

  test("updated prices affect new drafts without changing prior records",
    async()=>{

      const h=await harness();

      const first=await h.workflow.prepare(
        h.request
      );

      const historical=await h.store.get(
        DRAFTS,first.draftId
      );

      await updateOffering(
        h.crm,
        "ziegler-home",
        configuration({
          expectedVersion:h.inventory.version,
          rentCents:160000,

          financialConfiguration:{
            ...defaultDearbornFinancialConfiguration(),
            depositCents:140000,
            monthlyPetRentCents:12500
          }
        }),
        {actor:ACTOR.actor}
      );

      const second=await h.workflow.prepare(
        h.request
      );

      const updated=await h.store.get(
        DRAFTS,second.draftId
      );

      expect(second.sha256)
        .not.toBe(first.sha256);

      expect(
        updated.value.financialSnapshot.signingCostCents
      ).toBe(175807);

      expect(
        await h.store.get(DRAFTS,first.draftId)
      ).toEqual(historical);

    }
  );

  test("requires exact owner approval before signing download",
    async()=>{

      const h=await harness();

      const result=await h.workflow.prepare(
        h.request
      );

      const request={
        propertyId:"ziegler",
        sha256:result.sha256,
        assertion:h.request.assertion
      };

      await expect(
        h.workflow.download(request)
      ).rejects.toHaveProperty("status",403);

      await h.workflow.approve({
        ...request,
        expectedSha256:result.sha256,
        confirmed:true
      });

      const downloaded=await h.workflow.download(
        request
      );

      expect(
        crypto.createHash("sha256")
          .update(downloaded.document)
          .digest("hex")
      ).toBe(result.sha256);

    }
  );

  test("unpublished pricing prevents document generation",
    async()=>{

      const h=await harness({
        published:false
      });

      await expect(
        h.workflow.prepare(h.request)
      ).rejects.toHaveProperty("status",409);

      expect(h.objects.put)
        .not.toHaveBeenCalled();

    }
  );

  test("unapproved template prevents document generation",
    async()=>{

      const h=await harness({
        approved:false
      });

      await expect(
        h.workflow.prepare(h.request)
      ).rejects.toHaveProperty("status",409);

      expect(h.objects.put)
        .not.toHaveBeenCalled();

    }
  );

  test("managed template requires legal review evidence",
    async()=>{

      const h=await harness({
        legalReview:false
      });

      await expect(
        h.workflow.prepare(h.request)
      ).rejects.toHaveProperty("status",403);

      expect(h.objects.put)
        .not.toHaveBeenCalled();

    }
  );

  test("legacy template cannot render managed financial requests",
    async()=>{

      const h=await harness({
        managed:false
      });

      await expect(
        h.workflow.prepare(h.request)
      ).rejects.toHaveProperty("status",409);

      expect(h.objects.put)
        .not.toHaveBeenCalled();

    }
  );

  test("managed template rejects legacy manual financial submission",
    async()=>{

      const h=await harness();

      const manual={
        ...h.request.fields
      };

      delete manual.managedFinancials;
      delete manual.approvedPetCount;
      delete manual.signingDate;

      Object.assign(manual,{
        rentAmount:"1",
        depositAmount:"1",
        totalAmount:"2",
        endDate:"2027-12-25"
      });

      await expect(
        h.workflow.prepare({
          ...h.request,
          fields:manual
        })
      ).rejects.toHaveProperty("status",409);

    }
  );

  test("rejects unauthorized owner before document storage",
    async()=>{

      const h=await harness({
        authorized:false
      });

      await expect(
        h.workflow.prepare(h.request)
      ).rejects.toHaveProperty("status",403);

      expect(h.templateObjects.get)
        .not.toHaveBeenCalled();

      expect(h.objects.put)
        .not.toHaveBeenCalled();

    }
  );

  test("rejects request-supplied financial overrides",
    async()=>{

      const h=await harness();

      await expect(
        h.workflow.prepare({
          ...h.request,

          fields:{
            ...h.request.fields,
            rentAmount:"1"
          }
        })
      ).rejects.toHaveProperty("status",400);

      expect(h.objects.put)
        .not.toHaveBeenCalled();

    }
  );

});
