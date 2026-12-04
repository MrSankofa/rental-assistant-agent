"use strict";

const {
  authorizeProductionEmail,
  RELEASE
}=require("./productionDeliveryGate");

test.each([
  "contact","engagement"
])("production email rejects archived %s",
  target=>{
    const contact={
      id:"fictional-contact"
    };

    const engagement={
      id:"fictional-engagement"
    };

    const records={contact,engagement};

    records[target].archivedAt=
      "2026-12-04T12:00:00Z";

    expect(authorizeProductionEmail({
      env:{...RELEASE},
      task:{},
      contact,
      engagement
    })).toEqual({
      allowed:false,
      reason:"archived-prospect"
    });
  }
);
