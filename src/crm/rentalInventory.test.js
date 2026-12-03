"use strict";

const {MemoryStore} = require("./storage");

const {
  listOfferings,
  getOffering,
  updateOffering,
  publicOffering
} = require("./rentalInventory");

const ACTOR =
  "staff:accounts.google.com:123456789012";

function fixture() {
  return {
    scope:"rental-staging",
    store:new MemoryStore()
  };
}

function update(overrides={}) {
  return {
    rentCents:70000,
    acceptingInquiries:true,
    moveInStatus:"future",
    availableFrom:"2026-12-28",
    acceptingTourRequests:true,
    acceptingApplications:true,
    listingUrl:
      "https://www.zillow.com/homedetails/example/123_zpid/",
    confirmed:true,
    expectedVersion:null,
    ...overrides
  };
}

async function save(crm,body=update(),id="virginia-2b") {
  return updateOffering(crm,id,body,{actor:ACTOR});
}

describe("Dynamic rental inventory",()=>{

  test("has three independent rental offerings",async()=>{
    const crm=fixture();

    const rows=await listOfferings(crm);

    expect(rows.map(r=>r.offeringId)).toEqual([
      "ziegler-home",
      "virginia-2a",
      "virginia-2b"
    ]);
  });

  test("Dearborn retains existing configured rent",async()=>{
    const row=await getOffering(
      fixture(),"ziegler-home"
    );

    expect(row.rentCents).toBe(155000);
    expect(row.rentalType).toBe("entire-residence");
  });

  test("Detroit rooms are separate shared residence offerings",
    async()=>{
      const crm=fixture();

      for(const id of ["virginia-2a","virginia-2b"]){
        const row=await getOffering(crm,id);

        expect(row.propertyId).toBe("virginia");
        expect(row.rentalType).toBe("private-bedroom");
        expect(row.sharedResidence).toBe(true);
      }
    }
  );

  test("room 2A does not inherit room 2B rent",async()=>{
    const crm=fixture();

    await save(crm);

    const a=await getOffering(crm,"virginia-2a");
    const b=await getOffering(crm,"virginia-2b");

    expect(a.rentCents).toBeNull();
    expect(b.rentCents).toBe(70000);
  });

  test("unconfigured room does not invent availability",async()=>{
    const row=await getOffering(
      fixture(),"virginia-2b"
    );

    expect(row.moveInStatus).toBe("unknown");
    expect(row.acceptingTourRequests).toBe(false);
    expect(row.acceptingApplications).toBe(false);
  });

  test("persists approved inventory configuration",async()=>{
    const crm=fixture();

    await save(crm);

    const row=await getOffering(crm,"virginia-2b");

    expect(row).toMatchObject({
      rentCents:70000,
      acceptingInquiries:true,
      moveInStatus:"future",
      availableFrom:"2026-12-28",
      acceptingTourRequests:true,
      acceptingApplications:true
    });

    expect(typeof row.version).toBe("string");
  });

  test("price updates are read without restarting",async()=>{
    const crm=fixture();

    await save(crm);

    const first=await getOffering(
      crm,"virginia-2b"
    );

    await save(crm,update({
      rentCents:72500,
      expectedVersion:first.version
    }));

    const next=await getOffering(
      crm,"virginia-2b"
    );

    expect(next.rentCents).toBe(72500);
    expect(next.version).not.toBe(first.version);
  });

  test("tour requests are independent of move-in date",
    async()=>{
      const crm=fixture();

      await save(crm);

      const row=await getOffering(
        crm,"virginia-2b"
      );

      expect(row.moveInStatus).toBe("future");
      expect(row.acceptingTourRequests).toBe(true);
    }
  );

  test("applications can open before move-in",async()=>{
    const crm=fixture();

    await save(crm);

    const row=await getOffering(
      crm,"virginia-2b"
    );

    expect(row.moveInStatus).toBe("future");
    expect(row.acceptingApplications).toBe(true);
  });

  test("keeps atomic audit history",async()=>{
    const crm=fixture();

    await save(crm);

    const first=await getOffering(
      crm,"virginia-2b"
    );

    await save(crm,update({
      rentCents:75000,
      expectedVersion:first.version
    }));

    const audits=await crm.store.list("audits");

    expect(audits).toHaveLength(2);

    expect(audits[1]).toMatchObject({
      actor:ACTOR,
      type:"rental-inventory-updated",
      details:{
        offeringId:"virginia-2b",
        previous:{rentCents:70000},
        next:{rentCents:75000}
      }
    });
  });

  test("stale edit cannot overwrite current inventory",
    async()=>{
      const crm=fixture();

      await save(crm);

      const before=await getOffering(
        crm,"virginia-2b"
      );

      await save(crm,update({
        rentCents:75000,
        expectedVersion:before.version
      }));

      await expect(save(crm,update({
        rentCents:65000,
        expectedVersion:before.version
      }))).rejects.toHaveProperty("status",409);

      expect(
        (await getOffering(crm,"virginia-2b"))
          .rentCents
      ).toBe(75000);

      expect(
        await crm.store.list("audits")
      ).toHaveLength(2);
    }
  );

  test("rejects unknown offering",async()=>{
    await expect(
      getOffering(fixture(),"unknown")
    ).rejects.toHaveProperty("status",400);
  });

  test("requires explicit owner confirmation",async()=>{
    await expect(save(
      fixture(),update({confirmed:false})
    )).rejects.toHaveProperty("status",400);
  });

  test("rejects unverified actor",async()=>{
    await expect(updateOffering(
      fixture(),
      "virginia-2b",
      update(),
      {actor:"anonymous"}
    )).rejects.toHaveProperty("status",403);
  });

  test.each([
    -1,0,1.5,"70000",NaN,Infinity,100000001
  ])("rejects invalid rent %p",async rentCents=>{
    await expect(save(
      fixture(),update({rentCents})
    )).rejects.toHaveProperty("status",400);
  });

  test.each([
    "tomorrow",
    "2026-02-30",
    "2026-13-01",
    "2026-12-32",
    "2026-1-1"
  ])("rejects invalid date %p",async availableFrom=>{
    await expect(save(
      fixture(),update({availableFrom})
    )).rejects.toHaveProperty("status",400);
  });

  test("future availability requires a date",async()=>{
    await expect(save(
      fixture(),update({availableFrom:null})
    )).rejects.toHaveProperty("status",400);
  });

  test.each([
    "http://www.zillow.com/homedetails/example/",
    "https://zillow.com.evil.test/homedetails/example/",
    "https://evil.test/",
    "https://www.zillow.com@evil.test/",
    "https://user@www.zillow.com/homedetails/example/",
    "https://www.zillow.com:444/homedetails/example/",
    "https://www.zillow.com/"
  ])("rejects unsafe listing URL %p",async listingUrl=>{
    await expect(save(
      fixture(),update({listingUrl})
    )).rejects.toHaveProperty("status",400);
  });

  test("open applications require a verified listing",
    async()=>{
      await expect(save(
        fixture(),update({listingUrl:null})
      )).rejects.toHaveProperty("status",400);
    }
  );

  test("rejects unknown update fields",async()=>{
    await expect(save(
      fixture(),update({
        propertyId:"ziegler"
      })
    )).rejects.toHaveProperty("status",400);
  });

  test("closed applications do not expose application links",
    async()=>{
      const crm=fixture();

      await save(crm,update({
        acceptingApplications:false
      }));

      const row=await getOffering(
        crm,"virginia-2b"
      );

      expect(publicOffering(row).listingUrl).toBeNull();
    }
  );

  test("public projection excludes private metadata",
    async()=>{
      const crm=fixture();

      await save(crm);

      const row=publicOffering(
        await getOffering(crm,"virginia-2b")
      );

      expect(row).not.toHaveProperty("updatedBy");
      expect(row).not.toHaveProperty("version");
      expect(row).not.toHaveProperty("scope");
    }
  );

  test("inventory updates do not modify prospect records",
    async()=>{
      const crm=fixture();

      await crm.store.create(
        "engagements","fictional-engagement",{
          quotedRentCents:70000
        }
      );

      await save(crm,update({rentCents:75000}));

      const prospect=await crm.store.get(
        "engagements","fictional-engagement"
      );

      expect(prospect.value.quotedRentCents)
        .toBe(70000);
    }
  );

  test("cross-scope stored configuration is rejected",
    async()=>{
      const crm=fixture();

      await save(crm);

      const row=await crm.store.get(
        "rentalinventory","virginia-2b"
      );

      await crm.store.replace(
        "rentalinventory","virginia-2b",
        {...row.value,scope:"rental-live"},
        row.version
      );

      await expect(
        getOffering(crm,"virginia-2b")
      ).rejects.toThrow();
    }
  );

});
