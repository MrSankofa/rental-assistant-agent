"use strict";

const {
  normalizeAlternateIdentity,
  identityFingerprint,
  validateIdentityPurpose,
  identityPermissions,
  validateIdentityOperation
}=require("./alternateIdentityPolicy");

describe("alternate contact identity normalization",()=>{

  test("normalizes an email address",()=>{
    expect(normalizeAlternateIdentity({
      type:"email",
      value:" Personal@Example.test "
    })).toEqual({
      type:"email",
      value:"personal@example.test"
    });
  });

  test("normalizes a formatted phone number",()=>{
    expect(normalizeAlternateIdentity({
      type:"phone",
      value:"+1 (313) 555-0100"
    })).toEqual({
      type:"phone",
      value:"+13135550100"
    });
  });

  test("normalizes domestic US numbers consistently",()=>{
    expect(normalizeAlternateIdentity({
      type:"phone",
      value:"313-555-0100"
    }).value).toBe("+13135550100");

    expect(normalizeAlternateIdentity({
      type:"phone",
      value:"13135550100"
    }).value).toBe("+13135550100");
  });

  test("preserves explicit international country codes",()=>{
    expect(normalizeAlternateIdentity({
      type:"phone",
      value:"+442071234567"
    }).value).toBe("+442071234567");
  });

  test("rejects unsupported ambiguous local numbers",()=>{
    expect(()=>normalizeAlternateIdentity({
      type:"phone",
      value:"207123456789"
    })).toThrow();
  });

  test.each([
    "invalid",
    "person@",
    "person name@example.test",
    "person<>@example.test"
  ])("rejects invalid email: %s",value=>{
    expect(()=>normalizeAlternateIdentity({
      type:"email",value
    })).toThrow();
  });

  test("rejects external identifiers as contact methods",()=>{
    expect(()=>normalizeAlternateIdentity({
      type:"external",
      value:"zillow-123"
    })).toThrow();
  });

});

describe("stable alternate identity fingerprints",()=>{

  test("equivalent phones have one fingerprint",()=>{
    const values=[
      "3135550100",
      "+1 (313) 555-0100",
      "13135550100"
    ];

    const fingerprints=values.map(value=>
      identityFingerprint("rental-live",{
        type:"phone",value
      })
    );

    expect(new Set(fingerprints).size).toBe(1);
  });

  test("email matching ignores case",()=>{
    const a=identityFingerprint("rental-live",{
      type:"email",
      value:"PERSON@example.test"
    });

    const b=identityFingerprint("rental-live",{
      type:"email",
      value:"person@example.test"
    });

    expect(a).toBe(b);
  });

  test("staging and production fingerprints differ",()=>{
    const identity={
      type:"email",
      value:"person@example.test"
    };

    expect(identityFingerprint(
      "rental-live",identity
    )).not.toBe(identityFingerprint(
      "rental-staging",identity
    ));
  });

});

describe("identity authorization boundaries",()=>{

  test.each([
    "personal",
    "listing-relay",
    "historical",
    "alternate"
  ])("accepts supported identity purpose: %s",purpose=>{
    expect(validateIdentityPurpose(purpose))
      .toBe(purpose);
  });

  test("rejects an unknown purpose",()=>{
    expect(()=>validateIdentityPurpose("unknown"))
      .toThrow();
  });

  test("listing relay is matching-only",()=>{
    expect(identityPermissions({
      purpose:"listing-relay",
      verifiedAt:"2026-12-09T16:00:00Z",
      primary:true
    })).toEqual({
      matching:true,
      authentication:false,
      communication:false
    });
  });

  test("historical identity is matching-only",()=>{
    expect(identityPermissions({
      purpose:"historical",
      primary:true
    })).toEqual({
      matching:true,
      authentication:false,
      communication:false
    });
  });

  test("retired identity grants no permissions",()=>{
    expect(identityPermissions({
      purpose:"personal",
      retiredAt:"2026-12-09T16:00:00Z"
    })).toEqual({
      matching:false,
      authentication:false,
      communication:false
    });
  });

  test("staff-recorded personal identity grants matching only",()=>{
    expect(identityPermissions({
      purpose:"personal",
      primary:true
    })).toEqual({
      matching:true,
      authentication:false,
      communication:false
    });
  });

  test("verification metadata alone cannot grant access",()=>{
    expect(identityPermissions({
      purpose:"personal",
      primary:true,
      verifiedAt:"2026-12-09T16:00:00Z",
      consent:true
    })).toEqual({
      matching:true,
      authentication:false,
      communication:false
    });
  });

});

describe("guarded identity operation validation",()=>{

  const valid={
    action:"add",
    type:"email",
    value:"new@example.test",
    purpose:"personal",
    reason:"Prospect supplied personal address",
    expectedVersion:"contact-version",
    confirmed:true
  };

  test("accepts confirmed alternate identity addition",()=>{
    expect(validateIdentityOperation(valid))
      .toMatchObject({
        action:"add",
        identity:{
          type:"email",
          value:"new@example.test"
        },
        purpose:"personal"
      });
  });

  test("accepts primary selection",()=>{
    expect(validateIdentityOperation({
      action:"make-primary",
      identityId:"ci_"+"a".repeat(40),
      reason:"Prospect confirmed preferred address",
      expectedVersion:"contact-version",
      confirmed:true
    }).action).toBe("make-primary");
  });

  test("accepts identity retirement",()=>{
    expect(validateIdentityOperation({
      action:"retire",
      identityId:"ci_"+"b".repeat(40),
      reason:"Contact method no longer belongs to prospect",
      expectedVersion:"contact-version",
      confirmed:true
    }).action).toBe("retire");
  });

  test("requires version",()=>{
    expect(()=>validateIdentityOperation({
      ...valid,
      expectedVersion:""
    })).toThrow();
  });

  test("requires confirmation",()=>{
    expect(()=>validateIdentityOperation({
      ...valid,
      confirmed:false
    })).toThrow();
  });

  test("requires meaningful reason",()=>{
    expect(()=>validateIdentityOperation({
      ...valid,
      reason:" "
    })).toThrow();
  });

  test.each([
    "force",
    "authenticationEnabled",
    "communicationEnabled",
    "verifiedAt",
    "consent",
    "contactId"
  ])("rejects unsupported privilege field: %s",field=>{
    expect(()=>validateIdentityOperation({
      ...valid,
      [field]:true
    })).toThrow();
  });

});
