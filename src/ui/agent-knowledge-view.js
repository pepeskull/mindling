import {readKnowledgeSharingOptions,changeKnowledgeSharing} from '../network/agent-knowledge-runtime.js';
const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
export function renderKnowledgeHistory(host,events,limit=8){
 const rows=(Array.isArray(events)?events:[]).slice(0,limit);
 const key=JSON.stringify(rows);
 if(host.knowledgeRenderKey===key)return;host.knowledgeRenderKey=key;
 host.replaceChildren();
 if(!rows.length){host.append(node('p','No verified knowledge transfers yet.','agent-knowledge-empty'));return;}
 for(const e of rows){
  const item=node('article',undefined,'agent-knowledge-event');
  const top=node('div',undefined,'agent-knowledge-heading');
  top.append(node('strong',e.direction==='incoming'?'Received':'Sent'),node('small',e.decision));
  item.dataset.decision=e.decision;
  item.append(top,node('small',e.peer,'agent-knowledge-peer'),node('p',e.content||'Signed receipt'));
  host.append(item);
 }
}
export function bindKnowledgePanel(app,signal){
 const root=document.querySelector('[data-agent-knowledge]');if(!root)return null;
 const q=s=>root.querySelector(s),select=q('[data-knowledge-select]'),toggle=q('[data-knowledge-toggle]'),preview=q('[data-knowledge-preview]'),status=q('[data-knowledge-permission-status]'),load=q('[data-knowledge-load]');
 let options=[],identity=null,busy=false;
 const selected=()=>options[Number(select.value)-1];
 const reset=()=>{options=[];select.replaceChildren(new Option('Select a memory',''));select.disabled=true;toggle.disabled=true;preview.textContent='';status.textContent='';};
 const showSelection=()=>{const o=selected();toggle.disabled=!o||busy;preview.textContent=o?.content||'';toggle.textContent=o?.allowed?'Revoke sharing permission':'Allow autonomous sharing';};
 const refresh=async()=>{
  const context=app.agentNetworkStatus?.context;if(!context)return;
  busy=true;load.disabled=true;toggle.disabled=true;status.textContent='Verifying eligible sealed memories…';
  try{
   app.external?.assertWritable();const result=await readKnowledgeSharingOptions(app.db,context);
   if(signal.aborted||app.agentNetworkStatus?.context?.id!==context.id||app.agentNetworkStatus?.context?.fingerprint!==context.fingerprint)return;
   options=result;select.replaceChildren(new Option('Select a memory',''),...options.map((o,i)=>new Option(o.title+' · '+o.topic+(o.allowed?' · Allowed':''),String(i+1))));
   select.disabled=!options.length;status.textContent=options.length?options.filter(o=>o.allowed).length+' approved memory versions':'No eligible sealed knowledge in your original Pathways.';
  }catch{status.textContent='Sharing options unavailable.';}finally{busy=false;load.disabled=false;showSelection();}
 };
 load.addEventListener('click',()=>void refresh(),{signal});
 select.addEventListener('change',showSelection,{signal});
 toggle.addEventListener('click',async()=>{
  const o=selected(),context=app.agentNetworkStatus?.context;
  if(!o||!context||busy||identity!==context.id)return;
  busy=true;toggle.disabled=true;
  try{
   await app.change(s=>changeKnowledgeSharing(s,context,o,!o.allowed),{preserveGameplay:true,networkContext:context});
   await refresh();
  }catch{status.textContent='Permission not changed. Review the current memory version again.';}
  finally{busy=false;showSelection();}
 },{signal});
 return {render(){
  const context=app.agentNetworkStatus?.context,mind=app.state?.mind;
  root.hidden=!context||mind?.id!==context.id;
  if(identity!==context?.id){identity=context?.id;reset();}
  if(root.hidden)return;
  if(mind.networkPilot===true){load.hidden=true;select.hidden=true;toggle.hidden=true;preview.hidden=true;status.textContent='Pilot: only the preloaded synthetic fixture memories are automatically shareable.';}else{load.hidden=false;select.hidden=false;toggle.hidden=false;preview.hidden=false;}
  const state=app.agentDiscovery.knowledgeStatus;
  q('[data-knowledge-status]').textContent=state==='unavailable'?'Exchange unavailable · retrying automatically':state==='exchanging'?'Evaluating knowledge…':state==='ready'?'Autonomous exchange active':'Waiting for a completed conversation.';
  renderKnowledgeHistory(q('[data-knowledge-history]'),mind.networkExchangeHistory);
 }};
}
