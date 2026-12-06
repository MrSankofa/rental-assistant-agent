"use strict";

let workspaceDrawer=null;
let workspaceDrawerReturnFocus=null;
let workspaceDrawerRestore=null;

function workspaceElement(tag,className,text){
  const element=document.createElement(tag);

  if(className)element.className=className;
  if(text!==undefined)element.textContent=text;

  return element;
}

function workspaceButton(label,handler,primary=false){
  const button=workspaceElement(
    "button",
    primary?"workspace-primary":"workspace-secondary",
    label
  );

  button.type="button";
  button.addEventListener("click",handler);

  return button;
}

function workspaceScrollTop(){
  const content=document.querySelector(".workspace-content");

  if(content)content.scrollTop=0;
}

function initializeWorkspaceDrawer(){
  if(workspaceDrawer)return;

  const dialog=workspaceElement(
    "dialog","workspace-drawer"
  );

  dialog.id="workspaceDrawer";

  const header=workspaceElement(
    "div","workspace-drawer-header"
  );

  const title=workspaceElement("h2",null,"Details");

  title.id="workspaceDrawerTitle";

  dialog.setAttribute(
    "aria-labelledby",title.id
  );

  const close=workspaceButton(
    "Close",()=>dialog.close()
  );

  header.append(title,close);

  const body=workspaceElement(
    "div","workspace-drawer-body"
  );

  body.id="workspaceDrawerBody";

  dialog.append(header,body);

  dialog.addEventListener("close",()=>{

    restoreWorkspaceDrawerContent();

    workspaceDrawerReturnFocus?.focus({
      preventScroll:true
    });
  });

  document.body.appendChild(dialog);

  workspaceDrawer=dialog;

  const owner=q("ownerProspectSection");

  if(owner){

    const observer=new MutationObserver(()=>{

      if(owner.hidden){
        closeWorkspaceDrawer();
        restoreWorkspaceInlineEditor();
      }
    });

    observer.observe(owner,{
      attributes:true,
      attributeFilter:["hidden"]
    });
  }
}

function openWorkspaceDrawer(title,node){

  initializeWorkspaceDrawer();

  if(!node || !node.isConnected)return false;

  if(node.hidden ||
     node.closest("[hidden]"))return false;

  if(workspaceDrawer.open)return false;

  workspaceDrawerReturnFocus=document.activeElement;

  const originalParent=node.parentNode;
  const marker=document.createComment(
    "workspace-drawer-placeholder"
  );

  originalParent.insertBefore(marker,node);

  const originalOpen=node instanceof HTMLDetailsElement
    ?node.open:null;

  workspaceDrawerRestore=()=>{

    marker.replaceWith(node);

    if(originalOpen!==null){
      node.open=originalOpen;
    }
  };

  q("workspaceDrawerTitle").textContent=title;

  q("workspaceDrawerBody").replaceChildren(node);

  if(node instanceof HTMLDetailsElement){
    node.open=true;
  }

  workspaceDrawer.showModal();

  return true;
}

function restoreWorkspaceDrawerContent(){

  if(workspaceDrawerRestore){

    const restore=workspaceDrawerRestore;
    workspaceDrawerRestore=null;

    restore();
  }
}

function closeWorkspaceDrawer(){

  restoreWorkspaceDrawerContent();

  if(workspaceDrawer?.open){
    workspaceDrawer.close();
  }
}

function createWorkspaceTabs(parent,definitions){

  const tabs=workspaceElement(
    "div","workspace-subnav"
  );

  tabs.setAttribute(
    "aria-label","Workspace sections"
  );

  const views=workspaceElement(
    "div","workspace-subviews"
  );

  const buttons=new Map();
  const panes=new Map();

  let current=null;

  function select(id){

    if(!panes.has(id))return;

    current=id;

    for(const [key,pane] of panes){

      pane.hidden=key!==id;

      buttons.get(key).setAttribute(
        "aria-pressed",String(key===id)
      );
    }

    workspaceScrollTop();
  }

  for(const item of definitions){

    const pane=workspaceElement(
      "div","workspace-subview"
    );

    pane.dataset.subview=item.id;

    pane.append(...item.nodes);

    const button=workspaceButton(
      item.label,()=>select(item.id)
    );

    buttons.set(item.id,button);
    panes.set(item.id,pane);

    tabs.appendChild(button);
    views.appendChild(pane);
  }

  parent.replaceChildren(tabs,views);

  select(definitions[0].id);

  return {
    select,
    getCurrent:()=>current
  };
}

function initializeCompactProperties(){

  const parent=q("workspace-properties");

  const inventory=q("rentalInventorySection");
  const links=q("applicationLinkSection");
  const catalog=q("expandedPropertySection");

  const assignmentStart=q("unitProspectSelect");

  if(!parent || !inventory || !links ||
     !catalog || !assignmentStart)return;

  const form=assignmentStart.parentElement;

  const assignmentHeading=Array.from(
    form.children
  ).find(node=>
    node.tagName==="H3" &&
    node.textContent.includes("Assign prospect")
  );

  if(!assignmentHeading){
    throw Error("Missing unit assignment heading");
  }

  const assignment=workspaceElement(
    "section","workspace-assignment-section"
  );

  assignment.id="workspaceUnitAssignment";

  let node=assignmentHeading;

  while(node){

    const next=node.nextSibling;

    assignment.appendChild(node);

    node=next;
  }

  // Preserve the existing catalog feature gate.
  const assignmentGate=workspaceElement(
    "div","workspace-assignment-gate"
  );

  assignmentGate.appendChild(assignment);

  const updateAssignmentVisibility=()=>{

    assignmentGate.hidden=catalog.hidden;
  };

  const observer=new MutationObserver(
    updateAssignmentVisibility
  );

  observer.observe(catalog,{
    attributes:true,
    attributeFilter:["hidden"]
  });

  updateAssignmentVisibility();

  window.workspacePropertyTabs=createWorkspaceTabs(
    parent,
    [
      {
        id:"inventory",
        label:"Inventory",
        nodes:[inventory]
      },
      {
        id:"catalog",
        label:"Properties & units",
        nodes:[catalog]
      },
      {
        id:"assignments",
        label:"Room assignments",
        nodes:[assignmentGate]
      },
      {
        id:"links",
        label:"Application links",
        nodes:[links]
      }
    ]
  );
}

function initializeCompactArchive(){

  const panel=q("prospectArchivePanel");

  if(!panel)return;

  const container=q("archiveProspectSelection")
    .parentElement;

  const heading=Array.from(
    container.children
  ).find(node=>
    node.tagName==="H3" &&
    node.textContent.trim()==="Archived prospects"
  );

  if(!heading){
    throw Error("Missing archive records heading");
  }

  const active=workspaceElement(
    "div","workspace-archive-active"
  );

  const archived=workspaceElement(
    "div","workspace-archive-records"
  );

  const nodes=Array.from(container.childNodes);

  let archivedSection=false;

  for(const node of nodes){

    if(node===heading)archivedSection=true;

    // Keep shared operation messages visible
    // outside both subviews.
    if(node.id==="archiveProspectMessage")continue;

    if(node.nodeType===1 &&
       node.tagName==="HR")continue;

    if(archivedSection){
      archived.appendChild(node);
    }else{
      active.appendChild(node);
    }
  }

  const host=workspaceElement(
    "div","workspace-archive-tabs"
  );

  container.prepend(host);

  window.workspaceArchiveTabs=createWorkspaceTabs(
    host,
    [
      {
        id:"active",
        label:"Archive a prospect",
        nodes:[active]
      },
      {
        id:"archived",
        label:"Archived records",
        nodes:[archived]
      }
    ]
  );
}

function archiveResolutionGuidance(reason,stage){

  const value=String(reason);

  if(/active tour appointment/i.test(value)){

    return {
      title:"An appointment is still active",
      explanation:
        "If the tour happened, record its actual outcome. "+
        "If it was cancelled, record the verified cancellation.",
      action:"Manage appointment",
      workspace:"tours"
    };
  }

  if(/open or unreconciled bookings/i.test(value) ||
     /external tour workflow/i.test(value)){

    return {
      title:"Booking records require reconciliation",
      explanation:
        "Review the appointment against its original provider. "+
        "Do not create a duplicate manual appointment. "+
        "The booking must be resolved before cleanup.",
      action:"Review tour records",
      workspace:"tours"
    };
  }

  if(/current rental lifecycle/i.test(value)){

    return {
      title:"The rental inquiry is still in progress",
      explanation:
        stage==="TOUR_SCHEDULED"
        ?"Resolve the scheduled tour using its actual outcome."
        :"Review the current milestone and record only events "+
         "that have actually occurred. If the inquiry is ending, "+
         "use an available withdrawal or closure workflow.",
      action:"Review prospect",
      workspace:"pipeline"
    };
  }

  if(/task|follow.up|delivery/i.test(value)){

    return {
      title:"Outstanding communication or staff work",
      explanation:
        "Review pending tasks and delivery status. "+
        "Resolve or cancel outstanding work where supported.",
      action:"Review staff tasks",
      workspace:"pipeline"
    };
  }

  if(/application|lease|handoff/i.test(value)){

    return {
      title:"An application or leasing dependency remains",
      explanation:
        "Review the associated application or leasing record. "+
        "Do not approve, reject or complete an application "+
        "merely to make archiving available.",
      action:"Review prospect",
      workspace:"pipeline"
    };
  }

  return {
    title:value,
    explanation:
      "This record is protected by the CRM. "+
      "Review its history and dependencies before proceeding.",
    action:null
  };
}

function renderArchiveResolution(parent,reason,stage,id){

  const guidance=archiveResolutionGuidance(
    reason,stage
  );

  const item=workspaceElement(
    "article","workspace-blocker"
  );

  const title=workspaceElement(
    "strong",null,guidance.title
  );

  const description=workspaceElement(
    "p",null,guidance.explanation
  );

  item.append(title,description);

  if(guidance.title!==reason){

    const original=workspaceElement(
      "small","muted",reason
    );

    item.appendChild(original);
  }

  if(guidance.action){

    const button=workspaceButton(
      guidance.action,()=>{

        if(guidance.workspace==="tours"){

          openStaffProspectControl(
            "tours","manualTourProspect",id
          );

        }else{

          window.staffWorkspaceNavigate(
            "pipeline"
          );

          window.workspaceSelectProspect?.(id);
        }
      }
    );

    item.appendChild(button);
  }

  parent.appendChild(item);
}

function initializeWorkspaceV2(){

  initializeWorkspaceDrawer();
  initializeCompactProperties();
  initializeCompactArchive();

  document.documentElement.classList.add(
    "workspace-v2"
  );
}


let workspaceInlineRestore=null;

function restoreWorkspaceInlineEditor(){

  if(workspaceInlineRestore){

    const restore=workspaceInlineRestore;
    workspaceInlineRestore=null;

    restore();
  }
}

function openWorkspaceInlineEditor(
  selectionId,engagementId
){

  const selection=q(selectionId);

  const host=document.querySelector(
    ".workspace-prospect-detail .staff-prospect-card"
  );

  const owner=q("ownerProspectSection");

  if(!selection || !host || !owner ||
     owner.hidden)return false;

  const configuration={

    ownerEditSelection:{
      title:"Contact information",
      load:"ownerLoadContact"
    },

    engagementEditSelection:{
      title:"Rental inquiry and staff notes",
      load:"engagementEditLoad"
    }
  }[selectionId];

  if(!configuration)return false;

  if(!Array.from(selection.options).some(
    option=>option.value===engagementId
  ))return false;

  const panel=selection.closest("details");

  if(!panel || panel.hidden)return false;

  restoreWorkspaceInlineEditor();

  const marker=document.createComment(
    "inline-owner-editor"
  );

  const originalParent=panel.parentNode;
  const originalOpen=panel.open;

  originalParent.insertBefore(marker,panel);

  const editor=workspaceElement(
    "div","workspace-inline-editor"
  );

  const header=workspaceElement(
    "div","workspace-inline-header"
  );

  const title=workspaceElement(
    "strong",null,configuration.title
  );

  const close=workspaceButton(
    "Close",restoreWorkspaceInlineEditor
  );

  header.append(title,close);

  editor.append(header,panel);
  host.appendChild(editor);

  panel.open=true;

  workspaceInlineRestore=()=>{

    marker.replaceWith(panel);

    panel.open=originalOpen;

    editor.remove();

    if(selectionId==="ownerEditSelection"){
      clearOwnerContactEdit();
    }

    if(selectionId==="engagementEditSelection"){
      clearEngagementEdit();
    }
  };

  selection.value=engagementId;

  selection.dispatchEvent(
    new Event("change",{bubbles:true})
  );

  q(configuration.load).click();

  editor.scrollIntoView({
    block:"nearest"
  });

  return true;
}

function initializeCompactInventory(cards){

  const entries=Array.from(
    cards.querySelectorAll(":scope > article")
  );

  if(!entries.length)return;

  const layout=workspaceElement(
    "div","workspace-inventory-layout"
  );

  const list=workspaceElement(
    "div","workspace-inventory-list"
  );

  const detail=workspaceElement(
    "div","workspace-inventory-detail"
  );

  const buttons=[];

  function select(index){

    buttons.forEach((button,i)=>{
      button.setAttribute(
        "aria-pressed",String(index===i)
      );
    });

    detail.replaceChildren(entries[index]);
  }

  entries.forEach((entry,index)=>{

    const name=entry.querySelector("h3")
      ?.textContent || "Rental offering";

    const button=workspaceButton(
      name,()=>select(index)
    );

    button.classList.add(
      "workspace-inventory-option"
    );

    const description=entry.querySelector("p");

    if(description){

      button.appendChild(
        workspaceElement(
          "small",null,description.textContent
        )
      );
    }

    buttons.push(button);
    list.appendChild(button);
  });

  layout.append(list,detail);

  cards.replaceChildren(layout);

  select(0);
}

function initializeCompactComposer(){

  const section=q("customCommunicationSection");

  const controls=section.querySelector(
    ".communication-controls"
  );

  if(!controls ||
     controls.dataset.compactComposer)return;

  controls.dataset.compactComposer="true";

  const templates=workspaceElement(
    "div","workspace-template-editor"
  );

  const composer=workspaceElement(
    "div","workspace-message-composer"
  );

  templates.appendChild(
    workspaceElement("h3",null,"Template library")
  );

  composer.appendChild(
    workspaceElement("h3",null,"Compose response")
  );

  const nodes=Array.from(controls.childNodes);

  let compose=false;

  for(const node of nodes){

    if(node.id==="personalizedLinkControls"){
      compose=true;
    }

    if(node.id==="customCommunicationStatus"){
      continue;
    }

    if(node.nodeType===1 &&
       node.tagName==="HR"){
      compose=true;
      node.remove();
      continue;
    }

    (compose?composer:templates).appendChild(node);
  }

  controls.prepend(templates,composer);
}

function workspaceShowEditorStatus(value){

  const editor=document.querySelector(
    ".workspace-inline-editor"
  );

  if(!editor)return;

  let status=editor.querySelector(
    ".workspace-inline-status"
  );

  if(!status){

    status=workspaceElement(
      "p","workspace-inline-status"
    );

    status.setAttribute("role","status");

    editor.appendChild(status);
  }

  status.textContent=value;
}
