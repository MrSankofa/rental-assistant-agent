"use strict";

const {
  buildInstructions,
  executeTool
}=require("../src/agent/openai");

describe("Phase 25 unknown amenity safeguards",()=>{
  test("Detroit garage information remains unverified",()=>{
    const result=executeTool(
      "getApprovedPropertyKnowledge",
      {propertyId:"virginia",topic:"garage"}
    );

    expect(result.found).toBe(true);
    expect(result.informationAvailable).toBe(false);
    expect(result.facts).toEqual([]);
  });

  test("agent cannot infer existence from absent details",()=>{
    const instructions=buildInstructions();

    expect(instructions).toContain(
      "do not assume the"
    );

    expect(instructions).toContain(
      "do not claim Detroit has a garage"
    );

    expect(instructions).toContain(
      "Never borrow an amenity from another rental property"
    );
  });

  test("confirmed Dearborn Heights garage remains available",()=>{
    const result=executeTool(
      "getApprovedPropertyKnowledge",
      {propertyId:"ziegler",topic:"garage"}
    );

    expect(result.informationAvailable).toBe(true);

    expect(result.facts.map(f=>f.value).join(" "))
      .toContain("Detached two-car garage");
  });
});
