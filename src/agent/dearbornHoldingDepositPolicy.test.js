"use strict";

const {
  renderDearbornResponse
} = require("./dearbornFinancialResponse");

const inventory = [{
  propertyId: "ziegler",
  offeringId: "ziegler-home",
  monthlyRent: 1550,
  acceptingInquiries: true,
  moveInStatus: "future",
  availableFrom: "2026-12-26",
  acceptingTourRequests: false,
  acceptingApplications: false,
  listingUrl: null,
  financialConfigurationPublished: false
}];

function respond(question) {
  return renderDearbornResponse({
    question,
    inventory,
    followUpFormAvailable: false
  });
}

describe("Owner-confirmed Dearborn holding deposit policy", () => {

  test.each([
    "What holding deposit is required?",
    "Is there a holding deposit before a tour?",
    "Do I need a holding deposit before signing a lease?"
  ])("communicates approved policy: %s", question => {

    const answer = respond(question);

    expect(answer).toMatch(
      /no holding deposit is required/i
    );

    expect(answer).not.toMatch(
      /holding deposit.*not confirmed/i
    );

  });

  test("preserves standard signing calculations", () => {

    const answer = respond(
      "What is the monthly rent, security deposit and holding deposit?"
    );

    expect(answer).toMatch(
      /no holding deposit is required/i
    );

    expect(answer).toContain("$1,550");
    expect(answer).toContain("$1,500");
    expect(answer).toContain("$3,050");

  });

});
