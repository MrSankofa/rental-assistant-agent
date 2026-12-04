"use strict";

const fs=require("node:fs");
const vm=require("node:vm");

const html=fs.readFileSync(
  "public/staff.html","utf8"
);

const start=html.indexOf(
  "function composeCustomMessage("
);

const end=html.indexOf(
  'q("customTemplateUse").onclick',
  start
);

const brandedAgentLink=
  "https://rentals.altruisticdevelopment.com/";

const compose=vm.runInNewContext(
  html.slice(start,end)+
    "\ncomposeCustomMessage;",
  {brandedAgentLink}
);

const recipient={
  firstName:"Fictional",
  fullName:"Fictional Applicant",
  propertyName:"Detroit",
  unitName:"Room 2A"
};

const productionLink=
  brandedAgentLink+"#resume="+"A".repeat(43);

const stagingLink=
  "https://fictional-staging.example.test/#resume="+
  "B".repeat(43);

test.each([
  productionLink,
  stagingLink
])("personalized placeholders preserve exactly one valid link",
  link=>{

    const result=compose(
      "Hi {{firstName}}! Visit {{prospectLink}} or {{agentLink}}.",
      recipient,link
    );

    expect(result.split("#resume="))
      .toHaveLength(2);

    expect(result).toContain(link);
  }
);

test("generic production URL is replaced once",()=>{

  const result=compose(
    "Visit "+brandedAgentLink,
    recipient,productionLink
  );

  expect(result.split("#resume="))
    .toHaveLength(2);

  expect(result).toContain(productionLink);
});

test("existing correct private URL is preserved",()=>{

  const result=compose(
    "Visit "+productionLink,
    recipient,productionLink
  );

  expect(result.split("#resume="))
    .toHaveLength(2);

  expect(result).toContain(productionLink);
});

test("stale private URL cannot be reused for another recipient",()=>{

  expect(()=>compose(
    "Visit "+productionLink,
    recipient,stagingLink
  )).toThrow("different private link");
});
