"use strict";

const fs=require("node:fs");
const http=require("node:http");
const assert=require("node:assert/strict");
const {chromium}=require("@playwright/test");

const html=fs.readFileSync(
  "public/staff.html","utf8"
);

const firstId="e_"+"1".repeat(40);
const secondId="e_"+"2".repeat(40);

const pipeline=[
  {
    id:firstId,
    property:"virginia",
    stage:"CONTACT_CAPTURED",
    interest:"Room 2A",
    nextAction:"Review inquiry",
    createdAt:"2026-12-04T12:00:00Z",
    updatedAt:"2026-12-04T12:00:00Z",
    contact:{
      name:"Fictional First",
      email:"first@example.test",
      consent:{recording:true}
    }
  },
  {
    id:secondId,
    property:"ziegler",
    stage:"TOUR_CANCELLED",
    interest:"Rental inquiry",
    nextAction:"Review tour",
    createdAt:"2026-12-04T12:00:00Z",
    updatedAt:"2026-12-04T12:00:00Z",
    contact:{
      name:"Fictional Second",
      email:"second@example.test",
      consent:{recording:true}
    }
  }
];

let ownerEnabled=true;
let leaseEnabled=false;
let workspaceMode="live";

function dashboard(){
  return {
    workspace:workspaceMode,
    actionsEnabled:false,
    ownerProspectsEnabled:ownerEnabled,
    fullContactEditEnabled:ownerEnabled,
    manualToursEnabled:ownerEnabled,
    prospectArchiveEnabled:ownerEnabled,
    combinedFGHEnabled:ownerEnabled,
    personalizedLinksEnabled:ownerEnabled,
    rentalInventoryEnabled:ownerEnabled,
    propertyApplicationLinksEnabled:false,
    leaseOwnerWorkflowEnabled:leaseEnabled,
    pipeline,
    tasks:[],
    reminders:[],
    attention:{newInquiryCount:1},
    overview:{
      total:pipeline.length,
      scheduled:pipeline.filter(
        e=>e.stage==="TOUR_SCHEDULED"
      ).length,
      needsAttention:1,
      byProperty:{virginia:1,ziegler:1},
      byStage:Object.fromEntries(
        pipeline.map(e=>[e.stage,1])
      )
    }
  };
}

const server=http.createServer((req,res)=>{

  const url=new URL(
    req.url,"http://localhost"
  );

  if(url.pathname==="/staff"){
    res.writeHead(200,{
      "Content-Type":"text/html; charset=utf-8"
    });

    return res.end(html);
  }

  if(url.pathname==="/api/staff/message-templates.js"){

    res.writeHead(200,{
      "Content-Type":"application/javascript"
    });

    return res.end(fs.readFileSync(
      "public/staff-message-templates.js","utf8"
    ));
  }

  let value;

  // This fixture must never perform real writes.
  if(req.method!=="GET"){
    res.writeHead(405,{
      "Content-Type":"application/json"
    });

    return res.end(JSON.stringify({
      error:"Browser fixture is read-only"
    }));
  }

  if(url.pathname==="/favicon.ico"){
    res.writeHead(204);
    return res.end();
  }

  if(url.pathname==="/api/staff/dashboard"){
    value=dashboard();
  }else if(url.pathname==="/api/staff/prospects/templates"){
    value={templates:[]};
  }else if(url.pathname==="/api/staff/prospects/property-catalog"){
    value={records:[],existingOfferings:[]};

  }else if(url.pathname==="/api/staff/rental-inventory"){

    value={
      offerings:[
        {
          offeringId:"virginia-2a",
          label:"Detroit Room 2A",
          sharedResidence:true,
          rentCents:60000,
          moveInStatus:"future",
          availableFrom:"2027-01-01",
          acceptingInquiries:true,
          acceptingTourRequests:true,
          acceptingApplications:false,
          listingUrl:null,
          version:1
        },
        {
          offeringId:"ziegler-home",
          label:"Dearborn Heights",
          sharedResidence:false,
          rentCents:155000,
          moveInStatus:"available",
          availableFrom:null,
          acceptingInquiries:true,
          acceptingTourRequests:true,
          acceptingApplications:false,
          listingUrl:null,
          version:1
        }
      ]
    };

  }else if(
    url.pathname===
      "/api/staff/prospects/by-engagement/"+firstId ||
    url.pathname===
      "/api/staff/prospects/by-engagement/"+secondId
  ){

    const entry=pipeline.find(
      item=>url.pathname.endsWith(item.id)
    );

    value={
      engagementId:entry.id,
      name:entry.contact.name,
      email:entry.contact.email,
      phone:"",
      version:1
    };

  }else{
    console.log(
      "UNIMPLEMENTED_FIXTURE_ENDPOINT:",
      req.method,url.pathname
    );
    // No mutation endpoint is available in this fixture.
    res.writeHead(404,{
      "Content-Type":"application/json"
    });

    return res.end(JSON.stringify({
      error:"Fixture endpoint unavailable"
    }));
  }

  res.writeHead(200,{
    "Content-Type":"application/json"
  });

  res.end(JSON.stringify(value));
});

async function main(){

  await new Promise(resolve=>
    server.listen(0,"127.0.0.1",resolve)
  );

  let browser;

  try{

    browser=await chromium.launch({
      headless:true,
      args:["--no-sandbox"]
    });

    const page=await browser.newPage({
      viewport:{width:1440,height:900}
    });

    const errors=[];

    page.on("pageerror",error=>{
      errors.push(error.message);
    });

    const url=
      "http://127.0.0.1:"+
      server.address().port+"/staff";

    page.on("console",entry=>{
      if(["error","warning"].includes(entry.type())){
        console.log(
          "BROWSER_CONSOLE:",entry.type(),entry.text()
        );
      }
    });

    page.on("pageerror",error=>{
      console.log(
        "BROWSER_EXCEPTION:",error.stack || error.message
      );
    });

    page.on("requestfailed",request=>{
      console.log(
        "REQUEST_FAILED:",
        request.url(),
        request.failure()
      );
    });

    await page.goto(url);

    try{
      await page.waitForSelector(
        ".workspace-prospect-table",
        {timeout:8000}
      );
    }catch(error){

      const state=await page.evaluate(()=>{

        const q=id=>document.getElementById(id);

        const table=document.querySelector(
          ".workspace-prospect-table"
        );

        return {
          documentReady:document.readyState,

          dashboardMessage:
            q("message")?.textContent,

          workspaceInitialized:
            q("staffWorkspaceRoot")
              ?.dataset.workspaceReady,

          activeWorkspace:
            q("staffWorkspaceRoot")
              ?.dataset.activeWorkspace,

          pageTitle:
            q("workspacePageTitle")?.textContent,

          tableExists:Boolean(table),

          prospectCardCount:
            document.querySelectorAll(
              ".staff-prospect-card"
            ).length,

          pipelineRows:
            q("pipeline")?.children.length,

          overview:
            q("overview")?.textContent,

          pipelineWorkspaceHidden:
            q("workspace-pipeline")?.hidden,

          ownerSectionHidden:
            q("ownerProspectSection")?.hidden,

          workspacePanelCount:
            document.querySelectorAll(
              ".workspace-panel"
            ).length,

          visibleText:
            document.body.innerText.slice(0,3000)
        };
      });

      console.log(
        "BROWSER_STATE:",
        JSON.stringify(state,null,2)
      );

      console.log(
        "CAPTURED_RUNTIME_ERRORS:",
        JSON.stringify(errors)
      );

      throw error;
    }

    await page.waitForFunction(()=>
      document.getElementById(
        "message"
      ).textContent.startsWith("Loaded ")
    );

    assert.equal(
      await page.locator(
        "#staffWorkspaceRoot"
      ).getAttribute("data-active-workspace"),
      "pipeline"
    );

    assert.equal(
      await page.locator(
        ".workspace-prospect-table tbody tr"
      ).count(),2
    );

    assert.equal(
      await page.locator(
        ".workspace-prospect-detail h3"
      ).textContent(),
      "Fictional First"
    );

    console.log("DEFAULT_DENSE_PIPELINE_PASS");

    await page.getByRole("button",{
      name:"Fictional Second",exact:true
    }).click();

    assert.equal(
      await page.locator(
        ".workspace-prospect-detail h3"
      ).textContent(),
      "Fictional Second"
    );

    console.log("SELECTED_PROSPECT_PANEL_PASS");

    const search=page.getByRole("searchbox",{
      name:"Search prospects"
    });

    await search.fill("Fictional First");

    assert.equal(
      await page.locator(
        ".workspace-prospect-table tbody tr:visible"
      ).count(),1
    );

    await search.fill("");

    assert.equal(
      await page.locator(
        ".workspace-prospect-table tbody tr:visible"
      ).count(),2
    );

    console.log("LOCAL_PROSPECT_SEARCH_PASS");

    await page.locator(
      ".workspace-prospect-detail"
    ).getByRole("button",{
      name:"Edit contact",exact:true
    }).click();

    await page.waitForSelector(
      ".workspace-inline-editor"
    );

    await page.waitForFunction(()=>
      document.getElementById("ownerEditName")
        .value==="Fictional Second"
    );

    assert.equal(
      await page.locator(
        ".workspace-inline-editor #ownerEditContactForm"
      ).isVisible(),true
    );

    assert.equal(
      await page.locator("#workspacePageTitle")
        .textContent(),"Pipeline"
    );

    console.log("CONTEXTUAL_INLINE_CONTACT_EDIT_PASS");

    await page.locator(
      ".workspace-inline-editor"
    ).getByRole("button",{
      name:"Close",exact:true
    }).click();

    assert.equal(
      await page.locator(
        ".workspace-inline-editor"
      ).count(),0
    );

    assert.equal(
      await page.locator(
        "#ownerProspectSection #ownerEditSelection"
      ).count(),1
    );

    console.log("INLINE_EDITOR_RESTORATION_PASS");


    for(const name of [
      "Tours","Messages","Properties",
      "Leases","Archive","Pipeline"
    ]){

      await page.getByRole("navigation",{
        name:"Staff workspaces"
      }).getByRole("button",{
        name,exact:true
      }).click();

      assert.equal(
        await page.locator(
          "#workspacePageTitle"
        ).textContent(),name
      );

      assert.equal(
        await page.locator(
          ".workspace-panel:visible"
        ).count(),1
      );

      console.log("WORKSPACE_NAVIGATION_PASS:",name);
    }

    await page.getByRole("navigation",{
      name:"Staff workspaces"
    }).getByRole("button",{
      name:"Leases",exact:true
    }).click();

    assert.equal(
      await page.locator(
        "#workspaceLeaseUnavailable"
      ).isVisible(),true
    );

    assert.equal(
      await page.locator(
        "#leaseOwnerSection"
      ).isVisible(),false
    );

    console.log("DISABLED_LEASE_EMPTY_STATE_PASS");

    leaseEnabled=true;

    await page.locator("#refresh").click();

    await page.waitForFunction(()=>
      document.getElementById("message")
        .textContent.startsWith("Loaded ")
    );

    assert.equal(
      await page.locator(
        "#leaseOwnerSection"
      ).isVisible(),true
    );

    assert.equal(
      await page.locator(
        "#workspaceLeaseUnavailable"
      ).isVisible(),false
    );

    console.log("ENABLED_LEASE_WORKSPACE_PASS");

    await page.getByRole("navigation",{
      name:"Staff workspaces"
    }).getByRole("button",{
      name:"Pipeline",exact:true
    }).click();

    await page.locator(
      ".workspace-prospect-detail"
    ).getByRole("button",{
      name:"Manage tour",exact:true
    }).click();

    assert.equal(
      await page.locator(
        "#workspacePageTitle"
      ).textContent(),"Tours"
    );

    assert.equal(
      await page.locator(
        "#manualTourProspect"
      ).inputValue(),secondId
    );

    assert.equal(
      await page.locator(
        "#ownerAddProspectPanel"
      ).isVisible(),false
    );

    console.log("CONTEXTUAL_TOUR_NAVIGATION_PASS");

    await page.getByRole("navigation",{
      name:"Staff workspaces"
    }).getByRole("button",{
      name:"Pipeline",exact:true
    }).click();

    await page.locator(
      ".workspace-prospect-detail"
    ).getByRole("button",{
      name:"Message",exact:true
    }).click();

    assert.equal(
      await page.locator(
        "#personalizedProspectSelect"
      ).inputValue(),secondId
    );

    assert.equal(
      await page.locator(
        "#personalizedProspectSelect"
      ).isVisible(),true
    );

    console.log("CONTEXTUAL_MESSAGE_NAVIGATION_PASS");

    await page.getByRole("button",{
      name:"Standard templates",exact:true
    }).click();

    assert.equal(
      await page.locator(
        "#communicationCenter"
      ).isVisible(),true
    );

    console.log("STANDARD_TEMPLATE_VIEW_PASS");

    await page.getByRole("navigation",{
      name:"Staff workspaces"
    }).getByRole("button",{
      name:"Properties",exact:true
    }).click();

    const properties=page.locator(
      "#workspace-properties"
    );

    await properties.getByRole("button",{
      name:"Inventory",exact:true
    }).click();

    await page.locator("#inventoryLoad").click();

    await page.waitForSelector(
      ".workspace-inventory-layout"
    );

    assert.equal(
      await page.locator(
        ".workspace-inventory-detail article"
      ).count(),1
    );

    assert.equal(
      await page.locator(
        ".workspace-inventory-detail h3"
      ).textContent(),"Detroit Room 2A"
    );

    await page.locator(
      ".workspace-inventory-list"
    ).getByRole("button",{
      name:/Dearborn Heights/
    }).click();

    assert.equal(
      await page.locator(
        ".workspace-inventory-detail h3"
      ).textContent(),"Dearborn Heights"
    );

    console.log("SELECTED_PROPERTY_INSPECTOR_PASS");

    for(const [label,id] of [
      ["Properties & units","catalog"],
      ["Room assignments","assignments"],
      ["Application links","links"],
      ["Inventory","inventory"]
    ]){

      await properties.getByRole("button",{
        name:label,exact:true
      }).click();

      assert.equal(
        await properties.locator(
          '.workspace-subview[data-subview="'+id+'"]'
        ).evaluate(element=>element.hidden),
        false
      );

      assert.equal(
        await properties.locator(
          ".workspace-subview:not([hidden])"
        ).count(),1
      );

      console.log("PROPERTY_SUBVIEW_PASS:",label);
    }

    await page.getByRole("navigation",{
      name:"Staff workspaces"
    }).getByRole("button",{
      name:"Archive",exact:true
    }).click();

    const archive=page.locator(
      "#workspace-archive"
    );

    await archive.getByRole("button",{
      name:"Archived records",exact:true
    }).click();

    assert.equal(
      await archive.locator(
        '.workspace-subview[data-subview="archived"]'
      ).isVisible(),true
    );

    await archive.getByRole("button",{
      name:"Archive a prospect",exact:true
    }).click();

    assert.equal(
      await page.locator(
        "#archiveProspectSelection"
      ).isVisible(),true
    );

    console.log("ARCHIVE_SUBNAVIGATION_PASS");

    const guidance=await page.evaluate(()=>{

      const host=document.createElement("div");

      renderArchiveResolution(
        host,
        "Resolve the active tour appointment first",
        "TOUR_SCHEDULED",
        "e_"+"2".repeat(40)
      );

      return {
        text:host.textContent,
        action:host.querySelector("button")
          ?.textContent
      };
    });

    assert.match(
      guidance.text,
      /record its actual outcome/
    );

    assert.equal(
      guidance.action,"Manage appointment"
    );

    console.log("ARCHIVE_RESOLUTION_GUIDANCE_PASS");


    await page.getByRole("navigation",{
      name:"Staff workspaces"
    }).getByRole("button",{
      name:"Pipeline",exact:true
    }).click();

    // Simulate a successful update to the authoritative
    // server-side dashboard data.
    pipeline[1].stage="TOUR_SCHEDULED";

    await page.locator("#refresh").click();

    await page.waitForFunction(()=>
      document.getElementById(
        "message"
      ).textContent.startsWith("Loaded ")
    );

    assert.equal(
      await page.locator(
        ".workspace-prospect-detail h3"
      ).textContent(),
      "Fictional Second"
    );

    assert.match(
      await page.locator(
        ".workspace-prospect-detail"
      ).textContent(),
      /TOUR SCHEDULED/
    );

    assert.match(
      await page.locator("#overview").textContent(),
      /Tours scheduled1/
    );

    console.log("REFRESH_AND_SELECTION_RETENTION_PASS");

    await page.locator(
      "#workspaceQuickAddProspect"
    ).click();

    assert.equal(
      await page.locator(
        "#ownerAddProspectPanel"
      ).getAttribute("open"),""
    );

    assert.equal(
      await page.locator(
        "#ownerProspectName"
      ).isVisible(),true
    );

    console.log("QUICK_ADD_PROSPECT_PASS");

    assert.equal(
      await page.locator(
        "#workspaceDrawer"
      ).evaluate(dialog=>dialog.open),
      true
    );

    assert.equal(
      await page.locator(
        "#workspaceDrawer #ownerAddProspectPanel"
      ).count(),1
    );

    await page.locator(
      "#workspaceDrawer"
    ).getByRole("button",{
      name:"Close",exact:true
    }).click();

    await page.waitForFunction(()=>
      !document.getElementById(
        "workspaceDrawer"
      ).open
    );

    assert.equal(
      await page.locator(
        "#ownerProspectSection #ownerAddProspectPanel"
      ).count(),1
    );

    console.log("DRAWER_OPEN_CLOSE_RESTORE_PASS");

    const shell=await page.evaluate(()=>{

      const content=document.querySelector(
        ".workspace-content"
      );

      return {
        viewport:window.innerHeight,
        shell:document.querySelector(
          ".workspace-shell"
        ).clientHeight,
        contentOverflow:
          getComputedStyle(content).overflowY,
        pageOverflow:
          getComputedStyle(
            document.documentElement
          ).overflowY
      };
    });

    assert.ok(
      shell.shell<=shell.viewport+2
    );

    assert.equal(
      shell.contentOverflow,"auto"
    );

    assert.equal(
      shell.pageOverflow,"hidden"
    );

    console.log("INDEPENDENT_WORKSPACE_SCROLL_PASS");


    await page.setViewportSize({
      width:390,height:844
    });

    const dimensions=await page.evaluate(()=>({
      width:document.documentElement.clientWidth,
      scroll:document.documentElement.scrollWidth
    }));

    assert.ok(
      dimensions.scroll<=dimensions.width+2,
      JSON.stringify(dimensions)
    );

    console.log("MOBILE_LAYOUT_PASS");

    ownerEnabled=false;

    await page.locator("#refresh").click();

    await page.waitForFunction(()=>
      document.getElementById(
        "message"
      ).textContent.startsWith("Loaded ")
    );

    assert.equal(
      await page.locator(
        "#workspaceQuickAddProspect"
      ).isVisible(),false
    );

    assert.equal(
      await page.locator(
        "#ownerProspectSection"
      ).isVisible(),false
    );

    assert.equal(
      await page.locator(
        ".workspace-prospect-actions"
      ).count(),0
    );

    console.log("FEATURE_GATE_VISIBILITY_PASS");



    await page.setViewportSize({
      width:1440,height:900
    });

    workspaceMode="staging";
    ownerEnabled=true;

    await page.locator("#refresh").click();

    await page.waitForFunction(()=>
      document.getElementById("message")
        .textContent.startsWith("Loaded ")
    );

    assert.equal(
      await page.locator(
        ".workspace-prospect-table tbody tr"
      ).count(),2
    );

    assert.equal(
      await page.locator(
        "#legacyPipelineTable"
      ).isVisible(),false
    );

    console.log("STAGING_DENSE_PIPELINE_PASS");

    assert.deepEqual(errors,[]);

    console.log("BROWSER_RUNTIME_ERRORS: 0");
    console.log("PHASE26_5_BROWSER_ACCEPTANCE_PASS");

  }finally{

    if(browser)await browser.close();

    await new Promise(resolve=>
      server.close(resolve)
    );
  }
}

main().catch(error=>{
  console.error(error);
  process.exitCode=1;
});
