"use strict";

const {MemoryStore}=require("./storage");

const {
  getOffering,
  updateOffering,
  publicOffering
}=require("./rentalInventory");

const {
  defaultDearbornFinancialConfiguration
}=require("./rentalFinancialConfiguration");

const {
  readAgentInventory
}=require("../agent/liveRentalInventory");

const ACTOR=
  "staff:accounts.google.com:123456789012";

function fixture(){
  return {
    scope:"rental-staging",
    store:new MemoryStore()
  };
}

function configuration(overrides={}){
  return {
    rentCents:155000,
    acceptingInquiries:true,
    moveInStatus:"future",
    availableFrom:"2026-12-26",
    acceptingTourRequests:true,
    acceptingApplications:false,
    listingUrl:null,
    confirmed:true,
    expectedVersion:null,

    financialConfiguration:
      defaultDearbornFinancialConfiguration(),

    ...overrides
  };
}

function save(crm,input,id="ziegler-home"){
  return updateOffering(
    crm,id,input,{actor:ACTOR}
  );
}

describe("Managed Dearborn financial authority",()=>{

  test("initial configuration preserves approved pricing",async()=>{
    const crm=fixture();

    const row=await getOffering(
      crm,"ziegler-home"
    );

    expect(row.financialConfiguration)
      .toEqual(
        defaultDearbornFinancialConfiguration()
      );

    expect(row.financialConfigurationPublished)
      .toBe(false);
  });

  test("persists complete published pricing",async()=>{
    const crm=fixture();

    const row=await save(
      crm,
      configuration({
        rentCents:160000,

        financialConfiguration:{
          ...defaultDearbornFinancialConfiguration(),
          depositCents:140000,
          monthlyPetRentCents:12500
        }
      })
    );

    expect(row.rentCents).toBe(160000);

    expect(row.financialConfiguration)
      .toMatchObject({
        depositCents:140000,
        monthlyPetRentCents:12500
      });

    expect(row.financialConfigurationPublished)
      .toBe(true);
  });

  test("agent inventory reads published financial changes",async()=>{
    const crm=fixture();

    const first=await save(
      crm,configuration()
    );

    await save(
      crm,
      configuration({
        expectedVersion:first.version,
        rentCents:160000,
        financialConfiguration:{
          ...defaultDearbornFinancialConfiguration(),
          monthlyPetRentCents:12500,
          depositCents:140000
        }
      })
    );

    const inventory=await readAgentInventory(crm);

    const home=inventory.find(
      row=>row.offeringId==="ziegler-home"
    );

    expect(home.monthlyRent).toBe(1600);

    expect(home.financialConfiguration)
      .toMatchObject({
        monthlyPetRentCents:12500,
        depositCents:140000
      });

    expect(home.financialConfigurationPublished)
      .toBe(true);
  });

  test("stale financial updates cannot overwrite newer pricing",async()=>{
    const crm=fixture();

    const first=await save(
      crm,configuration()
    );

    await save(
      crm,configuration({
        expectedVersion:first.version,
        rentCents:160000
      })
    );

    await expect(
      save(crm,configuration({
        expectedVersion:first.version,
        rentCents:170000
      }))
    ).rejects.toHaveProperty("status",409);
  });

  test("financial configuration and audit are committed together",async()=>{
    const crm=fixture();

    await save(crm,configuration());

    const audits=await crm.store.list("audits");

    expect(audits).toHaveLength(1);

    expect(audits[0]).toMatchObject({
      type:"rental-inventory-updated",

      details:{
        offeringId:"ziegler-home",

        next:{
          rentCents:155000,
          financialConfiguration:{
            depositCents:150000
          }
        }
      }
    });
  });

  test("invalid pricing cannot create an audit or record",async()=>{
    const crm=fixture();

    await expect(
      save(crm,configuration({
        financialConfiguration:{
          ...defaultDearbornFinancialConfiguration(),
          depositCents:999999
        }
      }))
    ).rejects.toHaveProperty("status",400);

    expect(
      await crm.store.list("audits")
    ).toHaveLength(0);

    expect(
      await crm.store.get(
        "rentalinventory","ziegler-home"
      )
    ).toBeFalsy();
  });

  test("legacy inventory update preserves published financial fields",async()=>{
    const crm=fixture();

    const first=await save(
      crm,configuration({
        financialConfiguration:{
          ...defaultDearbornFinancialConfiguration(),
          monthlyPetRentCents:12500
        }
      })
    );

    const legacy=configuration({
      expectedVersion:first.version,
      acceptingTourRequests:false
    });

    delete legacy.financialConfiguration;

    const next=await save(crm,legacy);

    expect(next.financialConfiguration)
      .toMatchObject({
        monthlyPetRentCents:12500
      });

    expect(next.financialConfigurationPublished)
      .toBe(true);
  });

  test("legacy save does not silently publish draft pricing",async()=>{
    const crm=fixture();

    const legacy=configuration();

    delete legacy.financialConfiguration;

    const row=await save(crm,legacy);

    expect(row.financialConfigurationPublished)
      .toBe(false);
  });

  test("Detroit cannot receive the Dearborn configuration",async()=>{
    const crm=fixture();

    await expect(
      save(crm,configuration(),"virginia-2a")
    ).rejects.toHaveProperty("status",400);

    const row=await getOffering(
      crm,"virginia-2a"
    );

    expect(row)
      .not.toHaveProperty("financialConfiguration");
  });

  test("published projection excludes private staff metadata",async()=>{
    const crm=fixture();

    const row=await save(
      crm,configuration()
    );

    const projected=publicOffering(row);

    expect(projected)
      .not.toHaveProperty("version");

    expect(projected)
      .not.toHaveProperty("updatedBy");

    expect(projected)
      .not.toHaveProperty("scope");

    expect(projected.financialConfiguration)
      .not.toHaveProperty("updatedBy");
  });

  test("unauthorized staff cannot publish pricing",async()=>{
    const crm=fixture();

    await expect(
      updateOffering(
        crm,"ziegler-home",
        configuration(),
        {actor:"anonymous"}
      )
    ).rejects.toHaveProperty("status",403);
  });

  test("published pricing cannot be erased using null",async()=>{
    const crm=fixture();

    const first=await save(
      crm,configuration()
    );

    await expect(
      save(crm,configuration({
        expectedVersion:first.version,
        financialConfiguration:null
      }))
    ).rejects.toHaveProperty("status",400);

    const row=await getOffering(
      crm,"ziegler-home"
    );

    expect(row.financialConfigurationPublished)
      .toBe(true);
  });

  test("base rent edits revalidate the security deposit",async()=>{
    const crm=fixture();

    const first=await save(
      crm,configuration()
    );

    const legacy=configuration({
      expectedVersion:first.version,
      rentCents:90000
    });

    delete legacy.financialConfiguration;

    await expect(
      save(crm,legacy)
    ).rejects.toHaveProperty("status",400);
  });

});
