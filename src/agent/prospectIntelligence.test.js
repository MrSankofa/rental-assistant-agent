"use strict";

const {
  intelligenceInstructions
}=require("./prospectIntelligence");

const {
  buildInstructions
}=require("./openai");

const context={
  propertyId:"virginia",
  stage:"UNDER_LANDLORD_REVIEW",
  nextAction:"Your application is being reviewed."
};

test("anonymous visitor does not receive prospect memory",()=>{
  expect(intelligenceInstructions({
    prospectMemory:{
      roomInterest:"2B"
    }
  })).toBe("");
});

test("memory is explicitly subordinate to business records",()=>{
  const result=intelligenceInstructions({
    verifiedProspect:context,
    prospectMemory:{
      roomInterest:"2B",
      preferredMoveInDate:"2027-01-15",
      preferredLanguage:"es",
      approved:true,
      staffNotes:"Confidential"
    }
  });

  expect(result).toContain('"roomInterest":"2B"');
  expect(result).toContain('"preferredLanguage":"es"');
  expect(result).toContain("not verified business facts");

  expect(result).not.toContain('"approved"');
  expect(result).not.toContain("Confidential");
});

test("does not carry Detroit room preference into another property",()=>{
  const result=intelligenceInstructions({
    verifiedProspect:{
      ...context,propertyId:"ziegler"
    },
    prospectMemory:{
      roomInterest:"2B"
    }
  });

  expect(result).not.toContain('"roomInterest"');
});

test("intelligence remains disabled by default",()=>{
  const result=buildInstructions({
    verifiedProspect:context,
    prospectMemory:{
      preferredLanguage:"es"
    }
  });

  expect(result).not.toContain("PREFERENCE MEMORY:");
});

test("agent receives memory and customer-friendly stage when enabled",()=>{
  const result=buildInstructions({
    verifiedProspect:context,
    intelligenceEnabled:true,
    prospectMemory:{
      preferredLanguage:"es"
    }
  });

  expect(result).toContain(
    "Current rental status: Application under review"
  );

  expect(result).not.toContain(
    "Current CRM stage: UNDER_LANDLORD_REVIEW"
  );

  expect(result).toContain(
    '"preferredLanguage":"es"'
  );

  expect(result).toContain("Never");
  expect(result).toContain("LANGUAGE:");
});

test("agent receives only projected appointment facts",()=>{
  const result=intelligenceInstructions({
    verifiedProspect:context,
    operationalContext:{
      appointment:{
        status:"upcoming",
        startsAt:"2026-12-07T23:00:00.000Z",
        endsAt:"2026-12-07T23:30:00.000Z",
        inviteeId:"private-provider-id",
        staffNotes:"private-landlord-notes"
      },
      bookingRow:{
        value:"raw-booking-record"
      }
    }
  });

  expect(result).toContain(
    '"status":"upcoming"'
  );

  expect(result).toContain(
    "2026-12-07T23:00:00.000Z"
  );

  expect(result).not.toMatch(
    /private-provider-id|private-landlord-notes|raw-booking-record/
  );
});

test("invalid appointment context is not presented as confirmed",()=>{
  const result=intelligenceInstructions({
    verifiedProspect:context,
    operationalContext:{
      appointment:{
        status:"upcoming",
        startsAt:"invalid",
        endsAt:"invalid"
      }
    }
  });

  expect(result).toContain(
    '"status":"confirmation-required"'
  );

  expect(result).not.toContain(
    '"status":"upcoming"'
  );
});

test("contact captured is described without internal CRM code",()=>{

  const result=buildInstructions({
    verifiedProspect:{
      propertyId:"ziegler",
      stage:"CONTACT_CAPTURED",
      nextAction:"Continue discussing your rental inquiry."
    },
    intelligenceEnabled:true
  });

  expect(result).toContain(
    "Current rental status: Rental inquiry received"
  );

  expect(result).not.toContain(
    "CONTACT_CAPTURED"
  );

  expect(result).toContain(
    "Never disclose internal CRM stage identifiers"
  );

});

test("unknown stage receives conservative customer guidance",()=>{

  const result=buildInstructions({
    verifiedProspect:{
      propertyId:"ziegler",
      stage:"UNKNOWN_PRIVATE_STAGE",
      nextAction:"Contact the rental team."
    },
    intelligenceEnabled:true
  });

  expect(result).toContain(
    "Current rental status: Rental team confirmation required"
  );

  expect(result).not.toContain(
    "UNKNOWN_PRIVATE_STAGE"
  );

});
