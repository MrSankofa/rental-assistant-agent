"use strict";

const crypto = require("crypto");

const {
  getPropertyEvent
} = require("./calendlyEventRegistry");

const {
  verifyApprovedCalendlyOwnership
} = require("./calendlyOwnership");

const {
  makeCalendlyCandidateLookup
} = require("./calendlyCandidates");

const {
  resolveCalendlyBooking
} = require("./calendlyResolver");

const {
  identityId
} = require("./contactIdentityRegistry");

const SCOPE = "rental-staging";

const EMAIL = "fictional-prospect@example.test";

const CONTACT = "c_" + "a".repeat(40);

const hash = value => crypto
  .createHash("sha256")
  .update(value)
  .digest("hex")
  .slice(0,40);

const engagementId = (contactId,propertyId) =>
  "e_" + hash(
    contactId + "|rental|" + propertyId
  );

function fixture(propertyId="virginia",options={}) {
  const approved = getPropertyEvent(propertyId);

  const contactId = options.legacy
    ? "c_" + hash(SCOPE + "|" + EMAIL)
    : CONTACT;

  const contact = {
    id:contactId,
    scope:SCOPE,
    name:"Fictional Prospect",
    email:EMAIL
  };

  const engagement = {
    id:engagementId(contactId,propertyId),
    scope:SCOPE,
    contactId,
    domain:"rental",
    targetId:propertyId,
    stage:"TOUR_OFFERED"
  };

  const rows = new Map();

  const put = (collection,id,value) =>
    rows.set(collection+"/"+id,{
      value,
      version:"1"
    });

  put("contacts",contactId,contact);
  put("engagements",engagement.id,engagement);

  if (!options.legacy) {
    const id = identityId(SCOPE,{
      type:"email",
      value:EMAIL
    });

    put("contactidentities",id,{
      id,
      scope:SCOPE,
      type:"email",
      contactId,
      revokedAt:null
    });
  }

  const crm = {
    scope:SCOPE,
    store:{
      get:jest.fn(async (collection,id)=>
        rows.get(collection+"/"+id) || null
      ),
      list:jest.fn(async (collection,limit=200)=>
        [...rows.entries()]
          .filter(([key])=>
            key.startsWith(collection+"/")
          )
          .slice(0,limit)
          .map(([,row])=>
            JSON.parse(JSON.stringify(row.value))
          )
      )
    }
  };

  const scheduledEvent = {
    uri:"https://api.calendly.com/scheduled_events/event-1",
    event_type:approved.eventTypeUri,
    event_memberships:[
      {user:approved.hostUri}
    ],
    status:"active",
    start_time:"2026-12-10T23:00:00Z",
    end_time:"2026-12-10T23:30:00Z"
  };

  const invitee = {
    uri:scheduledEvent.uri+"/invitees/invitee-1",
    event:scheduledEvent.uri,
    email:EMAIL,
    name:"Fictional Prospec",
    status:"active"
  };

  const normalized = {
    authenticated:true,
    type:"created",
    inviteeId:invitee.uri,
    scheduledEventUri:scheduledEvent.uri,
    email:EMAIL
  };

  return {
    approved,
    contact,
    engagement,
    crm,
    put,
    scheduledEvent,
    invitee,
    normalized
  };
}

function resolve(f,overrides={}) {
  return resolveCalendlyBooking({
    normalized:f.normalized,
    scheduledEvent:f.scheduledEvent,
    invitee:f.invitee,
    contacts:[f.contact],
    engagements:[f.engagement],
    expectedEventTypeUri:f.approved.eventTypeUri,
    propertyId:f.approved.propertyId,
    ...overrides
  });
}

describe("Multi-property Calendly ownership",()=>{
  test.each(["ziegler","virginia"])(
    "verifies approved ownership for %s",
    propertyId=>{
      const f = fixture(propertyId);

      expect(
        verifyApprovedCalendlyOwnership({
          scheduledEvent:f.scheduledEvent
        })
      ).toMatchObject({
        verified:true,
        propertyId,
        eventTypeUri:f.approved.eventTypeUri,
        hostUri:f.approved.hostUri
      });
    }
  );

  test("rejects unknown event types",()=>{
    const f = fixture();

    f.scheduledEvent.event_type =
      "https://api.calendly.com/event_types/unknown";

    expect(
      verifyApprovedCalendlyOwnership({
        scheduledEvent:f.scheduledEvent
      }).verified
    ).toBe(false);
  });

  test("rejects an incorrect host",()=>{
    const f = fixture();

    f.scheduledEvent.event_memberships = [{
      user:"https://api.calendly.com/users/other"
    }];

    expect(
      verifyApprovedCalendlyOwnership({
        scheduledEvent:f.scheduledEvent
      }).verified
    ).toBe(false);
  });

  test("rejects multiple hosts",()=>{
    const f = fixture();

    f.scheduledEvent.event_memberships.push({
      user:"https://api.calendly.com/users/other"
    });

    expect(
      verifyApprovedCalendlyOwnership({
        scheduledEvent:f.scheduledEvent
      }).verified
    ).toBe(false);
  });
});

describe("Registry-aware Calendly candidates",()=>{
  test.each(["ziegler","virginia"])(
    "resolves stable contact identity for %s",
    async propertyId=>{
      const f = fixture(propertyId);

      const lookup = makeCalendlyCandidateLookup(f.crm);

      const result = await lookup({
        email:EMAIL.toUpperCase(),
        propertyId
      });

      expect(result).toEqual({
        complete:true,
        contacts:[f.contact],
        engagements:[f.engagement]
      });
    }
  );

  test("supports legacy contacts without registry entries",async()=>{
    const f = fixture("virginia",{legacy:true});

    const result = await makeCalendlyCandidateLookup(f.crm)({
      email:EMAIL,
      propertyId:"virginia"
    });

    expect(result.contacts).toEqual([f.contact]);
    expect(result.engagements).toEqual([f.engagement]);
  });

  test("does not select another property's engagement",async()=>{
    const f = fixture("ziegler");

    const result = await makeCalendlyCandidateLookup(f.crm)({
      email:EMAIL,
      propertyId:"virginia"
    });

    expect(result.engagements).toEqual([]);
  });

  test("rejects unknown property",async()=>{
    const f = fixture();

    const result = await makeCalendlyCandidateLookup(f.crm)({
      email:EMAIL,
      propertyId:"unknown"
    });

    expect(result.engagements).toEqual([]);
  });

  test("rejects revoked email identity",async()=>{
    const f = fixture();

    const id = identityId(SCOPE,{
      type:"email",value:EMAIL
    });

    f.put("contactidentities",id,{
      id,
      scope:SCOPE,
      type:"email",
      contactId:CONTACT,
      revokedAt:"2026-12-01T00:00:00Z"
    });

    const result = await makeCalendlyCandidateLookup(f.crm)({
      email:EMAIL,
      propertyId:"virginia"
    });

    expect(result.contacts).toEqual([]);
    expect(result.engagements).toEqual([]);
  });

  test("rejects registry contact with mismatched current email",async()=>{
    const f = fixture();

    f.contact.email = "different@example.test";

    const result = await makeCalendlyCandidateLookup(f.crm)({
      email:EMAIL,
      propertyId:"virginia"
    });

    expect(result.contacts).toEqual([]);
  });

  test("rejects an archived contact",async()=>{
    const f = fixture();

    f.contact.archivedAt = "2026-12-01T00:00:00Z";

    const result = await makeCalendlyCandidateLookup(f.crm)({
      email:EMAIL,
      propertyId:"virginia"
    });

    expect(result.contacts).toEqual([]);
  });

  test("rejects cross-scope contact",async()=>{
    const f = fixture();

    f.contact.scope = "rental-live";

    const result = await makeCalendlyCandidateLookup(f.crm)({
      email:EMAIL,
      propertyId:"virginia"
    });

    expect(result.contacts).toEqual([]);
  });

  test("rejects archived engagement",async()=>{
    const f = fixture();

    f.engagement.archivedAt = "2026-12-01T00:00:00Z";

    const result = await makeCalendlyCandidateLookup(f.crm)({
      email:EMAIL,
      propertyId:"virginia"
    });

    expect(result.engagements).toEqual([]);
  });

  test("rejects cross-scope engagement",async()=>{
    const f = fixture();

    f.engagement.scope = "rental-live";

    const result = await makeCalendlyCandidateLookup(f.crm)({
      email:EMAIL,
      propertyId:"virginia"
    });

    expect(result.engagements).toEqual([]);
  });
});

describe("Authoritative Calendly candidate ownership",()=>{

  test("rejects competing unindexed historical owner",
    async()=>{

      const f=fixture("virginia");

      const competingId="c_"+"b".repeat(40);

      f.put("contacts",competingId,{
        id:competingId,
        scope:SCOPE,
        name:"Fictional Competing Prospect",
        email:EMAIL
      });

      const result=await makeCalendlyCandidateLookup(
        f.crm
      )({
        email:EMAIL,
        propertyId:"virginia"
      });

      expect(result.contacts).toEqual([]);
      expect(result.engagements).toEqual([]);

      expect(f.crm.store.list)
        .toHaveBeenCalledWith("contacts",1001);
    }
  );

  test("discovers unindexed historical primary owner",
    async()=>{

      const f=fixture("virginia");

      const identityKey=identityId(SCOPE,{
        type:"email",
        value:EMAIL
      });

      const originalGet=
        f.crm.store.get.getMockImplementation();

      f.crm.store.get.mockImplementation(
        async (collection,id)=>{

          if(collection==="contactidentities" &&
             id===identityKey){
            return null;
          }

          return originalGet(collection,id);
        }
      );

      const result=await makeCalendlyCandidateLookup(
        f.crm
      )({
        email:EMAIL,
        propertyId:"virginia"
      });

      expect(result).toEqual({
        complete:true,
        contacts:[f.contact],
        engagements:[f.engagement]
      });

      expect(f.crm.store.list)
        .toHaveBeenCalledWith("contacts",1001);
    }
  );

  test("blocks candidate association on truncated inventory",
    async()=>{

      const f=fixture("virginia");

      f.crm.store.list.mockResolvedValue(
        Array.from({length:1001},(_,index)=>({
          id:"c_"+index.toString(16)
            .padStart(40,"0"),
          scope:SCOPE,
          email:"",
          phone:""
        }))
      );

      const result=await makeCalendlyCandidateLookup(
        f.crm
      )({
        email:EMAIL,
        propertyId:"virginia"
      });

      expect(result.contacts).toEqual([]);
      expect(result.engagements).toEqual([]);
    }
  );

  test("blocks candidate association on malformed inventory",
    async()=>{

      const f=fixture("virginia");

      const competingId="c_"+"b".repeat(40);

      f.put("contacts",competingId,{
        id:competingId,
        scope:SCOPE,
        email:"another@example.test",
        alternateIdentities:{malformed:true}
      });

      const result=await makeCalendlyCandidateLookup(
        f.crm
      )({
        email:EMAIL,
        propertyId:"virginia"
      });

      expect(result.contacts).toEqual([]);
      expect(result.engagements).toEqual([]);
    }
  );

});

describe("Multi-property Calendly resolver",()=>{
  test.each(["ziegler","virginia"])(
    "resolves a verified booking for %s",
    propertyId=>{
      const f = fixture(propertyId);

      expect(resolve(f)).toMatchObject({
        resolved:true,
        booking:{
          propertyId,
          engagementId:f.engagement.id,
          email:EMAIL
        }
      });
    }
  );

  test("preserves strict email matching despite name typo",()=>{
    const f = fixture();

    expect(f.invitee.name).not.toBe(f.contact.name);
    expect(resolve(f).resolved).toBe(true);
  });

  test("does not match a prospect by name alone",()=>{
    const f = fixture();

    f.invitee.name = f.contact.name;
    f.invitee.email = "different@example.test";
    f.normalized.email = f.invitee.email;

    expect(resolve(f).resolved).toBe(false);
  });

  test("rejects cross-property event configuration",()=>{
    const f = fixture();

    expect(resolve(f,{
      propertyId:"ziegler"
    }).resolved).toBe(false);
  });

  test("rejects wrong property engagement",()=>{
    const f = fixture();

    f.engagement.targetId = "ziegler";

    expect(resolve(f).resolved).toBe(false);
  });

  test("rejects ambiguous contact identity",()=>{
    const f = fixture();

    expect(resolve(f,{
      contacts:[
        f.contact,
        {...f.contact,id:"another-contact"}
      ]
    }).resolved).toBe(false);
  });

  test("preserves current stage restrictions",()=>{
    const f = fixture();

    f.engagement.stage = "CONTACT_CAPTURED";

    expect(resolve(f).resolved).toBe(false);
  });

  test("rejects cancelled provider appointment",()=>{
    const f = fixture();

    f.scheduledEvent.status = "canceled";

    expect(resolve(f).resolved).toBe(false);
  });
});
