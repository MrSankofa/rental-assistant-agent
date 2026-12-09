"use strict";

const {
  validateCorrectionOperation,
  assessIdentityCorrection
}=require("./identityCorrectionPolicy");

const id="ci_"+"a".repeat(40);

const alternate={
  id,
  type:"email",
  value:"typo@example.test",
  primary:false,
  purpose:"personal",
  retiredAt:null
};

const correction={
  action:"correct",
  identityId:id,
  value:"correct@example.test",
  reason:"Incorrectly entered email address",
  confirmed:true,
  expectedVersion:"contact-version"
};

const removal={
  action:"delete-incorrect",
  identityId:id,
  reason:"This address never belonged to the prospect",
  confirmed:true,
  expectedVersion:"contact-version"
};

const clear={
  coverageComplete:true,
  ownershipConflict:false,
  activeAuthentication:false,
  unresolvedDelivery:false,
  activeAppointmentDependency:false,
  historicalUsage:false
};

describe("identity correction operation contract",()=>{

  test("accepts confirmed correction",()=>{
    expect(validateCorrectionOperation(correction))
      .toMatchObject({
        action:"correct",
        identityId:id,
        value:"correct@example.test"
      });
  });

  test("accepts confirmed erroneous identity deletion",()=>{
    expect(validateCorrectionOperation(removal))
      .toMatchObject({
        action:"delete-incorrect",
        identityId:id
      });
  });

  test("requires a replacement value for correction",()=>{
    expect(()=>validateCorrectionOperation({
      ...correction,
      value:""
    })).toThrow();
  });

  test("requires explicit confirmation",()=>{
    expect(()=>validateCorrectionOperation({
      ...removal,
      confirmed:false
    })).toThrow();
  });

  test("requires version",()=>{
    expect(()=>validateCorrectionOperation({
      ...correction,
      expectedVersion:""
    })).toThrow();
  });

  test("requires meaningful reason",()=>{
    expect(()=>validateCorrectionOperation({
      ...correction,
      reason:" "
    })).toThrow();
  });

  test("rejects invalid identity reference",()=>{
    expect(()=>validateCorrectionOperation({
      ...correction,
      identityId:"invalid"
    })).toThrow();
  });

  test("deletion cannot include replacement information",()=>{
    expect(()=>validateCorrectionOperation({
      ...removal,
      value:"other@example.test"
    })).toThrow();
  });

  test.each([
    "force",
    "ignoreDependencies",
    "releaseOwnership",
    "skipAuthenticationReview",
    "consent",
    "contactId",
    "primary",
    "verifiedAt"
  ])("rejects unsupported field %s",field=>{
    expect(()=>validateCorrectionOperation({
      ...correction,
      [field]:true
    })).toThrow();
  });

});

describe("identity correction dependency policy",()=>{

  test("unused alternate identity can be corrected",()=>{
    expect(assessIdentityCorrection({
      identity:alternate,
      action:"correct",
      evidence:clear
    })).toMatchObject({
      allowed:true,
      releaseOwnership:true,
      rotateIdentityEpoch:false,
      resetConsent:false,
      blockers:[]
    });
  });

  test("unused alternate identity can be deleted",()=>{
    expect(assessIdentityCorrection({
      identity:alternate,
      action:"delete-incorrect",
      evidence:clear
    })).toMatchObject({
      allowed:true,
      releaseOwnership:true
    });
  });

  test("primary identity can be corrected securely",()=>{
    expect(assessIdentityCorrection({
      identity:{
        ...alternate,
        primary:true
      },
      action:"correct",
      evidence:clear
    })).toMatchObject({
      allowed:true,
      rotateIdentityEpoch:true,
      resetConsent:true,
      releaseOwnership:true
    });
  });

  test("primary identity deletion requires replacement",()=>{
    const result=assessIdentityCorrection({
      identity:{
        ...alternate,
        primary:true
      },
      action:"delete-incorrect",
      evidence:clear
    });

    expect(result.allowed).toBe(false);

    expect(result.blockers).toContainEqual(
      expect.objectContaining({
        code:"PRIMARY_REPLACEMENT_REQUIRED",
        resolutionAction:"correct-primary"
      })
    );
  });

  test("incomplete dependency coverage fails closed",()=>{
    const result=assessIdentityCorrection({
      identity:alternate,
      action:"correct",
      evidence:{
        ...clear,
        coverageComplete:false
      }
    });

    expect(result.allowed).toBe(false);
    expect(result.releaseOwnership).toBe(false);

    expect(result.blockers).toContainEqual(
      expect.objectContaining({
        code:"DEPENDENCY_COVERAGE_INCOMPLETE",
        resolutionAction:"refresh-dependency-review"
      })
    );
  });

  test("missing evidence fails closed",()=>{
    expect(assessIdentityCorrection({
      identity:alternate,
      action:"delete-incorrect",
      evidence:{}
    }).allowed).toBe(false);
  });

  test("ambiguous evidence fails closed",()=>{
    expect(assessIdentityCorrection({
      identity:alternate,
      action:"correct",
      evidence:{
        ...clear,
        unresolvedDelivery:undefined
      }
    }).allowed).toBe(false);
  });

  test("conflicting ownership requires reconciliation",()=>{
    const result=assessIdentityCorrection({
      identity:alternate,
      action:"correct",
      evidence:{
        ...clear,
        ownershipConflict:true
      }
    });

    expect(result.blockers).toContainEqual(
      expect.objectContaining({
        code:"IDENTITY_OWNERSHIP_CONFLICT",
        resolutionAction:"review-identity-ownership"
      })
    );

    expect(result.allowed).toBe(false);
  });

  test("active authentication requires security review",()=>{
    const result=assessIdentityCorrection({
      identity:alternate,
      action:"delete-incorrect",
      evidence:{
        ...clear,
        activeAuthentication:true
      }
    });

    expect(result.blockers).toContainEqual(
      expect.objectContaining({
        code:"ACTIVE_AUTHENTICATION_DEPENDENCY",
        resolutionAction:"review-authentication"
      })
    );

    expect(result.allowed).toBe(false);
  });

  test("uncertain delivery cannot be ignored",()=>{
    const result=assessIdentityCorrection({
      identity:alternate,
      action:"correct",
      evidence:{
        ...clear,
        unresolvedDelivery:true
      }
    });

    expect(result.blockers).toContainEqual(
      expect.objectContaining({
        code:"DELIVERY_DEPENDENCY",
        resolutionAction:"review-delivery"
      })
    );

    expect(result.allowed).toBe(false);
  });

  test("provider appointment dependency is protected",()=>{
    const result=assessIdentityCorrection({
      identity:alternate,
      action:"delete-incorrect",
      evidence:{
        ...clear,
        activeAppointmentDependency:true
      }
    });

    expect(result.blockers).toContainEqual(
      expect.objectContaining({
        code:"APPOINTMENT_DEPENDENCY",
        resolutionAction:"review-appointment"
      })
    );

    expect(result.allowed).toBe(false);
  });

  test("historical usage requires explicit review",()=>{
    const result=assessIdentityCorrection({
      identity:alternate,
      action:"delete-incorrect",
      evidence:{
        ...clear,
        historicalUsage:true
      }
    });

    expect(result.blockers).toContainEqual(
      expect.objectContaining({
        code:"HISTORICAL_USAGE_REVIEW",
        resolutionAction:"review-identity-history"
      })
    );

    expect(result.allowed).toBe(false);
  });

  test("previously valid historical identities are protected",()=>{
    const result=assessIdentityCorrection({
      identity:{
        ...alternate,
        purpose:"historical"
      },
      action:"delete-incorrect",
      evidence:clear
    });

    expect(result.allowed).toBe(false);

    expect(result.blockers).toContainEqual(
      expect.objectContaining({
        code:"HISTORICAL_IDENTITY_REVIEW",
        resolutionAction:"review-identity-history"
      })
    );
  });

  test("retired erroneous identities can be reviewed for release",()=>{
    const result=assessIdentityCorrection({
      identity:{
        ...alternate,
        retiredAt:"2026-12-09T19:00:00Z"
      },
      action:"delete-incorrect",
      evidence:clear
    });

    expect(result.allowed).toBe(true);
  });

  test("reports all known restrictions together",()=>{
    const result=assessIdentityCorrection({
      identity:alternate,
      action:"correct",
      evidence:{
        ...clear,
        activeAuthentication:true,
        unresolvedDelivery:true,
        activeAppointmentDependency:true
      }
    });

    expect(result.blockers).toHaveLength(3);
    expect(result.allowed).toBe(false);
    expect(result.releaseOwnership).toBe(false);
  });

  test("missing identity cannot be modified",()=>{
    expect(assessIdentityCorrection({
      identity:null,
      action:"delete-incorrect",
      evidence:clear
    }).allowed).toBe(false);
  });

});
