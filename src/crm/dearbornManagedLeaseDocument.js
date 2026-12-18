"use strict";

const crypto=require("node:crypto");
const PizZip=require("pizzip");
const Docxtemplater=require("docxtemplater");

const {
  managedLeaseFields
}=require("./dearbornManagedLeaseFields");

const {
  planLeaseReadiness
}=require("./leaseReadiness");

const APPLICANT_FIELDS=Object.freeze([
  "tenantName",
  "tenantPrevAddress",
  "tenantPhone",
  "tenantEmail"
]);

const FINANCIAL_FIELDS=Object.freeze([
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
]);

const REQUIRED=Object.freeze([
  ...APPLICANT_FIELDS,
  ...FINANCIAL_FIELDS
]);

const ALLOWED=new Set([
  ...REQUIRED,
  "signingDate",
  "leaseTermMonths"
]);

function fail(message,status=400){

  throw Object.assign(
    Error(message),{status}
  );

}

function readTemplate(buffer){

  if(
    !Buffer.isBuffer(buffer) ||
    buffer.length<1000 ||
    buffer.length>5000000
  ){
    fail("Invalid managed DOCX size");
  }

  let zip;

  try{

    zip=new PizZip(buffer);

  }catch{

    fail("Invalid managed DOCX package");

  }

  const names=Object.keys(zip.files);

  if(names.some(name=>
    /vbaProject|\.bin$|embeddings\//i.test(name)
  )){
    fail("Executable document content is prohibited");
  }

  const types=zip.file("[Content_Types].xml");
  const main=zip.file("word/document.xml");

  if(
    !types ||
    !main ||
    !zip.file("_rels/.rels") ||
    !types.asText().includes(
      "wordprocessingml.document.main+xml"
    )
  ){
    fail("Required DOCX components are missing");
  }

  let doc;

  try{

    doc=new Docxtemplater(zip,{
      delimiters:{
        start:"<<",
        end:">>"
      },

      parser(tag){

        return {
          get(values){

            if(!Object.hasOwn(values,tag)){
              fail(
                "Unknown managed lease field: "+tag
              );
            }

            return values[tag];
          }
        };

      },

      nullGetter(){
        fail("Missing managed lease value");
      }
    });

  }catch{

    fail("Unable to parse managed lease template");

  }

  return {zip,doc};

}

function validateManagedLeaseTemplate(buffer){

  const {zip,doc}=readTemplate(buffer);

  const text=doc.getFullText();

  if(/LEGAL\s+REVIEW\s+REQUIRED/i.test(text)){
    fail("Template requires legal review",409);
  }

  if(/holding\s*deposit/i.test(text)){
    fail("Holding deposit language is prohibited",409);
  }

  if(/>>\s*\.00/.test(text)){
    fail("Legacy decimal suffix is prohibited",409);
  }

  const placeholders=[
    ...new Set(
      [...text.matchAll(/<<([^<>]+)>>/g)]
        .map(match=>match[1])
    )
  ].sort();

  for(const field of REQUIRED){

    if(!placeholders.includes(field)){
      fail(
        "Missing managed template field: "+field
      );
    }
  }

  for(const field of placeholders){

    if(!ALLOWED.has(field)){
      fail(
        "Unsupported managed template field: "+field
      );
    }
  }

  // Managed fields belong to the main document.
  // Do not silently accept unreviewed fields elsewhere.

  for(const name of Object.keys(zip.files)){

    if(
      name==="word/document.xml" ||
      !/^word\/(?:header|footer|footnotes|endnotes|comments).*\.xml$/i
        .test(name)
    ){
      continue;
    }

    const part=zip.file(name);

    if(!part)continue;

    const xml=part.asText()
      .replace(/<[^>]+>/g,"")
      .replace(/&lt;/g,"<")
      .replace(/&gt;/g,">");

    if(/<<|>>/.test(xml)){
      fail(
        "Unreviewed secondary document placeholders"
      );
    }
  }

  return Object.freeze({
    managedFinancials:true,
    placeholders:Object.freeze(placeholders)
  });

}

function renderManagedLeaseDocument({
  engagement,
  applicantFields,
  financialSnapshot,
  templateBuffer,
  staffConfirmed,
  templateApproved
}={}){

  if(staffConfirmed!==true){
    fail("Explicit staff confirmation required",403);
  }

  if(templateApproved!==true){
    fail("Approved lease template required",403);
  }

  if(engagement?.targetId!=="ziegler"){
    fail("Managed Dearborn property required",409);
  }

  if(
    !applicantFields ||
    typeof applicantFields!=="object" ||
    Array.isArray(applicantFields) ||
    Object.keys(applicantFields).some(
      key=>!APPLICANT_FIELDS.includes(key)
    )
  ){
    fail("Invalid managed lease applicant fields");
  }

  // Reuse existing applicant and approval validation.
  // Financial fields are derived separately from the
  // server-generated snapshot, never from the client.

  const readiness=planLeaseReadiness({
    engagement,
    fields:applicantFields
  });

  if(readiness.missingApplicantFields.length){
    fail("Required applicant information missing",409);
  }

  const values={
    ...applicantFields,
    ...managedLeaseFields(financialSnapshot)
  };

  validateManagedLeaseTemplate(
    templateBuffer
  );

  const {doc}=readTemplate(
    templateBuffer
  );

  try{

    doc.render(values);

  }catch{

    fail("Managed lease document rendering failed");

  }

  const document=doc.toBuffer();

  const rendered=readTemplate(
    document
  ).doc.getFullText();

  if(/<<|>>/.test(rendered)){
    fail("Unresolved managed lease placeholder",409);
  }

  return {

    document,

    contentType:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",

    filename:
      "dearborn-heights-lease-draft.docx",

    status:"draft-not-sent",

    requiresOwnerApproval:true,

    sent:false,

    sha256:crypto
      .createHash("sha256")
      .update(document)
      .digest("hex"),

    financialSnapshot:Object.freeze({
      ...financialSnapshot
    })

  };

}

module.exports={
  validateManagedLeaseTemplate,
  renderManagedLeaseDocument
};
