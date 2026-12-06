"use strict";

function initializeStaffWorkspace() {
  const root=document.getElementById("staffWorkspaceRoot");

  if(!root || root.dataset.workspaceReady)return;

  const byId=id=>document.getElementById(id);

  const definitions=[
    {
      id:"pipeline",
      label:"Pipeline",
      description:"Manage active inquiries and rental progress."
    },
    {
      id:"tours",
      label:"Tours",
      description:"Manage appointments and review outcomes."
    },
    {
      id:"messages",
      label:"Messages",
      description:"Prepare responses and personalized invitations."
    },
    {
      id:"properties",
      label:"Properties",
      description:"Manage inventory, rental terms and units."
    },
    {
      id:"leases",
      label:"Leases",
      description:"Prepare and review lease documents."
    },
    {
      id:"archive",
      label:"Archive",
      description:"Review, restore or remove archived inquiries."
    }
  ];

  const shell=document.createElement("div");
  shell.className="workspace-shell";

  const sidebar=document.createElement("aside");
  sidebar.className="workspace-sidebar";

  const brand=document.createElement("div");
  brand.className="workspace-brand";

  const title=document.createElement("strong");
  title.textContent="Rental Assistant";

  const subtitle=document.createElement("small");
  subtitle.textContent="Altruistic Development";

  brand.append(title,subtitle);

  const nav=document.createElement("nav");
  nav.className="workspace-nav";
  nav.setAttribute("aria-label","Staff workspaces");

  sidebar.append(brand,nav);

  const content=document.createElement("div");
  content.className="workspace-content";

  const topbar=document.createElement("div");
  topbar.className="workspace-topbar";

  const pageTitle=document.createElement("div");

  const heading=document.createElement("h1");
  heading.id="workspacePageTitle";
  heading.tabIndex=-1;

  const description=document.createElement("p");
  description.className="workspace-page-description";

  pageTitle.append(heading,description);

  const oldHeader=root.querySelector("header");
  const toolbar=oldHeader.querySelector(".toolbar");
  toolbar.classList.add("workspace-toolbar");

  const status=document.createElement("div");
  status.className="workspace-status";

  const environment=document.createElement("details");

  const environmentSummary=document.createElement("summary");
  environmentSummary.textContent="Workspace status";

  environment.append(
    environmentSummary,
    byId("workspaceDescription")
  );

  status.append(
    byId("newInquiryCount"),
    environment
  );

  topbar.append(pageTitle,toolbar);
  content.append(topbar,status);

  const panels={};
  const buttons={};

  for(const item of definitions){
    const button=document.createElement("button");

    button.type="button";
    button.textContent=item.label;
    button.dataset.workspaceTarget=item.id;

    button.setAttribute(
      "aria-controls","workspace-"+item.id
    );

    const panel=document.createElement("div");

    panel.id="workspace-"+item.id;
    panel.className="workspace-panel";
    panel.hidden=true;

    panels[item.id]=panel;
    buttons[item.id]=button;

    nav.appendChild(button);
    content.appendChild(panel);

    button.addEventListener("click",()=>{
      showWorkspace(item.id,true);
    });
  }

  function showWorkspace(id,focus=false){
    const item=definitions.find(x=>x.id===id);

    if(!item)return;

    for(const key of Object.keys(panels)){
      panels[key].hidden=key!==id;

      if(key===id){
        buttons[key].setAttribute(
          "aria-current","page"
        );
      }else{
        buttons[key].removeAttribute(
          "aria-current"
        );
      }
    }

    heading.textContent=item.label;
    description.textContent=item.description;

    root.dataset.activeWorkspace=id;

    workspaceScrollTop();

    if(focus){
      heading.focus({preventScroll:true});
    }
  }

  const pipelineSection=byId("workspacePipelineSection");
  const pipelineHeading=pipelineSection.querySelector("h2");

  const pipelineHeader=document.createElement("div");
  pipelineHeader.className="workspace-pipeline-heading";

  const addProspect=document.createElement("button");

  addProspect.id="workspaceQuickAddProspect";
  addProspect.type="button";
  addProspect.textContent="+ Add prospect";
  addProspect.hidden=true;

  pipelineSection.prepend(pipelineHeader);

  pipelineHeader.append(
    pipelineHeading,
    addProspect
  );

  addProspect.addEventListener("click",()=>{
    const owner=byId("ownerProspectSection");
    const form=byId("ownerAddProspectPanel");

    if(owner.hidden || form.hidden)return;

    navigate("pipeline");

    form.open=true;

    if(openWorkspaceDrawer("New prospect",form)){
      byId("ownerProspectName").focus({
        preventScroll:true
      });
    }
  });

  const pipelineLayout=document.createElement("div");
  pipelineLayout.className="workspace-pipeline-layout";

  const pipelineMain=document.createElement("div");
  const pipelineSide=document.createElement("div");

  const ownerSection=byId("ownerProspectSection");

  if(!ownerSection){
    throw Error("Missing prospect management section");
  }

  pipelineMain.append(
    byId("workspacePipelineSection"),
    ownerSection
  );

  pipelineSide.append(
    byId("workspaceTaskSection")
  );

  pipelineLayout.append(pipelineMain,pipelineSide);

  panels.pipeline.append(
    byId("workspaceOverviewSection"),
    pipelineLayout
  );

  panels.tours.append(
    byId("workspaceTourReviewsSection")
  );

  const messageLayout=document.createElement("div");
  messageLayout.className="workspace-two-column";

  messageLayout.append(
    byId("customCommunicationSection"),
    byId("communicationCenter")
  );

  panels.messages.append(messageLayout);

  panels.properties.append(
    byId("rentalInventorySection"),
    byId("applicationLinkSection"),
    byId("expandedPropertySection")
  );

  const leaseSection=byId("leaseOwnerSection");

  const leaseUnavailable=document.createElement("section");
  leaseUnavailable.id="workspaceLeaseUnavailable";
  leaseUnavailable.className="workspace-empty-state";

  const leaseHeading=document.createElement("h2");
  leaseHeading.textContent="Lease preparation unavailable";

  const leaseDescription=document.createElement("p");
  leaseDescription.textContent=
    "Lease preparation is not enabled in this workspace.";

  leaseUnavailable.append(
    leaseHeading,leaseDescription
  );

  panels.leases.append(
    leaseSection,
    leaseUnavailable
  );

  // Keep the existing feature-gated parent section
  // in place. Move its controls only when selected.
  const ownerHome=pipelineMain;

  const originalShowWorkspace=showWorkspace;

  function navigate(id,focus=false){

    restoreWorkspaceInlineEditor();

    closeWorkspaceDrawer();

    const tours=byId("manualTourPanel");

    const archive=byId("prospectArchivePanel");

    if(id==="tours" || id==="archive"){
      panels[id].prepend(ownerSection);

      for(const detail of ownerSection.querySelectorAll(
        ":scope > details"
      )){
        const relevant=(
          id==="tours"
            ?detail===tours
            :detail===archive
        );

        detail.open=relevant;

        detail.classList.toggle(
          "workspace-inactive-control",
          !relevant
        );
      }
    }else{
      ownerHome.appendChild(ownerSection);

      for(const detail of ownerSection.querySelectorAll(
        ":scope > details"
      )){
        detail.classList.remove(
          "workspace-inactive-control"
        );

        detail.open=false;
      }
    }

    originalShowWorkspace(id,focus);
  }

  for(const item of definitions){
    // Replace the initial handler so navigation also
    // preserves the feature-gated owner controls.
    const previous=buttons[item.id];

    const replacement=previous.cloneNode(true);

    previous.replaceWith(replacement);

    buttons[item.id]=replacement;

    replacement.addEventListener("click",()=>{
      navigate(item.id,true);
    });
  }

  oldHeader.remove();

  shell.append(sidebar,content);
  root.appendChild(shell);

  root.dataset.workspaceReady="true";

  window.staffWorkspaceNavigate=navigate;

  navigate("pipeline");
}

function openStaffProspectControl(
  workspace,selectionId,engagementId
){
  if(workspace==="pipeline" &&
     openWorkspaceInlineEditor(
       selectionId,engagementId
     ))return;

  window.staffWorkspaceNavigate?.(workspace);

  if(workspace==="messages"){
    window.staffWorkspaceSelectMessage?.(0);
  }

  if(selectionId==="unitProspectSelect"){
    window.workspacePropertyTabs?.select(
      "assignments"
    );
  }

  const selection=document.getElementById(
    selectionId
  );

  if(!selection ||
     selection.closest("[hidden]") ||
     !Array.from(
    selection.options
  ).some(option=>option.value===engagementId)){
    message("This action is not currently available.");
    return;
  }

  const details=selection.closest("details");

  if(details)details.open=true;

  const drawerTitles={
    ownerEditSelection:"Edit contact",
    engagementEditSelection:"Edit rental inquiry"
  };

  if(drawerTitles[selectionId] && details){
    openWorkspaceDrawer(
      drawerTitles[selectionId],details
    );
  }

  if(selectionId==="archiveProspectSelection"){
    window.workspaceArchiveTabs?.select("active");
  }

  selection.value=engagementId;

  selection.dispatchEvent(new Event(
    "change",{bubbles:true}
  ));

  const loaders={
    ownerEditSelection:"ownerLoadContact",
    engagementEditSelection:"engagementEditLoad",
    unitProspectSelect:"unitLoad"
  };

  if(loaders[selectionId]){
    document.getElementById(
      loaders[selectionId]
    )?.click();
  }

  selection.focus({preventScroll:true});
}


let workspaceSelectedProspect=null;

function renderWorkspaceProspects(entries){
  const container=document.getElementById("prospectCards");

  const cards=Array.from(
    container.querySelectorAll(
      ".staff-prospect-card"
    )
  );

  if(!cards.length){
    workspaceSelectedProspect=null;
    return;
  }

  const available=new Map(
    cards.map(card=>[
      card.dataset.engagementId,card
    ])
  );

  const prospects=entries.filter(
    entry=>available.has(entry.id)
  );

  if(!available.has(workspaceSelectedProspect)){
    workspaceSelectedProspect=prospects[0]?.id;
  }

  const layout=document.createElement("div");
  layout.className="workspace-prospect-layout";

  const list=document.createElement("div");
  list.className="workspace-table-scroll";

  const search=workspaceElement(
    "input","workspace-prospect-search"
  );

  search.type="search";
  search.placeholder="Search prospects...";
  search.setAttribute(
    "aria-label","Search prospects"
  );

  const table=document.createElement("table");
  table.className="workspace-prospect-table";

  search.addEventListener("input",()=>{

    const term=search.value
      .trim().toLowerCase();

    for(const row of table.tBodies[0].rows){

      row.hidden=!row.textContent
        .toLowerCase().includes(term);
    }
  });

  const head=table.createTHead();
  const headings=head.insertRow();

  for(const value of [
    "Prospect","Property","Stage","Next action"
  ]){
    const th=document.createElement("th");
    th.scope="col";
    th.textContent=value;
    headings.appendChild(th);
  }

  const body=table.createTBody();

  const detail=document.createElement("aside");
  detail.className="workspace-prospect-detail";
  detail.setAttribute(
    "aria-label","Selected prospect details"
  );

  const selectionButtons=new Map();

  function selectProspect(id){

    if(!available.has(id))return;

    restoreWorkspaceInlineEditor();

    workspaceSelectedProspect=id;

    for(const [key,button] of selectionButtons){
      button.setAttribute(
        "aria-pressed",String(key===id)
      );

      button.closest("tr").classList.toggle(
        "workspace-selected-row",key===id
      );
    }

    // Move the original card; do not clone it.
    // Existing event listeners remain attached.
    detail.replaceChildren(available.get(id));
  }

  for(const entry of prospects){

    const row=body.insertRow();

    row.dataset.engagementId=entry.id;

    const contact=row.insertCell();

    const button=document.createElement("button");
    button.type="button";
    button.className="workspace-prospect-select";
    button.textContent=
      entry.contact?.name || "Unknown prospect";

    button.setAttribute(
      "aria-pressed","false"
    );

    selectionButtons.set(entry.id,button);

    button.addEventListener("click",()=>{
      selectProspect(entry.id);
    });

    contact.appendChild(button);

    const property=row.insertCell();
    property.textContent=propertyName(entry.property);

    const stage=row.insertCell();

    const stageLabel=document.createElement("span");
    stageLabel.className="workspace-stage-label";
    stageLabel.dataset.stage=entry.stage;

    stageLabel.textContent=
      entry.stage.replaceAll("_"," ");

    stage.appendChild(stageLabel);

    const action=row.insertCell();

    action.textContent=
      entry.nextAction || "Review prospect";

    action.className="workspace-next-action";

    row.addEventListener("click",event=>{
      if(!event.target.closest("button,a,input")){
        selectProspect(entry.id);
      }
    });
  }

  window.workspaceSelectProspect=selectProspect;

  list.append(search,table);
  layout.append(list,detail);

  container.replaceChildren(layout);

  selectProspect(workspaceSelectedProspect);
}

function initializeWorkspaceMessages(){

  const custom=document.getElementById(
    "customCommunicationSection"
  );

  const builtIn=document.getElementById(
    "communicationCenter"
  );

  const parent=custom.parentElement;

  if(parent.dataset.messageWorkspaceReady)return;

  parent.dataset.messageWorkspaceReady="true";

  const tabs=document.createElement("div");
  tabs.className="workspace-message-tabs";

  const definitions=[
    ["Personalized responses",custom],
    ["Standard templates",builtIn]
  ];

  const panes=[];
  const buttons=[];

  for(const [label,section] of definitions){

    const pane=document.createElement("div");
    pane.className="workspace-message-pane";
    pane.appendChild(section);

    const button=document.createElement("button");
    button.type="button";
    button.textContent=label;

    button.className="workspace-secondary";

    panes.push(pane);
    buttons.push(button);
    tabs.appendChild(button);
  }

  function select(index){

    // Respect the existing feature-gated section.
    if(index===0 && custom.hidden){
      index=1;
    }

    panes.forEach((pane,i)=>{
      pane.hidden=i!==index;

      buttons[i].setAttribute(
        "aria-pressed",String(i===index)
      );
    });
  }

  buttons.forEach((button,index)=>{
    button.addEventListener("click",()=>{
      select(index);
    });
  });

  parent.classList.remove("workspace-two-column");
  parent.replaceChildren(tabs,...panes);

  select(1);

  window.staffWorkspaceSelectMessage=select;
}
