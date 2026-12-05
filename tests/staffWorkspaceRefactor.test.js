"use strict";

const fs=require("node:fs");

const html=fs.readFileSync(
  "public/staff.html","utf8"
);

const css=fs.readFileSync(
  "public/staff-workspace.css","utf8"
);

const controller=fs.readFileSync(
  "public/staff-workspace.js","utf8"
);

test("workspace controller and styles are embedded",()=>{
  expect(html).toContain(controller);
  expect(html).toContain(css);
  expect(html).toContain(
    "initializeStaffWorkspace();"
  );
});

test("all six navigation workspaces exist",()=>{
  for(const workspace of [
    "pipeline","tours","messages",
    "properties","leases","archive"
  ]){
    expect(controller).toContain(
      'id:"'+workspace+'"'
    );
  }
});

test("pipeline is the default workspace",()=>{
  expect(controller).toContain(
    'navigate("pipeline");'
  );
});

test("navigation provides accessible state",()=>{
  expect(controller).toContain('"aria-current"');
  expect(controller).toContain('"aria-controls"');
  expect(controller).toContain('"Staff workspaces"');
});

test("existing operational controls remain present",()=>{
  for(const id of [
    "ownerProspectSection",
    "manualTourProspect",
    "archiveProspectSelection",
    "personalizedProspectSelect",
    "rentalInventorySection",
    "leaseOwnerSection",
    "prospectCards",
    "overview",
    "staffTaskCards"
  ]){
    expect(html).toContain('id="'+id+'"');
  }
});

test("manual tour updates refresh the dashboard",()=>{
  const start=html.indexOf(
    'q("manualTourForm").addEventListener'
  );

  const end=html.indexOf(
    "let archiveAvailable",start
  );

  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);

  const section=html.slice(start,end);

  expect(section).toContain("await reload();");

  expect(section).toContain(
    "Appointment saved. Pipeline refreshed."
  );

  expect(section).not.toContain(
    "Appointment saved. Refresh records"
  );
});

test("owner controls retain their feature-gated parent",()=>{
  expect(controller).toContain(
    "panels[id].prepend(ownerSection)"
  );

  expect(controller).toContain(
    "ownerHome.appendChild(ownerSection)"
  );

  expect(css).toContain("[hidden]");
});

test("workspace supports desktop and mobile layouts",()=>{
  expect(css).toContain(
    "@media (max-width: 700px)"
  );

  expect(css).toContain(
    "@media (min-width: 1250px)"
  );

  expect(css).toContain(":focus-visible");
});

test("milestone controls are available on demand",()=>{
  expect(html).toContain(
    'milestone.className="workspace-milestone"'
  );

  expect(html).toContain(
    'milestoneSummary.textContent="Manage rental progress"'
  );

  expect(html).toContain(
    "milestone.append("
  );

  expect(html).toContain(
    "card.appendChild(milestone)"
  );
});

test("quick prospect creation preserves the existing form",()=>{
  expect(controller).toContain(
    'addProspect.id="workspaceQuickAddProspect"'
  );

  expect(controller).toContain(
    'byId("ownerAddProspectPanel")'
  );

  expect(controller).toContain(
    "if(owner.hidden || form.hidden)return;"
  );

  expect(html).toContain(
    "data.ownerProspectsEnabled!==true"
  );
});

test("prospect stage styling distinguishes operational states",()=>{
  for(const stage of [
    "TOUR_SCHEDULED",
    "CONTACT_CAPTURED",
    "APPROVED"
  ]){
    expect(css).toContain(
      'data-prospect-stage="'+stage+'"'
    );
  }

  expect(html).toContain(
    "card.dataset.prospectStage=e.stage"
  );
});

test("dense pipeline retains selected prospect controls",()=>{
  expect(controller).toContain(
    "function renderWorkspaceProspects(entries)"
  );

  expect(controller).toContain(
    "detail.replaceChildren(available.get(id))"
  );

  expect(controller).toContain(
    "workspaceSelectedProspect=id"
  );

  expect(controller).toContain(
    "available.has(workspaceSelectedProspect)"
  );

  expect(html).toContain(
    "renderWorkspaceProspects(filtered)"
  );
});

test("message workspace preserves existing composers",()=>{
  expect(controller).toContain(
    "function initializeWorkspaceMessages()"
  );

  expect(controller).toContain(
    '["Personalized responses",custom]'
  );

  expect(controller).toContain(
    '["Standard templates",builtIn]'
  );

  expect(controller).toContain(
    "if(index===0 && custom.hidden)"
  );
});

test("contextual contact and inquiry actions load records",()=>{
  expect(controller).toContain(
    'ownerEditSelection:"ownerLoadContact"'
  );

  expect(controller).toContain(
    'engagementEditSelection:"engagementEditLoad"'
  );

  expect(controller).toContain(
    'selection.closest("[hidden]")'
  );
});

test("failed refresh does not report updated pipeline",()=>{
  expect(html).toContain(
    "if(!dashboardRefreshed)"
  );

  expect(html).toContain(
    "Appointment saved, but dashboard refresh failed."
  );
});

test("owner section is captured before being detached",()=>{
  const capture=controller.indexOf(
    'const ownerSection=byId("ownerProspectSection")'
  );

  const move=controller.indexOf(
    "pipelineMain.append("
  );

  expect(capture).toBeGreaterThan(-1);
  expect(move).toBeGreaterThan(capture);

  expect(controller.match(
    /const ownerSection=byId/g
  )).toHaveLength(1);
});

test("archive navigation references the correct panel",()=>{
  expect(controller).toContain(
    'const archive=byId("prospectArchivePanel")'
  );
});

test("disabled lease functionality has a useful empty state",()=>{
  expect(controller).toContain(
    'leaseUnavailable.id="workspaceLeaseUnavailable"'
  );

  expect(controller).toContain(
    "Lease preparation is not enabled in this workspace."
  );

  expect(css).toContain(
    "#leaseOwnerSection:not([hidden])"
  );

  expect(css).toContain(
    "+ #workspaceLeaseUnavailable"
  );
});
