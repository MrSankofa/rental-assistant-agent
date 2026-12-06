"use strict";

const fs=require("node:fs");

const html=fs.readFileSync(
  "public/staff.html","utf8"
);

const css=fs.readFileSync(
  "public/staff-workspace-v2.css","utf8"
);

const controller=fs.readFileSync(
  "public/staff-workspace-v2.js","utf8"
);

test("redesign sources are included in the served page",()=>{
  expect(html).toContain(css);
  expect(html).toContain(controller);
});

test("navigation uses independently scrolling content",()=>{
  expect(css).toContain("height: 100dvh");
  expect(css).toContain("overflow: auto");
  expect(html).toContain("workspaceScrollTop();");
});

test("drawers reuse existing controls rather than cloning",()=>{
  expect(controller).toContain(
    "originalParent.insertBefore(marker,node)"
  );

  expect(controller).toContain(
    "marker.replaceWith(node)"
  );

  expect(controller).toContain(
    "workspaceDrawer.showModal()"
  );
});

test("drawer entry respects existing feature visibility",()=>{
  expect(controller).toContain(
    'node.closest("[hidden]")'
  );
});

test("property operations have independent subviews",()=>{
  for(const id of [
    "inventory","catalog","assignments","links"
  ]){
    expect(controller).toContain(
      'id:"'+id+'"'
    );
  }
});

test("archive and restore views are independently accessible",()=>{
  expect(controller).toContain(
    'label:"Archive a prospect"'
  );

  expect(controller).toContain(
    'label:"Archived records"'
  );
});

test("archive restrictions retain the server explanation",()=>{
  expect(controller).toContain(
    "guidance.title!==reason"
  );

  expect(controller).toContain(
    "renderArchiveResolution"
  );
});

test("archive guidance never directs staff to fabricate milestones",()=>{
  expect(controller).toContain(
    "that have actually occurred"
  );

  expect(controller).toContain(
    "Do not approve, reject or complete an application"
  );

  expect(controller).toContain(
    "Do not create a duplicate manual appointment"
  );
});

test("staging and production share compact pipeline presentation",()=>{
  expect(html).toContain(
    'q("legacyPipelineTable").hidden=true'
  );

  expect(html).toContain(
    "renderWorkspaceProspects(filtered)"
  );
});

test("contact and inquiry editing reuse existing verified forms",()=>{
  expect(controller).toContain(
    "function openWorkspaceInlineEditor("
  );

  expect(controller).toContain(
    'title:"Contact information"'
  );

  expect(controller).toContain(
    'title:"Rental inquiry and staff notes"'
  );

  expect(controller).toContain(
    "q(configuration.load).click()"
  );
});

test("inline editors restore controls before dashboard reload",()=>{
  expect(html).toMatch(
    /async function reload\(\)\{\s*restoreWorkspaceInlineEditor\(\)/
  );

  expect(controller).toContain(
    "marker.replaceWith(panel)"
  );
});

test("inventory uses one selected offering inspector",()=>{
  expect(controller).toContain(
    "function initializeCompactInventory(cards)"
  );

  expect(controller).toContain(
    "detail.replaceChildren(entries[index])"
  );

  expect(html).toContain(
    "initializeCompactInventory(cards)"
  );
});

test("communication composition retains original controls",()=>{
  expect(controller).toContain(
    "function initializeCompactComposer()"
  );

  expect(controller).toContain(
    'node.id==="customCommunicationStatus"'
  );

  expect(html).toContain(
    "initializeCompactComposer();"
  );
});

test("drawer restoration is synchronous before dashboard replacement",()=>{
  expect(controller).toMatch(
    /function closeWorkspaceDrawer\(\)\{\s*restoreWorkspaceDrawerContent\(\)/
  );
});

test("owner permission removal closes temporary editors",()=>{
  expect(controller).toContain(
    'attributeFilter:["hidden"]'
  );

  expect(controller).toMatch(
    /if\(owner.hidden\)\{\s*closeWorkspaceDrawer\(\);\s*restoreWorkspaceInlineEditor\(\)/
  );
});

test("prospect search filters locally without a network request",()=>{
  expect(html).toContain(
    'search.addEventListener("input"'
  );

  expect(html).toContain(
    "row.hidden=!row.textContent"
  );
});
