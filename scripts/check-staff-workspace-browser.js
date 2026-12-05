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

function dashboard(){
  return {
    workspace:"live",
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

  if(url.pathname==="/api/staff/dashboard"){
    value=dashboard();
  }else if(url.pathname==="/api/staff/prospects/templates"){
    value={templates:[]};
  }else if(url.pathname==="/api/staff/prospects/property-catalog"){
    value={records:[],existingOfferings:[]};
  }else{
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
