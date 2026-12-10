"use strict";

const {CRM}=require("./workflows");

const {
  MemoryStore,
  StoreConflict
}=require("./storage");

const {
  identityId,
  resolveIdentity
}=require("./contactIdentityRegistry");

const {
  resolvePublicContactId
}=require("./publicIdentityCompatibility");

const {
  createManualProspect
}=require("./manualProspects");

const {
  inspectContactIdentities
}=require("./alternateContactIdentities");

const {
  legacyContactId,
  releasedIdentityContactId
}=require("./canonicalIdentityRelease");

const {
  correctPrimaryIdentity
}=require("./primaryIdentityCorrection");

const actor="staff:accounts.google.com:123456789";

const now=new Date(
  "2026-12-09T20:35:00Z"
);

const original="incorrect@example.test";
const corrected="correct@example.test";

async function fixture({
  scope="rental-staging",
  type="email",
  value=original
}={}){
  const crm=new CRM(
    new MemoryStore(),scope
  );

  const contactId=legacyContactId(
    scope,{type,value}
  );

  const engagementId="e_"+"a".repeat(40);

  await crm.store.create(
    "contacts",contactId,{
      id:contactId,
      scope,
      name:"Fictional Original Prospect",
      email:type==="email"?value:"",
      phone:type==="phone"?value:"",
      identityEpoch:"original-epoch",
      preferredChannel:
        type==="email"?"email":"sms",
      consent:{
        recording:true,
        email:type==="email",
        sms:type==="phone"
      }
    }
  );

  await crm.store.create(
    "engagements",engagementId,{
      id:engagementId,
      contactId,
      scope,
      domain:"rental",
      targetId:"virginia",
      stage:"CONTACT_CAPTURED",
      history:[{
        stage:"CONTACT_CAPTURED",
        actor
      }]
    }
  );

  async function change(
    replacement=corrected,
    overrides={}
  ){
    const inspection=
      await inspectContactIdentities(
        crm,contactId,{actor}
      );

    const primary=inspection.identities
      .find(record=>
        record.primary &&
        record.type===type
      );

    return correctPrimaryIdentity(
      crm,contactId,{
        action:"correct",
        identityId:primary.id,
        value:replacement,
        expectedVersion:inspection.version,
        confirmed:true,
        reason:"Correct fictional primary identity",
        ...overrides
      },{actor,now}
    );
  }

  return {
    crm,
    contactId,
    engagementId,
    change
  };
}

test("corrects primary email without changing contact ID",async()=>{
  const f=await fixture();

  const result=await f.change();

  const row=await f.crm.store.get(
    "contacts",f.contactId
  );

  expect(result.contactId)
    .toBe(f.contactId);

  expect(row.value.id)
    .toBe(f.contactId);

  expect(row.value.email)
    .toBe(corrected);
});

test("preserves complete rental engagement",async()=>{
  const f=await fixture();

  const before=await f.crm.store.get(
    "engagements",f.engagementId
  );

  await f.change();

  expect(await f.crm.store.get(
    "engagements",f.engagementId
  )).toEqual(before);
});

test("rotates authentication identity epoch",async()=>{
  const f=await fixture();

  await f.change();

  const contact=(await f.crm.store.get(
    "contacts",f.contactId
  )).value;

  expect(contact.identityEpoch)
    .not.toBe("original-epoch");
});

test("resets email consent and preferred channel",async()=>{
  const f=await fixture();

  await f.change();

  const contact=(await f.crm.store.get(
    "contacts",f.contactId
  )).value;

  expect(contact.consent.email).toBe(false);
  expect(contact.consent.recording).toBe(true);

  expect(contact.preferredChannel)
    .toBe("none");
});

test("removes erroneous email from identity inventory",async()=>{
  const f=await fixture();

  await f.change();

  const inspection=await inspectContactIdentities(
    f.crm,f.contactId,{actor}
  );

  expect(inspection.identities.some(
    record=>record.value===original
  )).toBe(false);

  expect(inspection.identities)
    .toContainEqual(expect.objectContaining({
      value:corrected,
      primary:true
    }));
});

test("corrected email resolves to original contact",async()=>{
  const f=await fixture();

  await f.change();

  expect(await resolveIdentity(
    f.crm,{
      type:"email",
      value:corrected
    }
  )).toMatchObject({
    contactId:f.contactId
  });
});

test("released incorrect email no longer resolves to original contact",async()=>{
  const f=await fixture();

  await f.change();

  expect(await resolveIdentity(
    f.crm,{
      type:"email",
      value:original
    }
  )).toBeNull();
});

test("public intake allocates separate ID for released email",async()=>{
  const f=await fixture();

  await f.change();

  const allocation=await resolvePublicContactId(
    f.crm,{
      email:original,
      phone:""
    }
  );

  expect(allocation).toBe(
    releasedIdentityContactId(
      f.crm.scope,{
        type:"email",
        value:original
      }
    )
  );

  expect(allocation)
    .not.toBe(f.contactId);
});

test("legitimate public inquiry creates an independent contact",async()=>{
  const f=await fixture();

  await f.change();

  await f.crm.intake({
    name:"Fictional Legitimate Owner",
    email:original,
    phone:"",
    preferredChannel:"none",
    domain:"rental",
    targetId:"virginia",
    source:"website",
    interest:"Tour inquiry",
    consent:{
      recording:true,
      email:false,
      sms:false
    }
  });

  const owner=await resolveIdentity(
    f.crm,{
      type:"email",
      value:original
    }
  );

  expect(owner.contactId)
    .not.toBe(f.contactId);

  const contact=await f.crm.store.get(
    "contacts",owner.contactId
  );

  expect(contact.value.name)
    .toBe("Fictional Legitimate Owner");

  expect((await f.crm.store.get(
    "contacts",f.contactId
  )).value.email).toBe(corrected);
});

test("repeated public intake does not create duplicates",async()=>{
  const f=await fixture();

  await f.change();

  const inquiry={
    name:"Fictional Legitimate Owner",
    email:original,
    preferredChannel:"none",
    domain:"rental",
    targetId:"virginia",
    source:"website",
    interest:"Tour inquiry",
    consent:{recording:true}
  };

  await f.crm.intake(inquiry);
  await f.crm.intake(inquiry);

  expect(await f.crm.store.list(
    "contacts"
  )).toHaveLength(2);
});

test("manual prospect creation supports released email",async()=>{
  const f=await fixture();

  await f.change();

  const result=await createManualProspect(
    f.crm,{
      name:"Fictional Separate Prospect",
      email:original,
      phone:"",
      source:"Zillow",
      externalReference:"",
      targetId:"virginia",
      interest:"Tour inquiry",
      notes:"",
      recordingConfirmed:true
    },{actor}
  );

  expect(result.contactId)
    .not.toBe(f.contactId);

  expect(result.contactCreated)
    .toBe(true);
});

test("corrects a primary phone and resets SMS consent",async()=>{
  const f=await fixture({
    type:"phone",
    value:"3135550100"
  });

  await f.change("3135550101");

  const contact=(await f.crm.store.get(
    "contacts",f.contactId
  )).value;

  expect(contact.phone)
    .toBe("+13135550101");

  expect(contact.consent.sms)
    .toBe(false);

  expect(contact.preferredChannel)
    .toBe("none");
});

test("rejects replacement owned by another contact",async()=>{
  const f=await fixture();

  const id=legacyContactId(
    f.crm.scope,{
      type:"email",
      value:corrected
    }
  );

  await f.crm.store.create(
    "contacts",id,{
      id,
      email:corrected,
      scope:f.crm.scope
    }
  );

  await expect(f.change())
    .rejects.toHaveProperty("status",409);
});

test("rejects stale contact version",async()=>{
  const f=await fixture();

  await expect(f.change(corrected,{
    expectedVersion:"stale"
  })).rejects.toHaveProperty("status",409);
});

test("atomic conflict preserves original primary information",async()=>{
  const f=await fixture();

  const before=await f.crm.store.get(
    "contacts",f.contactId
  );

  f.crm.store.commit=async()=>{
    throw new StoreConflict();
  };

  await expect(f.change())
    .rejects.toHaveProperty("status",409);

  expect(await f.crm.store.get(
    "contacts",f.contactId
  )).toEqual(before);
});

test("active appointment requires coordinated review",async()=>{
  const f=await fixture();

  await f.crm.store.create(
    "bookings","fictional-booking",{
      id:"fictional-booking",
      engagementId:f.engagementId,
      status:"scheduled"
    }
  );

  await expect(f.change())
    .rejects.toHaveProperty("status",409);
});

test("unresolved delivery blocks primary correction",async()=>{
  const f=await fixture();

  await f.crm.store.create(
    "tasks","fictional-delivery",{
      id:"fictional-delivery",
      engagementId:f.engagementId,
      status:"delivery-reserved",
      delivery:{status:"reserved"}
    }
  );

  await expect(f.change())
    .rejects.toHaveProperty("status",409);
});

test("production correction remains disabled",async()=>{
  const f=await fixture({
    scope:"rental-live"
  });

  await expect(f.change())
    .rejects.toHaveProperty("status",409);
});

test("unexpected legacy mismatch remains blocked",async()=>{
  const f=await fixture();

  const row=await f.crm.store.get(
    "contacts",f.contactId
  );

  await f.crm.store.replace(
    "contacts",f.contactId,{
      ...row.value,
      email:corrected
    },row.version
  );

  await expect(resolveIdentity(
    f.crm,{
      type:"email",
      value:original
    }
  )).rejects.toHaveProperty("status",409);
});

const {
  identitySuspended,
  suspendPrimaryIdentity
}=require("./contactIdentitySuspension");

async function suspendForCorrection(
  f,type="email"
){
  const row=await f.crm.store.get(
    "contacts",f.contactId
  );

  return suspendPrimaryIdentity(
    f.crm,f.contactId,{
      type,
      expectedVersion:row.version,
      confirmed:true,
      reason:"Fictional incorrect identity review"
    },{actor,now}
  );
}

test("correcting suspended email clears obsolete suspension",async()=>{
  const f=await fixture();

  await suspendForCorrection(f);

  await f.change();

  const contact=(await f.crm.store.get(
    "contacts",f.contactId
  )).value;

  expect(contact.email).toBe(corrected);

  expect(identitySuspended(
    contact,"email"
  )).toBe(false);

  expect(contact.consent.email)
    .toBe(false);
});

test("corrected email becomes eligible for identity resolution",async()=>{
  const f=await fixture();

  await suspendForCorrection(f);

  await f.change();

  expect(await resolveIdentity(
    f.crm,{
      type:"email",
      value:corrected
    }
  )).toMatchObject({
    contactId:f.contactId
  });
});

test("released suspended identity no longer resolves to original contact",async()=>{
  const f=await fixture();

  await suspendForCorrection(f);

  await f.change();

  expect(await resolveIdentity(
    f.crm,{
      type:"email",
      value:original
    }
  )).toBeNull();
});

test("suspended phone can be corrected without retaining obsolete suspension",async()=>{
  const f=await fixture({
    type:"phone",
    value:"3135550100"
  });

  await suspendForCorrection(
    f,"phone"
  );

  await f.change("3135550101");

  const contact=(await f.crm.store.get(
    "contacts",f.contactId
  )).value;

  expect(contact.phone)
    .toBe("+13135550101");

  expect(identitySuspended(
    contact,"phone"
  )).toBe(false);

  expect(contact.consent.sms)
    .toBe(false);
});

test("email correction preserves independent phone suspension",async()=>{
  const f=await fixture();

  const row=await f.crm.store.get(
    "contacts",f.contactId
  );

  await f.crm.store.replace(
    "contacts",f.contactId,{
      ...row.value,
      phone:"+13135550100"
    },row.version
  );

  await suspendForCorrection(f,"phone");
  await suspendForCorrection(f,"email");

  const before=(await f.crm.store.get(
    "contacts",f.contactId
  )).value;

  await f.change();

  const after=(await f.crm.store.get(
    "contacts",f.contactId
  )).value;

  expect(after.identitySuspensions.phone)
    .toEqual(before.identitySuspensions.phone);

  expect(identitySuspended(
    after,"phone"
  )).toBe(true);

  expect(identitySuspended(
    after,"email"
  )).toBe(false);
});

test("correction never clears existing opt-out preferences",async()=>{
  const f=await fixture();

  const row=await f.crm.store.get(
    "contacts",f.contactId
  );

  await f.crm.store.replace(
    "contacts",f.contactId,{
      ...row.value,
      doNotContact:true,
      optedOutAt:now.toISOString()
    },row.version
  );

  await suspendForCorrection(f);

  await f.change();

  const contact=(await f.crm.store.get(
    "contacts",f.contactId
  )).value;

  expect(contact.doNotContact).toBe(true);

  expect(contact.optedOutAt)
    .toBe(now.toISOString());

  expect(contact.consent.email).toBe(false);
});

test("rejects suspension fingerprint mismatch",async()=>{
  const f=await fixture();

  await suspendForCorrection(f);

  const row=await f.crm.store.get(
    "contacts",f.contactId
  );

  await f.crm.store.replace(
    "contacts",f.contactId,{
      ...row.value,
      identitySuspensions:{
        email:{
          ...row.value.identitySuspensions.email,
          identityId:"ci_"+"b".repeat(40)
        }
      }
    },row.version
  );

  await expect(f.change())
    .rejects.toHaveProperty("status",409);
});

test("malformed suspension inventory cannot be silently cleared",async()=>{
  const f=await fixture();

  const row=await f.crm.store.get(
    "contacts",f.contactId
  );

  await f.crm.store.replace(
    "contacts",f.contactId,{
      ...row.value,
      identitySuspensions:"invalid"
    },row.version
  );

  await expect(f.change())
    .rejects.toHaveProperty("status",409);
});

test("correction conflict preserves existing suspension",async()=>{
  const f=await fixture();

  await suspendForCorrection(f);

  const before=await f.crm.store.get(
    "contacts",f.contactId
  );

  f.crm.store.commit=async()=>{
    throw new StoreConflict();
  };

  await expect(f.change())
    .rejects.toHaveProperty("status",409);

  expect(await f.crm.store.get(
    "contacts",f.contactId
  )).toEqual(before);
});

test("correction audit records whether suspension was cleared",async()=>{
  const f=await fixture();

  await suspendForCorrection(f);

  await f.change();

  const audits=await f.crm.store.list(
    "audits"
  );

  expect(audits).toContainEqual(
    expect.objectContaining({
      type:"incorrect-primary-identity-corrected",
      details:expect.objectContaining({
        suspensionCleared:true
      })
    })
  );
});

const {
  manageContactIdentity
}=require("./alternateContactIdentities");

const {
  editContact
}=require("./contactEditing");

const {
  issueReturnLink,
  exchangeReturnLink
}=require("./prospectIdentity");

test("legacy editing cannot replace a suspended primary email",async()=>{
  const f=await fixture();

  await suspendForCorrection(f);

  const before=await f.crm.store.get(
    "contacts",f.contactId
  );

  await expect(editContact(
    f.crm,
    f.contactId,{
      email:"replacement@example.test",
      expectedVersion:before.version,
      confirmed:true
    },{actor,now}
  )).rejects.toHaveProperty("status",409);

  expect(await f.crm.store.get(
    "contacts",f.contactId
  )).toEqual(before);
});

test("unrelated name editing remains available during suspension",async()=>{
  const f=await fixture();

  await suspendForCorrection(f);

  const before=await f.crm.store.get(
    "contacts",f.contactId
  );

  await editContact(
    f.crm,f.contactId,{
      name:"Fictional Updated Prospect",
      expectedVersion:before.version,
      confirmed:true
    },{actor,now}
  );

  const after=await f.crm.store.get(
    "contacts",f.contactId
  );

  expect(after.value.name)
    .toBe("Fictional Updated Prospect");

  expect(after.value.identitySuspensions)
    .toEqual(before.value.identitySuspensions);

  expect(after.value.identityEpoch)
    .toBe(before.value.identityEpoch);
});

test("alternate promotion cannot bypass primary identity suspension",async()=>{
  const f=await fixture();

  const before=await inspectContactIdentities(
    f.crm,f.contactId,{actor}
  );

  const added=await manageContactIdentity(
    f.crm,f.contactId,{
      action:"add",
      type:"email",
      value:"alternate@example.test",
      purpose:"personal",
      expectedVersion:before.version,
      confirmed:true,
      reason:"Fictional alternate contact method"
    },{actor,now}
  );

  await suspendForCorrection(f);

  const suspended=await f.crm.store.get(
    "contacts",f.contactId
  );

  await expect(manageContactIdentity(
    f.crm,f.contactId,{
      action:"make-primary",
      identityId:added.identityId,
      expectedVersion:suspended.version,
      confirmed:true,
      reason:"Fictional primary promotion"
    },{actor,now}
  )).rejects.toHaveProperty("status",409);

  expect(await f.crm.store.get(
    "contacts",f.contactId
  )).toEqual(suspended);
});

test("active return link remains a protected dependency",async()=>{
  const f=await fixture();

  await issueReturnLink(
    f.crm.store,{
      contactId:f.contactId,
      engagementId:f.engagementId,
      email:original
    },{clock:()=>now.getTime()}
  );

  await expect(f.change())
    .rejects.toHaveProperty("status",409);
});

test("suspension-invalidated return link no longer blocks correction",async()=>{
  const f=await fixture();

  const link=await issueReturnLink(
    f.crm.store,{
      contactId:f.contactId,
      engagementId:f.engagementId,
      email:original
    },{clock:()=>now.getTime()}
  );

  await suspendForCorrection(f);

  await f.change();

  const contact=(await f.crm.store.get(
    "contacts",f.contactId
  )).value;

  expect(contact.email).toBe(corrected);

  await expect(exchangeReturnLink(
    f.crm.store,link.token,{
      clock:()=>now.getTime()
    }
  )).rejects.toHaveProperty("status",401);
});

test("suspension-invalidated session no longer blocks correction",async()=>{
  const f=await fixture();

  const link=await issueReturnLink(
    f.crm.store,{
      contactId:f.contactId,
      engagementId:f.engagementId,
      email:original
    },{clock:()=>now.getTime()}
  );

  const session=await exchangeReturnLink(
    f.crm.store,link.token,{
      clock:()=>now.getTime()
    }
  );

  await suspendForCorrection(f);

  await f.change();

  const {
    getProspectContext
  }=require("./prospectIdentity");

  await expect(getProspectContext(
    f.crm.store,session.sessionToken,{
      clock:()=>now.getTime()
    }
  )).rejects.toHaveProperty("status",403);

  expect((await f.crm.store.get(
    "contacts",f.contactId
  )).value.email).toBe(corrected);
});

test("primary correction rejects authentication requested before correction",async()=>{

  const f=await fixture();

  await f.change();

  const contact=(await f.crm.store.get(
    "contacts",f.contactId
  )).value;

  expect(contact.authenticationNotBefore)
    .toBe(now.toISOString());

  await expect(issueReturnLink(
    f.crm.store,{
      contactId:f.contactId,
      engagementId:f.engagementId,
      email:corrected
    },{
      clock:()=>now.getTime()+10000,
      requestCreatedAt:now.getTime()-1000
    }
  )).rejects.toHaveProperty("status",409);
});

test("primary correction permits a fresh authentication request",async()=>{

  const f=await fixture();

  await f.change();

  const link=await issueReturnLink(
    f.crm.store,{
      contactId:f.contactId,
      engagementId:f.engagementId,
      email:corrected
    },{
      clock:()=>now.getTime()+10000,
      requestCreatedAt:now.getTime()+1000
    }
  );

  expect(link.token).toBeDefined();
});

test("reassigned email rejects requests from before new ownership",async()=>{

  const f=await fixture();

  await f.change();

  const result=await createManualProspect(
    f.crm,{
      name:"Fictional Reassigned Owner",
      email:original,
      phone:"",
      source:"Zillow",
      externalReference:"",
      targetId:"virginia",
      interest:"Tour inquiry",
      notes:"",
      recordingConfirmed:true
    },{actor}
  );

  expect(result.contactId)
    .not.toBe(f.contactId);

  const row=await f.crm.store.get(
    "contacts",result.contactId
  );

  const boundary=Date.parse(
    row.value.authenticationNotBefore
  );

  expect(Number.isFinite(boundary))
    .toBe(true);

  await expect(issueReturnLink(
    f.crm.store,{
      contactId:result.contactId,
      engagementId:result.engagementId,
      email:original
    },{
      clock:()=>boundary+10000,
      requestCreatedAt:boundary-1000
    }
  )).rejects.toHaveProperty("status",409);

  const link=await issueReturnLink(
    f.crm.store,{
      contactId:result.contactId,
      engagementId:result.engagementId,
      email:original
    },{
      clock:()=>boundary+10000,
      requestCreatedAt:boundary+1000
    }
  );

  expect(link.token).toBeDefined();
});
