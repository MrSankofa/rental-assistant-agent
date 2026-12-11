"use strict";

const {
  evaluateCorrectionAuthorization
}=require("./identityCorrectionAuthorization");

function acceptedContext(overrides={}){
  return {
    scope:"rental-staging",
    databaseId:"rental-email-staging",
    projectId:"altruistic-platform",
    managedFirestore:true,
    dependencyCoordination:true,
    authenticationGenerationCoordination:true,
    correctionEnabled:true,
    liveCorrectionEnabled:false,
    storageAcceptanceVerified:true,
    writerCoverageVerified:true,
    dependencyCoverageVerified:true,
    providerCoverageVerified:true,
    deliveryCoverageVerified:true,
    actorVerified:true,
    ...overrides
  };
}

describe("Operational permanent correction authorization",()=>{

  test("permits fully verified staging authorization",()=>{
    expect(evaluateCorrectionAuthorization(
      acceptedContext()
    )).toEqual({
      allowed:true,
      blockers:[]
    });
  });

  test("missing authorization context fails closed",()=>{
    expect(evaluateCorrectionAuthorization()
      .allowed).toBe(false);
  });

  test("null context fails closed",()=>{
    expect(evaluateCorrectionAuthorization(null)
      .allowed).toBe(false);
  });

  test("array context fails closed",()=>{
    expect(evaluateCorrectionAuthorization([])
      .allowed).toBe(false);
  });

  test.each([
    ["managedFirestore","MANAGED_STORAGE_REQUIRED"],
    ["dependencyCoordination","DEPENDENCY_COORDINATION_REQUIRED"],
    ["authenticationGenerationCoordination","AUTH_COORDINATION_REQUIRED"],
    ["correctionEnabled","CORRECTION_DISABLED"],
    ["storageAcceptanceVerified","STORAGE_ACCEPTANCE_REQUIRED"],
    ["writerCoverageVerified","WRITER_COVERAGE_REQUIRED"],
    ["dependencyCoverageVerified","DEPENDENCY_COVERAGE_REQUIRED"],
    ["providerCoverageVerified","PROVIDER_COVERAGE_REQUIRED"],
    ["deliveryCoverageVerified","DELIVERY_COVERAGE_REQUIRED"],
    ["actorVerified","VERIFIED_ACTOR_REQUIRED"]
  ])("rejects missing %s",(field,code)=>{

    const result=evaluateCorrectionAuthorization(
      acceptedContext({[field]:false})
    );

    expect(result.allowed).toBe(false);
    expect(result.blockers).toContain(code);
  });

  test("string flags are not authorization evidence",()=>{
    const result=evaluateCorrectionAuthorization(
      acceptedContext({
        writerCoverageVerified:"true"
      })
    );

    expect(result.allowed).toBe(false);

    expect(result.blockers).toContain(
      "WRITER_COVERAGE_REQUIRED"
    );
  });

  test("staging authorization cannot target production database",()=>{
    const result=evaluateCorrectionAuthorization(
      acceptedContext({
        databaseId:"rental-leads-prod"
      })
    );

    expect(result.allowed).toBe(false);
    expect(result.blockers).toContain(
      "DATABASE_SCOPE_MISMATCH"
    );
  });

  test("rejects unrelated project",()=>{
    const result=evaluateCorrectionAuthorization(
      acceptedContext({
        projectId:"altruistic-safepaydown-dev"
      })
    );

    expect(result.allowed).toBe(false);
    expect(result.blockers).toContain(
      "PROJECT_MISMATCH"
    );
  });

  test("rejects default database",()=>{
    expect(evaluateCorrectionAuthorization(
      acceptedContext({
        databaseId:"(default)"
      })
    ).allowed).toBe(false);
  });

  test("rejects unknown scope",()=>{
    const result=evaluateCorrectionAuthorization(
      acceptedContext({
        scope:"rental-mvp"
      })
    );

    expect(result.allowed).toBe(false);
    expect(result.blockers).toContain(
      "UNSUPPORTED_SCOPE"
    );
  });

  test("live authorization requires independent release approval",()=>{
    const result=evaluateCorrectionAuthorization(
      acceptedContext({
        scope:"rental-live",
        databaseId:"rental-leads-prod"
      })
    );

    expect(result.allowed).toBe(false);
    expect(result.blockers).toContain(
      "LIVE_CORRECTION_DISABLED"
    );
  });

  test("live authorization permits all verified conditions",()=>{
    expect(evaluateCorrectionAuthorization(
      acceptedContext({
        scope:"rental-live",
        databaseId:"rental-leads-prod",
        liveCorrectionEnabled:true
      })
    )).toEqual({
      allowed:true,
      blockers:[]
    });
  });

  test("live approval cannot bypass writer coverage",()=>{
    const result=evaluateCorrectionAuthorization(
      acceptedContext({
        scope:"rental-live",
        databaseId:"rental-leads-prod",
        liveCorrectionEnabled:true,
        writerCoverageVerified:false
      })
    );

    expect(result.allowed).toBe(false);
    expect(result.blockers).toContain(
      "WRITER_COVERAGE_REQUIRED"
    );
  });

  test("live approval cannot bypass general correction gate",()=>{
    const result=evaluateCorrectionAuthorization(
      acceptedContext({
        scope:"rental-live",
        databaseId:"rental-leads-prod",
        liveCorrectionEnabled:true,
        correctionEnabled:false
      })
    );

    expect(result.allowed).toBe(false);
    expect(result.blockers).toContain(
      "CORRECTION_DISABLED"
    );
  });

  test("reports multiple unresolved authorization conditions",()=>{
    const result=evaluateCorrectionAuthorization(
      acceptedContext({
        actorVerified:false,
        providerCoverageVerified:false,
        writerCoverageVerified:false
      })
    );

    expect(result.allowed).toBe(false);
    expect(result.blockers).toEqual(
      expect.arrayContaining([
        "VERIFIED_ACTOR_REQUIRED",
        "PROVIDER_COVERAGE_REQUIRED",
        "WRITER_COVERAGE_REQUIRED"
      ])
    );
  });

  test("missing coverage is not presumed safe",()=>{
    const context=acceptedContext();

    delete context.deliveryCoverageVerified;

    expect(evaluateCorrectionAuthorization(
      context
    ).blockers).toContain(
      "DELIVERY_COVERAGE_REQUIRED"
    );
  });

});
