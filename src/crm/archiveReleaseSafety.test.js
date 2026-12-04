"use strict";

const {
  archiveReleaseBlocker
}=require("./archiveReleaseSafety");

const live={scope:"rental-live"};

test("ordinary new prospects remain eligible",()=>{
  expect(archiveReleaseBlocker(live,{
    stage:"CONTACT_CAPTURED",
    history:[{stage:"CONTACT_CAPTURED"}]
  })).toBeNull();
});

test("external tour offers require reconciliation",()=>{
  expect(archiveReleaseBlocker(live,{
    stage:"TOUR_OFFERED"
  })).toBeTruthy();
});

test("previous external tour workflow remains protected",()=>{
  expect(archiveReleaseBlocker(live,{
    stage:"TOUR_CANCELLED",
    history:[{stage:"TOUR_OFFERED"}]
  })).toBeTruthy();
});

test("manual-only cancelled tours remain eligible",()=>{
  expect(archiveReleaseBlocker(live,{
    stage:"TOUR_CANCELLED",
    history:[
      {stage:"CONTACT_CAPTURED"},
      {stage:"TOUR_SCHEDULED"},
      {stage:"TOUR_CANCELLED"}
    ]
  })).toBeNull();
});
