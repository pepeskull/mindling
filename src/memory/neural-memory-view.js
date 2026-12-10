import { renderSealDetail } from '../ui/memory-seal-detail.js';
import {verifyReceivedOrigin} from '../network/agent-knowledge-policy.js';
import {isLearned,learnedRadius,drawLearnedNode,originCardPosition,originEvidenceKey,originStatus} from './learned-origin-visual.js';
import {displayMemoryStrength} from './evolution-policy.js';
import {areaPairVisualState} from '../semantic/area-pair-contract.js';
import {mergeProposal,commitHierarchy} from './knowledge-hierarchy.js';
import {cleanView} from './view-state.js';
import {clusterPositions,ElasticAreaDrag} from './cluster-drag.js';
import {NEUTRAL_COLOR,colors,areaColor} from './area-colors.js';
import { VIEW_ZOOM } from '../ui/view-zoom.js';
import { memoryLabel, memoryButton } from './memory-label.js';
import {graphData,filterGraph,layoutGraph,memorySignature,memoryNodeId,memoryCircleRadius,memoryCircleRing} from './graph-data.js';
import {renderHierarchy} from './merge-projection.js';
import { researchPresentation } from '../ui/player-communication.js';
import { learningSummary } from '../autonomous/learning-summary.js';
import { tasksFor } from '../autonomous/tasks.js';
import { learningNodes, withResearch, layoutResearch } from '../autonomous/research-graph.js';
import { renderTaskInspector } from '../autonomous/task-inspector.js';
const el=(tag,text,cls)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(cls)node.className=cls;return node;};
const svg=(tag,attrs={})=>{const node=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(attrs))node.setAttribute(k,String(v));return node;};
const compact=(text,size=29)=>text.length>size?text.slice(0,size-1)+'…':text;
const PAGE_SIZE=14;
const taskStatusTone={Completed:'success',Exploring:'active',Paused:'attention','Waiting for you':'attention',Waiting:'attention'};


export class NeuralMemoryView {
  constructor(root,{onLearningTask=null,onMergeAreas=null,onConnectMemories=null,onConnectAreas=null,onMemoryView=null,onOpenMemorySeal=null}={}){
    this.onOpenMemorySeal=onOpenMemorySeal;this.sealFindings=null;this.sealIdentity=null;
    this.onConnectAreas=onConnectAreas;this.onConnectMemories=onConnectMemories;this.connectionBusy=false;this.onLearningTask=onLearningTask;this.onMergeAreas=onMergeAreas;this.onMemoryView=onMemoryView;this.taskQuery='';this.taskFilter='all';this.taskPage=0;this.savedPositions={};this.memoryOffsets={};this.viewRevision=0;this.saveChain=Promise.resolve();
    this.state=null;this.positions=new Map();this.colors=new Map();this.taskNodes=new Map();this.root=root;this.visible=false;this.autoFit=true;this.dirty=true;this.frame=null;this.selected=null;this.hover=null;this.area='all';this.query='';this.page=0;this.zoom=1;this.pan={x:0,y:0};this.abort=new AbortController();this.generation=0;
    root.innerHTML=`<div class="memory-stat-header"><div class="memory-stat-strip" aria-label="Memory statistics"></div></div>
      <div class="neural-memory-grid"><section class="knowledge-graph-panel" aria-labelledby="knowledge-areas-title"><div class="knowledge-explorer">
      <section class="knowledge-sidebar" aria-labelledby="memory-sidebar-title">
        <header class="graph-panel-heading"><h3 class="memory-eyebrow" id="memory-sidebar-title">01 / LEARNING &amp; MEMORY</h3></header>
        <div class="sidebar-tabs" role="tablist" aria-label="Learning and memory">
          <button type="button" role="tab" id="learning-tasks-tab" data-memory-tab="tasks" aria-controls="learning-tasks-panel" aria-selected="true">Learning Tasks</button>
          <button type="button" role="tab" id="browse-memories-tab" data-memory-tab="memories" aria-controls="browse-memories-panel" aria-selected="false" tabindex="-1">Browse Memories</button>
        </div>
        <div class="research-task-browser sidebar-browser" id="learning-tasks-panel" role="tabpanel" aria-labelledby="learning-tasks-tab"><div class="task-browser-tools"><input type="search" data-task-search aria-label="Search learning tasks" placeholder="Find a learning task…"><select data-task-filter aria-label="Filter learning tasks"><option value="all">All tasks</option><option value="actionable">Clarification needed</option><option value="active">Unfinished</option><option value="completed">Completed</option></select></div><ul></ul><div><button type="button" data-task-page="prev">Previous</button><span data-task-page-label></span><button type="button" data-task-page="next">Next</button></div></div>
        <div class="memory-browser sidebar-browser" id="browse-memories-panel" role="tabpanel" aria-labelledby="browse-memories-tab" hidden><ul></ul><div><button type="button" data-memory-page="prev">Previous</button><span data-memory-page-label></span><button type="button" data-memory-page="next">Next</button></div></div>
      </section>
      <div class="knowledge-explore"><div class="graph-panel-heading"><div><p class="memory-eyebrow">02 / EXPLORE</p><h3 id="knowledge-areas-title"><span>Mindling</span> Knowledge Network</h3></div><div class="memory-origin-legend"><span class="local-memory-tag"><i></i> LOCAL MEMORY</span><span class="local-memory-tag learned-memory-tag"><i></i> LEARNED FROM MINDLING</span></div></div>
      <div class="memory-graph-stage"><canvas tabindex="0" role="img" aria-label="Interactive knowledge graph. Drag one current memory onto another to assess a semantic connection. Drag a knowledge area to move its cluster, or drag the background to pan; scroll to zoom. Arrow keys pan; plus and minus zoom. Use Browse memories for keyboard selection."></canvas><canvas class="memory-flow" aria-hidden="true"></canvas><div class="graph-empty" hidden><div class="empty-neural-seed" aria-hidden="true"><i></i><i></i><i></i><b></b></div><p>Your first connection starts here.</p><span>Teach your Mindling something worth remembering.</span></div><div class="memory-tooltip" role="tooltip" hidden></div><svg class="memory-origin-leader" aria-hidden="true" hidden><path fill="none"/></svg><div class="memory-origin-card" role="status" hidden><div class="memory-origin-emblem" aria-hidden="true"><svg viewBox="0 0 32 32" fill="none"><path d="M16 20c-4-7-6-12-10-10-5 2-5 11 0 13 3 1 5-1 7-4m3-7c4 7 6 12 10 10 5-2 5-11 0-13-3-1-5 1-7 4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></div><div class="memory-origin-copy"><strong data-origin-sender></strong><div class="memory-origin-status" data-tone="pending"><svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="8" stroke="currentColor" stroke-width="1.5"/><path data-origin-check d="m6 10 3 3 5-6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path data-origin-warning d="M10 5v6m0 3v.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg><span data-origin-status>Verifying origin…</span></div></div></div><div class="graph-view-tools glass-line"><button type="button" data-graph-action="out" aria-label="Zoom out">−</button><span data-zoom-level>100%</span><button type="button" data-graph-action="in" aria-label="Zoom in">+</button><button type="button" data-graph-action="fit">Fit graph</button><button type="button" data-graph-action="reset">Reset view</button></div>
      </div></div></div>
      <div class="graph-legend"><span><i class="legend-hierarchy"></i> Organization</span><span><i class="legend-association"></i> Stored association</span><span><i class="legend-explicit"></i> History / parts</span><span><i class="legend-submission"></i> Same submission</span><span><i class="legend-research"></i> Learning task</span><span class="graph-gesture">Drag to explore · Scroll to zoom</span></div><p class="graph-message" role="status" aria-live="polite"></p>
      </section>
      <aside class="memory-side"><section class="knowledge-radar-panel" aria-labelledby="coverage-title"><p class="memory-eyebrow">03 / PERSPECTIVE</p><h3 id="coverage-title">Knowledge Distribution</h3><p class="radar-description">Where your current memories live.</p><div class="memory-radar"></div><ul class="coverage-values"></ul><p class="radar-method">Share of current canonical memories in each top-level area. Coverage, not measured skill or intelligence.</p><details class="radar-method-detail"><summary>How this is measured</summary><p>Each axis is the number of current memories in a top-level area divided by all current memories. Child areas retain their identity; each memory counts once under its root. Displayed percentages are rounded. Historical records are excluded. With more than six areas, the five largest are shown and the rest form Other areas. The outer ring is a labelled share scale rounded up to the next ten percentage points. No skill assessments are stored. Future measured skill proficiency requires evaluation data and is not inferred by this chart.</p></details></section>
      <section class="memory-inspector" aria-labelledby="memory-inspector-title"><p class="memory-eyebrow">04 / CONNECTION DETAIL</p><h3 id="memory-inspector-title">Follow a thought.</h3><div class="memory-inspector-content"><p>Select a memory to see what it holds, how it has grown, and where it connects.</p></div></section></aside></div>
      `;
    this.canvas=root.querySelector('canvas');this.ctx=this.canvas.getContext('2d');this.stage=root.querySelector('.memory-graph-stage');this.tooltip=root.querySelector('.memory-tooltip');this.originCard=root.querySelector('.memory-origin-card');this.originLeader=root.querySelector('.memory-origin-leader');this.originCache=new Map();
    this.flowCanvas=root.querySelector('.memory-flow');this.flowCtx=this.flowCanvas.getContext('2d');this.flowFrame=null;this.flowPaths=[];this.motion=matchMedia('(prefers-reduced-motion: reduce)');
    this.on(this.motion,'change',()=>{if(this.motion.matches)this.cancelDrag?.();this.stopFlow();this.startFlow();this.drawSoon();});
    const tabs=[...root.querySelectorAll('[data-memory-tab]')];
    this.on(root.querySelector('.sidebar-tabs'),'keydown',event=>{
      const index=tabs.indexOf(event.target);
      const offset={ArrowLeft:-1,ArrowRight:1}[event.key];
      if(index<0||(!offset&&!['Home','End'].includes(event.key)))return;
      event.preventDefault();
      const tab=tabs[event.key==='Home'?0:event.key==='End'?tabs.length-1:(index+offset+tabs.length)%tabs.length];
      tab.click();tab.focus();
    });
    this.on(root,'click',event=>{
      const tab=event.target.closest('[data-memory-tab]');
      if(tab){this.showSidebarTab(tab.dataset.memoryTab==='memories');this.scheduleSave();return;}
      const action=event.target.closest('[data-graph-action]')?.dataset.graphAction;
      if(action==='in'||action==='out')this.setZoom(this.zoom*(action==='in'?VIEW_ZOOM.step:1/VIEW_ZOOM.step));
      if(action==='fit'||action==='reset'){if(action==='reset'){this.area='all';this.query='';this.rebuild(true);}else this.fit();}
      const record=event.target.closest('[data-select-memory]');if(record)this.select(record.dataset.selectMemory,true);
      const task=event.target.closest('[data-select-learning]');if(task)this.selectTask(task.dataset.selectLearning);
      const taskPage=event.target.closest('[data-task-page]')?.dataset.taskPage;if(taskPage){this.taskPage+=taskPage==='next'?1:-1;this.renderTaskIndex();this.scheduleSave();}
      const page=event.target.closest('[data-memory-page]')?.dataset.memoryPage;if(page){this.page+=page==='next'?1:-1;this.renderIndex();this.scheduleSave();}
    });
    this.on(root.querySelector('[data-task-search]'),'input',e=>{this.taskQuery=e.target.value;this.taskPage=0;this.renderTaskIndex();this.scheduleSave();});
    this.on(root.querySelector('[data-task-filter]'),'change',e=>{this.taskFilter=e.target.value;this.taskPage=0;this.renderTaskIndex();this.scheduleSave();});
    this.on(this.canvas,'wheel',event=>{event.preventDefault();const bounds=this.canvas.getBoundingClientRect();this.setZoom(this.zoom*Math.exp(-event.deltaY*VIEW_ZOOM.wheel),event.clientX-bounds.left,event.clientY-bounds.top);},{passive:false});
    this.on(this.canvas,'pointerdown',event=>{if(event.button!==0||this.drag||this.mergeBusy||this.connectionBusy||this.loadingView)return;const box=this.canvas.getBoundingClientRect(),hit=this.hit(event.clientX-box.left,event.clientY-box.top);clearTimeout(this.saveTimer);this.capturePositions();this.elastic=null;this.drag={id:event.pointerId,x:event.clientX,y:event.clientY,pan:{...this.pan},moved:false,memory:this.onConnectMemories&&hit?.kind==='memory'&&!hit.historical?hit:null,cluster:hit?.kind==='area'?new ElasticAreaDrag(this.layout,hit.id):null};this.canvas.setPointerCapture(event.pointerId);});
    this.on(this.canvas,'pointermove',event=>{
      const box=this.canvas.getBoundingClientRect(),x=event.clientX-box.left,y=event.clientY-box.top;
      if(this.drag){if(event.pointerId!==this.drag.id)return;const dx=event.clientX-this.drag.x,dy=event.clientY-this.drag.y;if(Math.hypot(dx,dy)>5)this.drag.moved=true;if(this.drag.moved){this.autoFit=false;if(this.drag.memory){const target=this.hit(x,y);this.drag.target=target?.kind==='memory'&&!target.historical&&target.recordId!==this.drag.memory.recordId?target:null;this.root.querySelector('.graph-message').textContent=this.drag.target?'Release to assess this memory connection.':'Drag onto another current memory to assess a connection.';}else if(this.drag.cluster){this.elastic=this.drag.cluster;this.elastic.move(dx/this.zoom,dy/this.zoom,{left:(12-this.pan.x)/this.zoom,right:(box.width-12-this.pan.x)/this.zoom,top:(12-this.pan.y)/this.zoom,bottom:(box.height-12-this.pan.y)/this.zoom},this.motion.matches);this.previewMerge(x,y);}else this.pan={x:this.drag.pan.x+dx,y:this.drag.pan.y+dy};this.hideTooltip();this.drawSoon();}return;}
      const hit=this.hit(x,y);this.hover=hit?.id||null;this.canvas.style.cursor=hit?'pointer':'grab';
      if(hit&&!isLearned(hit)){this.tooltip.textContent=hit.kind==='memory'?memoryLabel(hit).title:(hit.displayLabel||hit.label);this.tooltip.hidden=false;this.tooltip.style.left=`${Math.min(x+14,Math.max(10,box.width-250))}px`;this.tooltip.style.top=`${Math.max(10,y-38)}px`;}else this.hideTooltip();this.drawSoon();
    });
    this.on(this.canvas,'pointerup',event=>{if(!this.drag||event.pointerId!==this.drag.id)return;const drag=this.drag,moved=drag.moved,preview=this.mergePreview;this.drag=null;
      if(drag.memory&&moved){if(drag.target)void this.connectMemoryPair(drag.memory.recordId,drag.target.recordId);else this.root.querySelector('.graph-message').textContent='No connection requested. Drop onto another current memory.';}else if(preview&&moved){drag.cluster.restore();this.elastic=null;if(preview.proposal.valid&&performance.now()-preview.since>=600)this.commitMerge(preview.proposal,preview.targetId);else if(!preview.proposal.valid&&preview.proposal.code==='MISSING_CONTAINMENT'&&preview.state==='pending'&&this.onConnectAreas)void this.connectAreaPair(drag.cluster.root.node.id,preview.targetId);}
      else{drag.cluster?.release();this.scheduleSave();}
      this.mergePreview=null;if(this.canvas.hasPointerCapture(event.pointerId))this.canvas.releasePointerCapture(event.pointerId);this.drawSoon();
      if(!moved){const box=this.canvas.getBoundingClientRect(),hit=this.hit(event.clientX-box.left,event.clientY-box.top);if(hit)this.select(hit.id);else{this.selected=null;this.renderInspector();this.renderIndex();this.scheduleSave();this.drawSoon();}}});
    const cancelDrag=()=>{if(this.mergePreview)this.drag?.cluster?.restore();const id=this.drag?.id;this.mergePreview=null;this.elastic=null;this.springTime=null;this.drag=null;if(id!==undefined&&this.canvas.hasPointerCapture(id))this.canvas.releasePointerCapture(id);this.hideTooltip();this.drawSoon();};this.cancelDrag=cancelDrag;this.on(this.canvas,'pointercancel',cancelDrag);this.on(this.canvas,'lostpointercapture',()=>{if(this.drag)cancelDrag();});this.on(this.canvas,'pointerleave',()=>{if(!this.drag){this.hover=null;this.hideTooltip();this.drawSoon();}});
    this.on(this.canvas,'keydown',event=>{const move={ArrowLeft:[35,0],ArrowRight:[-35,0],ArrowUp:[0,35],ArrowDown:[0,-35]}[event.key];if(move){event.preventDefault();this.autoFit=false;this.pan.x+=move[0];this.pan.y+=move[1];this.drawSoon();}if(['+','=','-','0','Escape'].includes(event.key)){event.preventDefault();if(event.key==='0')this.fit();else if(event.key==='Escape'){this.selected=null;this.renderInspector();this.drawSoon();}else this.setZoom(this.zoom*(event.key==='-'?1/VIEW_ZOOM.step:VIEW_ZOOM.step));}});
    this.visibility=()=>{if(document.hidden){this.cancelDrag?.();this.stopFlow();cancelAnimationFrame(this.frame);this.frame=null;this.hideTooltip();this.hideOriginCard();}else if(this.dirty)this.queueBuild();else this.drawSoon();};this.on(document,'visibilitychange',this.visibility);
    this.observer=new ResizeObserver(()=>{if(this.visible){if(this.autoFit)this.fit();else this.drawSoon();}});this.observer.observe(this.stage);
  }
  showSidebarTab(browseOpen){
    this.browseOpen=browseOpen;
    for(const tab of this.root.querySelectorAll('[data-memory-tab]')){
      const selected=(tab.dataset.memoryTab==='memories')===browseOpen;
      tab.setAttribute('aria-selected',String(selected));
      tab.tabIndex=selected?0:-1;
      this.root.querySelector('#'+tab.getAttribute('aria-controls')).hidden=!selected;
    }
  }
  on(target,type,callback,options={}){target.addEventListener(type,callback,{...options,signal:this.abort.signal});}
  update(state){if(this.abort.signal.aborted)return;this.state=state||{};this.restoreView();const signature=memorySignature(this.state)+JSON.stringify([tasksFor(this.state),this.state.researchPermissions]);if(signature===this.signature){const active=[this.hover,this.selected].map(id=>this.positions.get(id)).filter(isLearned);for(const node of active){const fresh=(this.state.memories||[]).find(m=>m.id===node.recordId);if(fresh&&originEvidenceKey(fresh)!==originEvidenceKey(node.raw)){this.dirty=true;if(this.visible)this.queueBuild();break;}}return;}this.signature=signature;this.dirty=true;if(this.visible)this.queueBuild();}
  setVisible(visible){if(this.abort.signal.aborted)return;this.visible=visible;if(visible){if(this.dirty)this.queueBuild();else this.drawSoon();}else{this.cancelDrag?.();this.capturePositions();this.scheduleSave();this.stopFlow();cancelAnimationFrame(this.frame);this.frame=null;this.hideTooltip();this.hideOriginCard();}}
  queueBuild(){if(this.pending||!this.state||document.hidden||this.loadingView||this.abort.signal.aborted)return;this.pending=true;const token=this.generation;setTimeout(()=>{this.pending=false;if(token!==this.generation||!this.visible||document.hidden||this.loadingView||!this.state)return;this.graph=graphData(this.state);this.renderStats();this.rebuild(!this.fitted);this.renderRadar();this.dirty=false;},0);}
  renderStats(){const strip=this.root.querySelector('.memory-stat-strip');strip.replaceChildren();for(const [value,name] of [[this.graph.stats.canonical,'Canonical memories'],[this.graph.stats.areas,'Knowledge areas'],[this.graph.stats.associations,'Stored associations']]){const item=el('div');if(name==='Stored associations')item.title='Unique undirected persisted memory associations. Reciprocal links count once; organization, history and submission groups are excluded.';item.append(el('strong',value),el('span',name));strip.append(item);}}
  rebuild(fit=false){if(!this.graph||!this.state||this.loadingView||this.abort.signal.aborted)return;this.filtered=withResearch(filterGraph(this.graph,{area:this.area,query:this.query}),this.state,this.graph);this.taskNodes=new Map(learningNodes(this.state,this.graph).map(node=>[node.id,node]));
    const geometry=JSON.stringify(this.filtered.nodes.map(node=>[node.id,node.kind,node.areaId,node.topicId,node.parentId,node.rootId,node.descendantMemoryIds]));
    if(this.layout&&geometry===this.layoutGeometry){
      const projected=renderHierarchy(this.filtered),byId=new Map(projected.nodes.map(node=>[node.id,node]));
      for(const node of this.layout.nodes){
        Object.assign(node,byId.get(node.id));
        if(node.kind==='memory')node.r=memoryCircleRadius(node,node.ownerRadius);
      }
      this.layout.edges=projected.edges.filter(edge=>this.positions.has(edge.from)&&this.positions.has(edge.to));
    }else{
      this.cancelDrag?.();this.hover=null;this.hideTooltip();this.capturePositions();
      this.layout=layoutResearch(layoutGraph(this.filtered),this.filtered);this.applyPositions();
      this.positions=new Map(this.layout.nodes.map(node=>[node.id,node]));
      this.layoutGeometry=geometry;
    }
    this.layoutHierarchyRevision=this.state.knowledgeHierarchy?.revision||0;this.colors=new Map(this.graph.areas.map(area=>[area.id,area.label==='Uncategorized'?NEUTRAL_COLOR:areaColor(area.id)]));if(this.selected&&!this.positions.has(this.selected)&&!this.taskNodes.has(this.selected))this.selected=null;
    const empty=this.root.querySelector('.graph-empty');empty.hidden=Boolean(this.filtered.memories.length||this.filtered.nodes.some(node=>node.kind==='research'));empty.querySelector('p').textContent=this.graph.stats.canonical?'No memories in this view.':'Your first connection starts here.';empty.querySelector('span').textContent=this.graph.stats.canonical?'Try another area or a different search.':'Teach your Mindling something worth remembering.';
    this.root.querySelector('.graph-message').textContent=`${this.filtered.memories.length} of ${this.graph.stats.canonical} canonical memories in view${this.layout.nodes.length>400?' · Zoom in for fine edges; select a memory to highlight stored associations.':''}${this.graph.stats.ignoredRecords?` · ${this.graph.stats.ignoredRecords} records without unique IDs were not plotted.`:''}`;
    this.renderIndex();this.renderTaskIndex();this.renderInspector();if(fit||this.autoFit)this.fit();else this.drawSoon();}
  renderIndex(){if(!this.filtered)return;const active=document.activeElement?.closest('.memory-browser [data-select-memory]')?.dataset.selectMemory;const total=this.filtered.memories.length;this.page=Math.max(0,Math.min(this.page,Math.max(0,Math.ceil(total/PAGE_SIZE)-1)));const items=this.filtered.memories.slice(this.page*PAGE_SIZE,this.page*PAGE_SIZE+PAGE_SIZE).map(node=>{const li=el('li'),button=memoryButton(node);button.style.setProperty('--memory-area-color',this.colors.get(node.areaId)||NEUTRAL_COLOR);button.setAttribute('aria-pressed',String(this.selected===node.id));li.append(button);return li;});this.root.querySelector('.memory-browser ul').replaceChildren(...items);if(active)[...this.root.querySelectorAll('.memory-browser [data-select-memory]')].find(button=>button.dataset.selectMemory===active)?.focus({preventScroll:true});this.root.querySelector('[data-memory-page-label]').textContent=total?`${this.page*PAGE_SIZE+1}–${Math.min(total,this.page*PAGE_SIZE+PAGE_SIZE)} of ${total}`:'No matching memories';this.root.querySelector('[data-memory-page="prev"]').disabled=this.page===0;this.root.querySelector('[data-memory-page="next"]').disabled=(this.page+1)*PAGE_SIZE>=total;}
  renderTaskIndex(){
    const tasks=[...this.taskNodes.values()].sort((a,b)=>b.task.updatedAt-a.task.updatedAt||a.id.localeCompare(b.id)).filter(n=>(!this.taskQuery||n.label.toLocaleLowerCase().includes(this.taskQuery.toLocaleLowerCase()))&&(this.taskFilter==='all'||this.taskFilter==='completed'&&n.task.status==='COMPLETED'||this.taskFilter==='active'&&n.task.status!=='COMPLETED'||this.taskFilter==='actionable'&&['CLARIFICATION','MODEL_CLARIFICATION'].includes(n.task.code)));
    this.taskPage=Math.max(0,Math.min(this.taskPage,Math.max(0,Math.ceil(tasks.length/PAGE_SIZE)-1)));
    const shown=tasks.slice(this.taskPage*PAGE_SIZE,(this.taskPage+1)*PAGE_SIZE).map(node=>({node,status:researchPresentation(node.task,this.state.memories).status}));
    const signature=JSON.stringify([this.selected,shown.map(({node,status})=>[node.id,node.label,status])]);
    if(signature!==this.taskListSignature){this.taskListSignature=signature;const list=this.root.querySelector('.research-task-browser ul');list.replaceChildren();
      for(const {node,status} of shown){
        const row=el('li'),button=el('button'),badge=el('span',status,'task-status');
        badge.dataset.tone=taskStatusTone[status]||'neutral';
        button.type='button';button.dataset.selectLearning=node.id;
        button.setAttribute('aria-pressed',String(this.selected===node.id));
        button.append(el('span',node.label,'task-title'),badge);row.append(button);list.append(row);
      }
      if(!shown.length)list.append(el('li','No matching learning tasks.'));
    }
    this.root.querySelector('[data-task-page-label]').textContent=tasks.length?`${this.taskPage*PAGE_SIZE+1}–${Math.min(tasks.length,(this.taskPage+1)*PAGE_SIZE)} of ${tasks.length}`:'0 tasks';
    this.root.querySelector('[data-task-page="prev"]').disabled=this.taskPage===0;this.root.querySelector('[data-task-page="next"]').disabled=(this.taskPage+1)*PAGE_SIZE>=tasks.length;
  }
  selectTask(id){if(!this.taskNodes?.has(id))return;this.selected=id;this.scheduleSave();this.renderInspector();if(this.positions.has(id))this.focus(id);else this.drawSoon();this.renderTaskIndex();}
  select(id,focus=false){if(!this.positions.has(id)&&this.graph.nodes.some(node=>node.id===id)){this.area='all';this.query='';this.rebuild();}if(!this.positions.has(id))return;this.selected=id;this.scheduleSave();this.renderInspector();this.root.querySelector('.memory-inspector').scrollTop=0;this.renderIndex();if(focus)this.focus(id);else this.drawSoon();}
  focus(id){const node=this.positions?.get(id);if(!node)return;this.autoFit=false;this.zoom=Math.max(this.zoom,.8);this.pan={x:this.stage.clientWidth/2-node.x*this.zoom,y:this.stage.clientHeight/2-node.y*this.zoom};this.drawSoon();}
  fit(){if(!this.layout||!this.stage.clientWidth)return;this.autoFit=true;this.zoom=Math.min(1.4,(this.stage.clientWidth-100)/this.layout.width,(this.stage.clientHeight-100)/this.layout.height);this.fitZoom=this.zoom;this.pan={x:(this.stage.clientWidth-this.layout.width*this.zoom)/2,y:(this.stage.clientHeight-this.layout.height*this.zoom)/2};this.fitted=true;this.drawSoon();}
  setZoom(zoom,x=this.stage.clientWidth/2,y=this.stage.clientHeight/2){this.autoFit=false;const next=Math.max(Math.min(VIEW_ZOOM.min,(this.fitZoom||.06)/4),Math.min(VIEW_ZOOM.max,zoom)),ratio=next/this.zoom;this.pan={x:x-(x-this.pan.x)*ratio,y:y-(y-this.pan.y)*ratio};this.zoom=next;this.scheduleSave();this.drawSoon();}
  hit(x,y){if(!this.layout)return null;const world={x:(x-this.pan.x)/this.zoom,y:(y-this.pan.y)/this.zoom};return [...this.layout.nodes].reverse().find(node=>Math.hypot(node.x-world.x,node.y-world.y)<=(isLearned(node)?(learnedRadius(node,this.zoom)+3)/this.zoom:Math.max(node.r+4,8/this.zoom)));}
  hideTooltip(){this.tooltip.hidden=true;}
  hideOriginCard(){this.originCard.hidden=true;this.originLeader.setAttribute('hidden','');}
  originProof(memory){
    const key=originEvidenceKey(memory),id=memory.id,old=this.originCache.get(id);if(old?.key===key)return old;
    if(this.originCache.size>=64)this.originCache.delete(this.originCache.keys().next().value);
    const entry={key,result:null};this.originCache.set(id,entry);
    entry.promise=Promise.resolve().then(()=>verifyReceivedOrigin(memory)).catch(()=>({valid:false,contentMatches:false})).then(result=>{entry.result=result||{valid:false,contentMatches:false};if(!this.abort.signal.aborted&&this.originCache.get(id)===entry)this.drawSoon();return entry.result;});return entry;
  }
  renderOriginCard(w,h){
    const hover=this.positions.get(this.hover),selected=this.positions.get(this.selected),node=isLearned(hover)?hover:!hover&&isLearned(selected)?selected:null;
    if(!node||this.drag||!this.visible||document.hidden){this.hideOriginCard();return;}
    const x=node.x*this.zoom+this.pan.x,y=node.y*this.zoom+this.pan.y;if(x<0||y<0||x>w||y>h){this.hideOriginCard();return;}
    const fresh=(this.state.memories||[]).find(m=>m.id===node.recordId)||node.raw;if(!fresh.exchangeOrigin){this.hideOriginCard();return;}
    const proof=this.originProof(fresh),status=originStatus(proof.result),sender='Learned from '+(fresh.exchangeOrigin.mindlingId||'Mindling');
    const key=JSON.stringify([node.id,sender,status.tone,status.label]);
    if(this.originCard.dataset.key!==key){this.originCard.dataset.key=key;this.originCard.querySelector('[data-origin-sender]').textContent=sender;this.originCard.querySelector('[data-origin-status]').textContent=status.label;this.originCard.querySelector('.memory-origin-status').dataset.tone=status.tone;}
    this.originCard.hidden=false;
    const size=this.originCard.getBoundingClientRect(),tools=this.root.querySelector('.graph-view-tools');
    const obstacles=this.layout.nodes.filter(n=>n.id!==node.id&&(n.kind==='area'||n.kind==='topic')).map(n=>{const cx=n.x*this.zoom+this.pan.x,cy=n.y*this.zoom+this.pan.y,r=n.r*this.zoom+5;return {left:cx-r,right:cx+r,top:cy-r,bottom:cy+r+18,weight:n.kind==='area'?4:1};});
    const place=originCardPosition({x,y,r:learnedRadius(node,this.zoom),width:w,height:h,cardWidth:size.width,cardHeight:size.height,bottomInset:tools.offsetHeight+28,obstacles});
    if(!place){this.hideOriginCard();return;}
    this.originCard.style.left=place.left+'px';this.originCard.style.top=place.top+'px';this.originLeader.setAttribute('viewBox','0 0 '+w+' '+h);this.originLeader.querySelector('path').setAttribute('d',place.path);this.originLeader.removeAttribute('hidden');
  }
  drawSoon(){if(!this.visible||document.hidden||this.frame!==null||this.abort.signal.aborted)return;this.frame=requestAnimationFrame(now=>{this.frame=null;const moving=this.elastic?.step(this.springTime===null||this.springTime===undefined?1/60:(now-this.springTime)/1000);this.springTime=now;this.draw();if(moving&&!this.motion.matches)this.drawSoon();else{this.springTime=null;if(this.elastic&&!this.drag){this.elastic=null;this.capturePositions();this.scheduleSave();}}});}
  draw(){if(!this.layout||!this.visible||this.loadingView||this.abort.signal.aborted)return;const w=this.stage.clientWidth,h=this.stage.clientHeight,dpr=Math.min(devicePixelRatio||1,2);if(!w||!h)return;if(this.canvas.width!==Math.round(w*dpr)||this.canvas.height!==Math.round(h*dpr)){this.canvas.width=Math.round(w*dpr);this.canvas.height=Math.round(h*dpr);}const ctx=this.ctx;ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);ctx.save();ctx.translate(this.pan.x,this.pan.y);ctx.scale(this.zoom,this.zoom);
    this.flowPaths=[];this.newLearned=[];
    const preview=this.mergePreview,muted=preview?.involved||new Set(),activeLayout=preview?.proposal.valid?{...this.layout,nodes:this.layout.nodes.filter(n=>!muted.has(n.id)).concat(preview.layout.nodes),edges:this.layout.edges.filter(e=>!muted.has(e.from)||!muted.has(e.to)).concat(preview.layout.edges)}:this.layout;const displayPositions=new Map(activeLayout.nodes.map(n=>[n.id,n]));
    const overview=this.layout.nodes.length>400&&this.zoom<.35,dotBatches=new Map();
    const selected=this.positions.get(this.selected),hover=this.positions.get(this.hover),neighbors=new Set([this.selected,this.hover]);
    for(const edge of activeLayout.edges)if(edge.from===this.selected||edge.to===this.selected){neighbors.add(edge.from);neighbors.add(edge.to);}
    for(const node of activeLayout.nodes)if(node.kind==='area'){const color=muted.has(node.id)?(preview.available?'#83dba6':'#969a9f'):this.colors.get(node.id)||colors[0];const grad=ctx.createRadialGradient(node.x,node.y,5,node.x,node.y,node.clusterRadius);grad.addColorStop(0,color+'13');grad.addColorStop(1,color+'00');ctx.fillStyle=grad;ctx.beginPath();ctx.arc(node.x,node.y,node.clusterRadius,0,Math.PI*2);ctx.fill();}
    for(const edge of activeLayout.edges){if(this.layout.nodes.length>400&&edge.kind!=='research'&&edge.kind!=='hierarchy'&&!neighbors.has(edge.from)&&!neighbors.has(edge.to))continue;const a=displayPositions.get(edge.from),b=displayPositions.get(edge.to);if(!a||!b)continue;const strong=edge.from===this.selected||edge.to===this.selected,learned=edge.kind==='hierarchy'&&isLearned(b)&&!muted.has(b.id)&&!muted.has(a.id);if(overview&&b.kind==='memory'&&edge.kind==='hierarchy'&&!strong&&!learned&&!muted.has(b.id))continue;ctx.beginPath();ctx.moveTo(a.x,a.y);const dx=b.x-a.x,dy=b.y-a.y;ctx.bezierCurveTo(a.x+dx*.4-dy*.12,a.y+dy*.4+dx*.12,a.x+dx*.65-dy*.12,a.y+dy*.65+dx*.12,b.x,b.y);ctx.strokeStyle=(muted.has(edge.from)||muted.has(edge.to))?(preview.available?'#83dba688':'#969a9f66'):edge.kind==='research'?'#92959b99':strong?'#a0f4e1':edge.kind==='hierarchy'?'#8bcfc239':edge.kind==='association'?'#73d8cf65':'#b8a2ed88';ctx.lineWidth=(strong?1.6:.8)/Math.max(.65,this.zoom);ctx.setLineDash(edge.kind==='hierarchy'||edge.kind==='association'?[]:[9,4,2,4]);if(learned){ctx.strokeStyle=strong?'#52f6d2':'#37e5bdad';ctx.lineWidth=(strong?1.8:1.25)/this.zoom;ctx.setLineDash([3/this.zoom,4/this.zoom]);ctx.shadowColor='#19e6b8';ctx.shadowBlur=strong?7:2;}ctx.stroke();ctx.shadowBlur=0;
      // Only animate edges that are actually rendered, with bounded overlay work.
      if(edge.kind!=='research'&&this.flowPaths.length<64&&!muted.has(edge.from)&&!muted.has(edge.to))this.flowPaths.push({a,b,learned,c1:{x:a.x+dx*.4-dy*.12,y:a.y+dy*.4+dx*.12},c2:{x:a.x+dx*.65-dy*.12,y:a.y+dy*.65+dx*.12}});
    }ctx.setLineDash([]);
    const visual=['pending','paused'].includes(preview?.state)?{ids:[preview.targetId],state:preview.state}:this.connectionVisual;
    if(visual){
      const nodes=activeLayout.nodes.filter(node=>visual.ids.includes(node.recordId||node.id));
      ctx.strokeStyle=visual.state==='valid'?'#83dba6':visual.state==='paused'?'#c5af84':'#969a9f';
      ctx.lineWidth=1.5/this.zoom;
      if(visual.state==='pending'||visual.state==='paused')ctx.setLineDash([4/this.zoom,5/this.zoom]);
      for(const node of nodes){
        const bounded=node.kind==='memory'&&!node.historical;
        ctx.lineWidth=bounded?Math.min(1.5/this.zoom,(node.ownerRadius-node.r)/2):1.5/this.zoom;
        ctx.beginPath();ctx.arc(node.x,node.y,bounded?memoryCircleRing(node,ctx.lineWidth):node.r+6/this.zoom,0,Math.PI*2);ctx.stroke();
      }
      ctx.setLineDash([]);
    }
    const labelCells=new Set();let labelCount=0;
    const activeLearned=isLearned(hover)?hover:isLearned(selected)?selected:null;
    const topic=activeLearned&&displayPositions.get(activeLearned.topicId);
    const duplicateTopic=topic&&(topic.displayLabel||topic.label)===memoryLabel(activeLearned).title?topic.id:null;
    for(const node of activeLayout.nodes){ctx.globalAlpha=1;const sx=node.x*this.zoom+this.pan.x,sy=node.y*this.zoom+this.pan.y;if(sx< -120||sx>w+120||sy< -60||sy>h+60)continue;const lit=neighbors.has(node.id),color=muted.has(node.id)?(preview.available?'#83dba6':'#969a9f'):this.colors.get(node.colorAreaId||node.areaId||node.id)||colors[0];if(node.kind==='research'){
      ctx.save();ctx.shadowBlur=0;ctx.fillStyle=lit?'#757980':'#43474d';ctx.strokeStyle='#92959b';ctx.lineWidth=1;ctx.beginPath();ctx.arc(node.x,node.y,node.r,0,Math.PI*2);ctx.fill();ctx.stroke();
      ctx.strokeStyle='#92959b44';ctx.lineWidth=2/this.zoom;ctx.beginPath();ctx.arc(node.x,node.y,node.r+5,0,Math.PI*2);ctx.stroke();
      if(node.progress>0){ctx.strokeStyle='#c3c6ca';ctx.beginPath();ctx.arc(node.x,node.y,node.r+5,-Math.PI/2,-Math.PI/2+Math.PI*2*Math.min(1,node.progress));ctx.stroke();}
      ctx.font=`${10/this.zoom}px Inter, sans-serif`;ctx.textAlign='center';ctx.fillStyle='#c3c6ca';ctx.fillText(compact(node.label,25),node.x,node.y+node.r+20/this.zoom);
      if(node.root){ctx.fillStyle='#92959b';ctx.font=`${8/this.zoom}px Inter, sans-serif`;ctx.fillText(`${learningSummary(node.task).status} · ${Math.round(node.progress*100)}%`,node.x,node.y+node.r+34/this.zoom);}
      ctx.restore();continue;
    }const learned=isLearned(node);if(learned){const age=Date.now()-node.raw.createdAt;if(age>=0&&age<12000)this.newLearned.push(node);drawLearnedNode(ctx,node,this.zoom,lit);}else if(overview&&node.kind==='memory'&&!lit&&!muted.has(node.id)){const tone=node.historical?'#577970':color+'bb';if(!dotBatches.has(tone))dotBatches.set(tone,[]);dotBatches.get(tone).push(node);continue;}else{ctx.beginPath();ctx.arc(node.x,node.y,node.r,0,Math.PI*2);ctx.globalAlpha=muted.has(node.id)?.45:1;ctx.fillStyle=node.historical?'#122127':color+(lit?'ff':node.kind==='memory'?'bb':'ee');ctx.shadowColor=color;ctx.shadowBlur=node.kind==='memory'&&!node.historical?0:lit?20:node.kind==='area'?18:0;ctx.fill();ctx.shadowBlur=0;ctx.strokeStyle=muted.has(node.id)?color:lit?'#d9fff4':color;ctx.lineWidth=lit?2:1;ctx.stroke();if(lit||node.kind==='area'){ctx.beginPath();ctx.lineWidth=.7;ctx.arc(node.x,node.y,node.kind==='memory'&&!node.historical?memoryCircleRing(node,ctx.lineWidth):node.r+6,0,Math.PI*2);ctx.strokeStyle=color+'66';ctx.stroke();}
      }
      const show=node.id!==duplicateTopic&&(node.kind==='area'||(node.kind==='topic'&&this.zoom>.3)||node.id===selected?.id||node.id===hover?.id);if(show){ctx.font=`${node.kind==='area'?'500':'400'} ${(learned?12:node.kind==='area'?13:10)/this.zoom}px Inter, sans-serif`;ctx.fillStyle=muted.has(node.id)?color:lit?'#eefff9':node.kind==='area'?'#d5ece7':'#9bb3b0';ctx.textAlign='center';const text=compact(node.kind==='memory'?memoryLabel(node).title:(node.displayLabel||node.label),node.kind==='memory'?42:25),width=ctx.measureText(text).width*this.zoom,labelRadius=learned?learnedRadius(node,this.zoom)/this.zoom:node.r,baseline=sy+labelRadius*this.zoom+19,row=Math.floor(baseline/20),cells=[];for(let col=Math.floor((sx-width/2)/80);col<=Math.floor((sx+width/2)/80);col++)cells.push(`${col}:${row}`);if(lit||(labelCount<80&&!cells.some(cell=>labelCells.has(cell)))){ctx.fillText(text,node.x,node.y+labelRadius+19/this.zoom);cells.forEach(cell=>labelCells.add(cell));labelCount++;}}}
    for(const [color,dots] of dotBatches){ctx.beginPath();for(const node of dots){ctx.moveTo(node.x+node.r,node.y);ctx.arc(node.x,node.y,node.r,0,Math.PI*2);}ctx.fillStyle=color;ctx.fill();}
    ctx.globalAlpha=1;ctx.restore();this.renderOriginCard(w,h);if(this.flowPaths.length||this.newLearned.length)this.startFlow();else this.stopFlow();this.root.querySelector('[data-zoom-level]').textContent=`${Math.round(this.zoom*100)}%`;}
  stopFlow(){
    cancelAnimationFrame(this.flowFrame);this.flowFrame=null;
    this.flowCtx?.clearRect(0,0,this.flowCanvas.width,this.flowCanvas.height);
  }
  startFlow(){
    if(this.flowFrame!==null||!this.visible||document.hidden||this.motion.matches||this.abort.signal.aborted||(!this.flowPaths.length&&!this.newLearned?.length))return;
    this.flowFrame=requestAnimationFrame(time=>{this.flowFrame=null;this.drawFlow(time);});
  }
  drawFlow(time){
    if(!this.visible||document.hidden||this.motion.matches||this.abort.signal.aborted)return;
    const w=this.stage.clientWidth,h=this.stage.clientHeight,dpr=Math.min(devicePixelRatio||1,2);
    if(!w||!h)return;
    if(this.flowCanvas.width!==Math.round(w*dpr)||this.flowCanvas.height!==Math.round(h*dpr)){
      this.flowCanvas.width=Math.round(w*dpr);this.flowCanvas.height=Math.round(h*dpr);
    }
    const ctx=this.flowCtx;ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
    // Animate the overlay only: the full graph stays demand-rendered.
    for(const [i,{a,b,c1,c2,learned}] of this.flowPaths.entries()){
      const t=(time/5200+i*.173)%1,u=1-t;
      const x=(u*u*u*a.x+3*u*u*t*c1.x+3*u*t*t*c2.x+t*t*t*b.x)*this.zoom+this.pan.x;
      const y=(u*u*u*a.y+3*u*u*t*c1.y+3*u*t*t*c2.y+t*t*t*b.y)*this.zoom+this.pan.y;
      if(x<0||x>w||y<0||y>h)continue;
      ctx.globalAlpha=Math.sin(Math.PI*t)*.85;ctx.fillStyle=learned?'#66ffda':'#b7d8d1';
      ctx.beginPath();ctx.arc(x,y,1.8,0,Math.PI*2);ctx.fill();
    }
    for(const node of (this.newLearned||[]).slice(0,16)){const age=(Date.now()-node.raw.createdAt)/12000;if(age<0||age>=1)continue;const phase=(time/1400)%1;ctx.globalAlpha=(1-phase)*(1-age)*.7;ctx.strokeStyle='#52e5c2';ctx.lineWidth=1.2;ctx.beginPath();ctx.arc(node.x*this.zoom+this.pan.x,node.y*this.zoom+this.pan.y,learnedRadius(node,this.zoom)+phase*15,0,Math.PI*2);ctx.stroke();}this.newLearned=(this.newLearned||[]).filter(n=>Date.now()-n.raw.createdAt<12000);
    ctx.globalAlpha=1;this.startFlow();
  }
  setSealFindings(findings,id){this.sealFindings=findings;this.sealIdentity=id;this.renderSelectedSeal();}
  renderSelectedSeal(){
    const panel=this.root.querySelector('[data-memory-seal-detail]');if(!panel)return;
    const finding=this.sealIdentity===this.state?.mindlingId?this.sealFindings?.find(item=>item.memoryId===panel.dataset.memorySealDetail):null;
    const content=panel.querySelector('[data-memory-seal-content]');renderSealDetail(content,finding);
  }
  renderInspector(){const host=this.root.querySelector('.memory-inspector-content'),title=this.root.querySelector('#memory-inspector-title'),node=this.positions?.get(this.selected)||this.taskNodes?.get(this.selected);const previousSeal=host.querySelector('[data-memory-seal-detail]');host.replaceChildren();
    if(!node){title.textContent='Follow a thought.';host.append(el('p','Select a memory to see what it holds, how it has grown, and where it connects.'));return;}
    if(node.kind==='research'){title.textContent=node.root?'Learning task':node.label;renderTaskInspector(host,node,{onAction:this.onLearningTask,refresh:()=>this.renderInspector(),memories:this.graph.memories});return;}
    if(node.kind!=='memory'){title.textContent=node.displayLabel||node.label;host.append(el('p',`${(node.descendantMemoryIds||node.memoryIds).length} canonical memories · ${node.kind==='area'?'Knowledge area':'Topic'}`));const candidates=this.filtered.memories.filter(memory=>(node.kind==='area'||node.hierarchyArea)?(memory.areaId===node.id||memory.ancestorAreaIds?.includes(node.id)):memory.topicId===node.id);for(const memory of candidates.slice(0,8)){host.append(memoryButton(memory));}
      const relations=this.graph.edges.filter(e=>e.origin==='semantic-area'&&(e.from===node.id||e.to===node.id));
      if(relations.length){
        const tags=el('div',undefined,'connected-area-tags');
        for(const edge of relations){
          const target=this.graph.areas.find(area=>area.id===(edge.from===node.id?edge.to:edge.from));
          if(!target)continue;
          const button=el('button',undefined,'connected-area-tag');
          button.type='button';button.dataset.selectMemory=target.id;
          button.style.setProperty('--memory-area-color',this.colors.get(target.id)||NEUTRAL_COLOR);
          button.append(el('span',target.label));tags.append(button);
        }
        if(tags.childElementCount)host.append(el('h4','Connected areas'),tags);
      }

      return;}
    const memory=node.raw,byId=new Map(this.graph.nodes.map(item=>[item.id,item])),label=memoryLabel(node);title.textContent=label.title;
    host.append(el('span',node.historical?'Historical memory':'Current memory',`memory-status-chip ${node.historical?'historical':''}`));
    const dl=el('dl',undefined,'inspector-facts');const field=(name,value)=>{const row=el('div');row.append(el('dt',name),el('dd',value));dl.append(row);};
    field('Knowledge area',node.areaPath?.join(' › ')||label.subtitle);if(label.topic&&label.topic!==label.title)field('Topic',label.topic);
    if(memory.exchangeOrigin){
      field('Learned from Mindling',memory.exchangeOrigin.mindlingId||'Agent Mind');field('Claim status','Not independently verified');if(memory.exchangePropagation)field('Forwarding hops',String(memory.exchangePropagation.hops.length));
      const origin=el('p','Verifying origin signatures…','agent-memory-origin');host.append(origin);
      const proof=this.originProof((this.state.memories||[]).find(m=>m.id===memory.id)||memory);void proof.promise.then(result=>{if(origin.isConnected)origin.textContent=result?.valid?(result.contentMatches?'Origin verified · both Q-DNA signatures valid':'Origin verified · local content revised'):'Origin proof failed verification';});
    }
    field('Strength',displayMemoryStrength(memory.strength));field('Activations',Number.isSafeInteger(memory.activations)&&memory.activations>=0?String(memory.activations):'Not recorded');host.append(dl);
    if(this.onOpenMemorySeal){if(previousSeal&&previousSeal.dataset.memorySealDetail===memory.id&&this.sealIdentity===this.state?.mindlingId){host.append(previousSeal);this.renderSelectedSeal();}else{const panel=el('section',undefined,'memory-seal-detail');panel.dataset.memorySealDetail=memory.id;panel.append(el('h4','Quantum Memory Seal'));const detail=el('div');detail.dataset.memorySealContent='';panel.append(detail);const open=el('button','Inspect seal →','memory-seal-open');open.type='button';open.addEventListener('click',()=>this.onOpenMemorySeal(memory.id));panel.append(open);host.append(panel);this.renderSelectedSeal();}}
    const related=this.graph.edges.filter(edge=>edge.kind!=='hierarchy'&&(edge.from===node.id||edge.to===node.id)),seen=new Set();
    if(related.length){host.append(el('h4','Connected memories'));for(const edge of related){const id=edge.from===node.id?edge.to:edge.from;if(seen.has(id))continue;seen.add(id);const target=byId.get(id);if(target?.kind==='memory')host.append(memoryButton(target));}}
  }
  renderRadar(){const host=this.root.querySelector('.memory-radar'),list=this.root.querySelector('.coverage-values');host.replaceChildren();list.replaceChildren();const axes=this.graph.coverage;
    if(axes.length<3){const empty=el('div',undefined,'radar-waiting');empty.append(el('span','◈'),el('p',axes.length?'A little more variety.':'Room to grow.'),el('small',axes.length?'A radar needs at least three real knowledge areas. Your actual counts appear below.':'Your knowledge distribution will appear as current memories accumulate.'));host.append(empty);}
    else{const scale=Math.ceil(Math.max(...axes.map(axis=>axis.share))*10)/10;
      const chart=svg('svg',{viewBox:'0 0 320 290',role:'img','aria-label':'Knowledge distribution: percentage of current memories by area'}),cx=160,cy=142,r=94;
      const point=(i,value)=>{const a=-Math.PI/2+i*Math.PI*2/axes.length;return [cx+Math.cos(a)*r*value,cy+Math.sin(a)*r*value];};
      for(const value of [.25,.5,.75,1])chart.append(svg('polygon',{points:axes.map((_,i)=>point(i,value).join(',')).join(' '),fill:'none',stroke:'#a7d5cf20','stroke-width':1}));
      axes.forEach((axis,i)=>{const [x,y]=point(i,1);chart.append(svg('line',{x1:cx,y1:cy,x2:x,y2:y,stroke:'#a7d5cf20'}));const [lx,ly]=point(i,1.22),text=svg('text',{x:lx,y:ly,'text-anchor':'middle','dominant-baseline':'middle'});text.textContent=compact(axis.label,17);chart.append(text);});
      chart.append(svg('polygon',{points:axes.map((axis,i)=>point(i,axis.share/scale).join(',')).join(' '),fill:'#82dfcf20',stroke:'#82dfcf','stroke-width':1.8,'stroke-linejoin':'round'}));axes.forEach((axis,i)=>{const [x,y]=point(i,axis.share/scale),circle=svg('circle',{cx:x,cy:y,r:3,fill:'#c1fff1',tabindex:0}),title=svg('title');title.textContent=`${axis.label}: ${axis.count} of ${this.graph.stats.current} current memories (${Math.round(axis.share*100)}%)`;circle.append(title);chart.append(circle);});host.append(chart);const scaleLabel=el('p',`Radial scale: 0–${Math.round(scale*100)}% of current memories`,'radar-scale-label');host.append(scaleLabel);}
    for(const axis of axes){const li=el('li');li.style.setProperty('--memory-area-color',this.colors.get(axis.id)||NEUTRAL_COLOR);const name=el('span',axis.label),value=el('b',`${axis.count} · ${Math.round(axis.share*100)}%`);li.append(name,value);li.title=axis.members?axis.members.map(a=>`${a.label}: ${a.count}`).join(', '):`${axis.label}: ${axis.count} current canonical memories`;list.append(li);}
  }
  connectMemoryPair(a,b){return this.assessConnection([a,b],this.onConnectMemories);}
  connectAreaPair(a,b){return this.assessConnection([a,b],this.onConnectAreas);}
  async assessConnection(ids,connect){
    if(this.connectionBusy||!connect)return;
    this.connectionBusy=true;
    const identity=this.viewIdentity;
    this.connectionVisual={ids,state:'pending'};
    this.drawSoon();
    try{
      const result=await connect(ids,identity);
      if(this.abort.signal.aborted||this.viewIdentity!==identity)return;
      const accepted=['CONNECTED','ALREADY_CONNECTED','RELATED','OVERLAPS','CONTAINS'].includes(result?.code);
      const rejected=['REJECTED','UNRELATED','INSUFFICIENT_EVIDENCE','CONFLICT'].includes(result?.code);
      this.connectionVisual={ids,state:accepted?'valid':rejected?'unavailable':'paused'};
      this.dirty=true;this.queueBuild();this.drawSoon();
    }catch{
      if(this.viewIdentity===identity)this.connectionVisual={ids,state:'paused'};
      this.drawSoon();
    }finally{this.connectionBusy=false;}
  }
  previewMerge(x,y){
    if(!this.onMergeAreas||!this.drag?.cluster)return;
    const root=this.drag.cluster.root.node,excluded=new Set(this.drag.cluster.points.map(p=>p.node.id)),wx=(x-this.pan.x)/this.zoom,wy=(y-this.pan.y)/this.zoom;
    const target=this.layout.nodes.find(n=>n.kind==='area'&&!excluded.has(n.id)&&Math.hypot(n.x-wx,n.y-wy)<=n.r+10/this.zoom);
    if(!target){this.mergePreview=null;return;}if(this.mergePreview?.targetId===target.id)return;
    const proposal=mergeProposal(this.graph,this.state.knowledgeHierarchy,root.id,target.id);
    const association=proposal.code==='ASSOCIATION_ONLY';
    const involved=new Set([...clusterPositions(this.layout,root.id),...clusterPositions(this.layout,target.id)].map(p=>p.node.id));let layout=null,radius=target.r;
    if(proposal.valid){const mind=commitHierarchy(this.state,this.graph,proposal),g=graphData(mind);layout=layoutGraph(filterGraph(g,{area:proposal.parentId}));const parent=layout.nodes.find(n=>n.id===proposal.parentId);radius=parent.r;const dx=target.x-parent.x,dy=target.y-parent.y;layout.nodes.forEach(n=>{n.x+=dx;n.y+=dy;involved.add(n.id);});}
    this.mergePreview={targetId:target.id,proposal,radius,layout,involved,available:proposal.valid||association,state:proposal.valid||association?'valid':proposal.code==='MISSING_CONTAINMENT'&&this.onConnectAreas?'pending':'unavailable',since:performance.now()};
    const preview=this.mergePreview;
    if(preview.state==='pending')void areaPairVisualState(this.state,[root.id,target.id]).then(state=>{
      if(this.mergePreview===preview){preview.state=state;this.drawSoon();}
    });


  }
  async commitMerge(proposal,targetId){
    const target=this.positions.get(targetId),anchor=target?{x:target.x,y:target.y}:null;this.mergeBusy=true;clearTimeout(this.saveTimer);const identity=this.viewIdentity;
    try{await this.saveChain;await this.onMergeAreas(proposal,identity);if(this.abort.signal.aborted||identity!==this.viewIdentity)return;delete this.savedPositions[proposal.childId];if(anchor)this.savedPositions[proposal.parentId]=anchor;this.layout=null;this.dirty=true;this.queueBuild();}
    catch{if(!this.abort.signal.aborted)this.root.querySelector('.graph-message').textContent='The merge could not be saved. Knowledge is unchanged; try again.';}
    finally{this.mergeBusy=false;this.scheduleSave();this.drawSoon();}
  }
  capturePositions(){if(!this.layout||this.loadingView||this.mergeBusy||this.layoutHierarchyRevision!==(this.state?.knowledgeHierarchy?.revision||0))return;const known=new Set(this.graph?.areas.map(a=>a.id)||[]);this.savedPositions=Object.fromEntries([...Object.entries(this.savedPositions).filter(([id])=>known.has(id)),...this.layout.nodes.filter(n=>n.kind==='area').map(n=>[n.id,{x:n.x,y:n.y}])]);this.positionsHierarchyRevision=this.layoutHierarchyRevision;}
  applyPositions(){for(const area of this.layout.nodes.filter(n=>n.kind==='area').sort((a,b)=>(a.ancestorIds?.length||0)-(b.ancestorIds?.length||0))){if(area.parentId&&this.positionsHierarchyRevision!==(this.state.knowledgeHierarchy?.revision||0))continue;const saved=this.savedPositions[area.id];if(!saved)continue;const dx=saved.x-area.x,dy=saved.y-area.y;for(const p of clusterPositions(this.layout,area.id)){p.node.x+=dx;p.node.y+=dy;}}}
  async restoreView(){
    const identity=this.state.mindlingId||this.state.id;if(!identity||identity===this.viewIdentity)return;
    this.cancelDrag();this.elastic=null;this.springTime=null;clearTimeout(this.saveTimer);
    this.tasksOpen=false; // Retain compatibility with saved view preferences.
    this.showSidebarTab(false);
    this.connectionVisual=null;this.originCache.clear();this.hideOriginCard();this.viewIdentity=identity;this.autoFit=true;this.fitted=false;this.zoom=1;this.pan={x:0,y:0};this.savedPositions={};this.memoryOffsets={};this.viewRevision=0;this.layout=null;this.selected=null;this.taskQuery='';this.taskFilter='all';this.taskPage=this.page=0;this.loadingView=true;
    try{const saved=await this.onMemoryView?.(identity);if(this.abort.signal.aborted||identity!==this.viewIdentity)return;
      if(saved?.version===1){this.viewRevision=saved.revision;this.positionsHierarchyRevision=saved.hierarchyRevision;const view=cleanView(saved);const {positions,...preferences}=view;Object.assign(this,{...preferences,savedPositions:positions});this.showSidebarTab(view.browseOpen);this.fitted=!view.autoFit;}
      this.root.querySelector('[data-task-search]').value=this.taskQuery;this.root.querySelector('[data-task-filter]').value=this.taskFilter;
    }catch{if(!this.abort.signal.aborted)this.root.querySelector('.graph-message').textContent='Saved layout is unavailable.';}
    finally{if(identity===this.viewIdentity){this.loadingView=false;this.dirty=true;if(!this.abort.signal.aborted&&this.visible)this.queueBuild();}}
  }
  scheduleSave(delay=350){
    if(!this.onMemoryView||this.loadingView||this.drag||this.elastic?.active||this.mergeBusy||!this.viewIdentity)return;clearTimeout(this.saveTimer);
    const identity=this.viewIdentity;
    // Capture now, including before teardown. Actual writes are bounded and serialized.
    this.capturePositions();const value=cleanView({...this,positions:this.savedPositions}),hierarchyRevision=this.state?.knowledgeHierarchy?.revision||0;
    const save=()=>{this.saveChain=this.saveChain.catch(()=>{}).then(async()=>{if(identity!==this.viewIdentity)return;const result=await this.onMemoryView(identity,{...value,revision:this.viewRevision,hierarchyRevision});if(identity===this.viewIdentity)this.viewRevision=result.revision;}).catch(()=>{if(identity===this.viewIdentity&&!this.abort.signal.aborted)this.root.querySelector('.graph-message').textContent='Layout was not saved because local state changed. Reload to use the saved view.';});};
    if(delay)this.saveTimer=setTimeout(save,delay);else save();
  }
  destroy(){if(this.abort.signal.aborted)return;this.cancelDrag?.();this.capturePositions();this.scheduleSave();this.visible=false;this.stopFlow();this.flowPaths=[];this.generation++;document.removeEventListener('visibilitychange',this.visibility);this.abort.abort();this.originCache.clear();this.observer.disconnect();cancelAnimationFrame(this.frame);this.frame=null;this.layout=null;this.graph=null;this.state=null;this.taskNodes=null;this.onLearningTask=null;this.filtered=null;this.positions=null;this.signature=null;this.colors=null;this.drag=null;this.canvas.width=0;this.canvas.height=0;this.ctx=null;this.root.replaceChildren();}
}
