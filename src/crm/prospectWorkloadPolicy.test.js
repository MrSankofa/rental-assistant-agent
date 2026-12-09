"use strict";

const {
  workloadState,
  isDeferred,
  validateContactResolution,
  validateDeferredUntil
}=require("./prospectWorkloadPolicy");

const now=new Date("2026-12-09T14:30:00Z");

describe("prospect workload classification",()=>{

  test("legacy prospect remains active",()=>{
    expect(workloadState({},now)).toBe("active");
  });

  test("future deferral removes prospect from active work",()=>{
    const prospect={
      stage:"CONTACT_CAPTURED",
      deferredUntil:"2026-12-14T14:00:00Z"
    };

    expect(workloadState(prospect,now)).toBe("deferred");
    expect(prospect.stage).toBe("CONTACT_CAPTURED");
  });

  test("prospect automatically becomes active when due",()=>{
    expect(workloadState({
      deferredUntil:now.toISOString()
    },now)).toBe("active");
  });

  test("expired deferral does not hide prospect",()=>{
    expect(workloadState({
      deferredUntil:"2026-12-08T14:00:00Z"
    },now)).toBe("active");
  });

  test("archive takes precedence over deferral",()=>{
    expect(workloadState({
      archivedAt:now.toISOString(),
      deferredUntil:"2026-12-14T14:00:00Z"
    },now)).toBe("archived");
  });

  test("invalid legacy date does not silently hide work",()=>{
    expect(workloadState({
      deferredUntil:"invalid"
    },now)).toBe("active");
  });

  test("deferred predicate excludes archived records",()=>{
    expect(isDeferred({
      archivedAt:now.toISOString(),
      deferredUntil:"2026-12-14T14:00:00Z"
    },now)).toBe(false);
  });

  test("rejects invalid evaluation clock",()=>{
    expect(()=>workloadState({},new Date("invalid")))
      .toThrow();
  });

});

describe("contact task resolution policy",()=>{

  const valid={
    action:"complete",
    disposition:"defer",
    reason:"Called prospect; no response",
    deferredUntil:"2026-12-14T14:00:00Z",
    confirmed:true
  };

  test("complete contact task and defer",()=>{
    expect(validateContactResolution(valid,now))
      .toEqual(valid);
  });

  test("complete contact task and archive",()=>{
    expect(validateContactResolution({
      action:"complete",
      disposition:"archive",
      reason:"Prospect no longer interested",
      confirmed:true
    },now).disposition).toBe("archive");
  });

  test("cancel contact task and archive",()=>{
    expect(validateContactResolution({
      action:"cancel",
      disposition:"archive",
      reason:"Prospect withdrew interest",
      confirmed:true
    },now).action).toBe("cancel");
  });

  test("cancel cannot defer",()=>{
    expect(()=>validateContactResolution({
      ...valid,
      action:"cancel"
    },now)).toThrow();
  });

  test("completion requires a disposition",()=>{
    expect(()=>validateContactResolution({
      ...valid,
      disposition:"active"
    },now)).toThrow();
  });

  test("requires explicit confirmation",()=>{
    expect(()=>validateContactResolution({
      ...valid,
      confirmed:false
    },now)).toThrow();
  });

  test("requires meaningful reason",()=>{
    expect(()=>validateContactResolution({
      ...valid,
      reason:" "
    },now)).toThrow();
  });

  test("rejects unsupported override fields",()=>{
    expect(()=>validateContactResolution({
      ...valid,
      force:true
    },now)).toThrow();
  });

  test("archive cannot retain a restoration date",()=>{
    expect(()=>validateContactResolution({
      ...valid,
      disposition:"archive"
    },now)).toThrow();
  });

  test("rejects excessively long notes",()=>{
    expect(()=>validateContactResolution({
      ...valid,
      reason:"a".repeat(301)
    },now)).toThrow();
  });

});

describe("deferral time validation",()=>{

  test("accepts explicit timezone and normalizes to UTC",()=>{
    expect(validateDeferredUntil(
      "2026-12-14T09:00:00-05:00",now
    )).toBe("2026-12-14T14:00:00.000Z");
  });

  test.each([
    "invalid",
    "2026-12-14",
    "2026-12-14T09:00:00",
    "2026-12-08T09:00:00Z",
    "2026-12-09T14:30:00Z",
    "2026-02-30T09:00:00Z",
    null
  ])("rejects invalid or nonfuture time: %s",value=>{
    expect(()=>validateDeferredUntil(value,now))
      .toThrow();
  });

});
