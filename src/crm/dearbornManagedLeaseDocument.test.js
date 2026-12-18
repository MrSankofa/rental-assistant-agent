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
  prepareDearbornLeaseFinancials
}=require("./dearbornLeaseFinancialAuthority");

const {
  managedLeaseFields
}=require("./dearbornManagedLeaseFields");

const {
  validateManagedLeaseTemplate,
  renderManagedLeaseDocument
}=require("./dearbornManagedLeaseDocument");

const applicant={
  tenantName:"Fictional Applicant",
  tenantPrevAddress:"100 Example Street",
  tenantPhone:"3135550100",
  tenantEmail:"fictional@example.test"
};

const engagement={
  id:"e_fictional_phase30",
  targetId:"ziegler",
  domain:"rental",
  stage:"APPROVED",
  handoff:{
    decision:{
      status:"approved",
      reference:"FICTIONAL_DECISION"
    }
  }
};

const required=[
  "tenantName",
  "tenantPrevAddress",
  "tenantPhone",
  "tenantEmail",
  "rentAmount",
  "depositAmount",
  "totalAmount",
  "firstMonthRentAmount",
  "approvedPetCount",
  "monthlyPetRentAmount",
  "firstMonthPetRentAmount",
  "regularMonthlyPaymentAmount",
  "firstMonthPaymentAmount",
  "startDate",
  "endDate"
];

function template({
  omit=null,
  extra="",
  suffix=false
}={}){

  const paragraphs=required
    .filter(key=>key!==omit)
    .map(key=>
      '<w:p><w:r><w:t>'+
      key+": &lt;&lt;"+key+"&gt;&gt;"+
      (suffix && key==="rentAmount"?".00":"")+
      '</w:t></w:r></w:p>'
    ).join("");

  const padding=Array.from(
    {length:100},
    (_,index)=>crypto
      .createHash("sha256")
      .update("fictional-phase30-"+index)
      .digest("hex")
  ).join(" ");

  const xml=
    '<w:document xmlns:w="'+
    'http://schemas.openxmlformats.org/'+
    'wordprocessingml/2006/main">'+
    '<w:body>'+
    paragraphs+
    '<w:p><w:r><w:t>'+
    extra+
    '</w:t></w:r></w:p>'+
    '<w:p><w:r><w:t>'+
    padding+
    '</w:t></w:r></w:p>'+
    '</w:body></w:document>';

  return new PizZip()
    .file(
      "[Content_Types].xml",
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'+
      '<Override PartName="/word/document.xml" '+
      'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'+
      '</Types>'
    )
    .file("_rels/.rels","<Relationships/>")
    .file("word/document.xml",xml)
    .generate({
      type:"nodebuffer",
      compression:"STORE"
    });

}

async function snapshot({
  rentCents=155000,
  approvedPetCount=2
}={}){

  const crm={
    scope:"rental-staging",
    store:new MemoryStore()
  };

  await updateOffering(
    crm,"ziegler-home",{
      rentCents,
      acceptingInquiries:true,
      moveInStatus:"future",
      availableFrom:"2026-12-26",
      acceptingTourRequests:true,
      acceptingApplications:false,
      listingUrl:null,
      confirmed:true,
      expectedVersion:null,

      financialConfiguration:
        defaultDearbornFinancialConfiguration()

    },{
      actor:"staff:accounts.google.com:123456789012"
    }
  );

  return prepareDearbornLeaseFinancials(
    crm,{
      propertyId:"ziegler",
      offeringId:"ziegler-home",
      commencementDate:"2026-12-26",
      signingDate:"2026-12-23",
      approvedPetCount
    }
  );

}

function render(financialSnapshot,overrides={}){

  return renderManagedLeaseDocument({
    engagement,
    applicantFields:applicant,
    financialSnapshot,
    templateBuffer:template(),
    staffConfirmed:true,
    templateApproved:true,
    ...overrides
  });

}

describe("Managed Dearborn DOCX rendering",()=>{

  test("validates the complete managed template contract",()=>{

    const result=validateManagedLeaseTemplate(
      template()
    );

    expect(result.managedFinancials).toBe(true);

    expect(result.placeholders)
      .toEqual(expect.arrayContaining(required));

  });

  test.each(required)(
    "rejects missing required field %s",
    key=>{

      expect(()=>{
        validateManagedLeaseTemplate(
          template({omit:key})
        );
      }).toThrow();

    }
  );

  test("rejects legacy decimal suffixes",()=>{

    expect(()=>{
      validateManagedLeaseTemplate(
        template({suffix:true})
      );
    }).toThrow();

  });

  test("rejects holding deposit language",()=>{

    expect(()=>{
      validateManagedLeaseTemplate(
        template({extra:"Holding Deposit"})
      );
    }).toThrow();

  });

  test("rejects an unsupported placeholder",()=>{

    expect(()=>{
      validateManagedLeaseTemplate(
        template({
          extra:"&lt;&lt;unknownField&gt;&gt;"
        })
      );
    }).toThrow();

  });

  test("rejects a legal-review-required template",()=>{

    expect(()=>{
      validateManagedLeaseTemplate(
        template({
          extra:"LEGAL REVIEW REQUIRED"
        })
      );
    }).toThrow();

  });

  test("renders exact monthly and prorated financial amounts",
    async()=>{

      const financialSnapshot=await snapshot();

      const result=render(financialSnapshot);

      const text=new Docxtemplater(
        new PizZip(result.document)
      ).getFullText();

      expect(text).toContain("rentAmount: 1550.00");

      expect(text).toContain(
        "firstMonthRentAmount: 300.00"
      );

      expect(text).toContain(
        "firstMonthPetRentAmount: 38.71"
      );

      expect(text).toContain(
        "totalAmount: 1838.71"
      );

      expect(text).toContain(
        "regularMonthlyPaymentAmount: 1750.00"
      );

      expect(text).not.toMatch(/<<|>>/);

      expect(result.sent).toBe(false);

      expect(result.requiresOwnerApproval)
        .toBe(true);

      expect(result.financialSnapshot)
        .toEqual(financialSnapshot);

      expect(result.sha256).toMatch(
        /^[a-f0-9]{64}$/
      );

    }
  );

  test("supports decimal monthly rent",
    async()=>{

      const result=render(
        await snapshot({
          rentCents:159950
        })
      );

      const text=new Docxtemplater(
        new PizZip(result.document)
      ).getFullText();

      expect(text)
        .toContain("rentAmount: 1599.50");

      expect(text)
        .not.toContain("1599.50.00");

    }
  );

  test("supports leases without pets",
    async()=>{

      const result=render(
        await snapshot({approvedPetCount:0})
      );

      const text=new Docxtemplater(
        new PizZip(result.document)
      ).getFullText();

      expect(text).toContain("approvedPetCount: 0");
      expect(text).toContain("monthlyPetRentAmount: 0.00");
      expect(text).toContain("totalAmount: 1800.00");

    }
  );

  test("rejects caller-supplied financial overrides",
    async()=>{

      const financialSnapshot=await snapshot();

      expect(()=>render(
        financialSnapshot,{
          applicantFields:{
            ...applicant,
            rentAmount:"1"
          }
        }
      )).toThrow();

    }
  );

  test("rejects missing applicant information",
    async()=>{

      const financialSnapshot=await snapshot();

      expect(()=>render(
        financialSnapshot,{
          applicantFields:{
            ...applicant,
            tenantEmail:""
          }
        }
      )).toThrow();

    }
  );

  test("rejects an unapproved applicant",
    async()=>{

      const financialSnapshot=await snapshot();

      expect(()=>render(
        financialSnapshot,{
          engagement:{
            ...engagement,
            stage:"APPLIED"
          }
        }
      )).toThrow();

    }
  );

  test("rejects another property",
    async()=>{

      const financialSnapshot=await snapshot();

      expect(()=>render(
        financialSnapshot,{
          engagement:{
            ...engagement,
            targetId:"virginia"
          }
        }
      )).toThrow();

    }
  );

  test("requires explicit staff confirmation",
    async()=>{

      const financialSnapshot=await snapshot();

      expect(()=>render(
        financialSnapshot,{
          staffConfirmed:false
        }
      )).toThrow();

    }
  );

  test("requires approved template evidence",
    async()=>{

      const financialSnapshot=await snapshot();

      expect(()=>render(
        financialSnapshot,{
          templateApproved:false
        }
      )).toThrow();

    }
  );

  test("rejects an altered financial snapshot",
    async()=>{

      const financialSnapshot=await snapshot();

      expect(()=>render({
        ...financialSnapshot,
        signingCostCents:100
      })).toThrow();

    }
  );

});
