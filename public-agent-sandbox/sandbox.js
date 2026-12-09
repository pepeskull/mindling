import {sandboxDatabase} from '../src/network/agent-sandbox-db.js';
import {AgentDiscovery} from '../src/network/agent-discovery.js';
import {AgentP2P} from '../src/network/agent-p2p.js';
import {AgentMultiPeer} from '../src/network/agent-multi-peer.js';
import {messageText} from '../src/network/agent-conversation.js';
import {verifyMemoryLedger,memorySnapshot} from '../src/identity/qdna-memory-seal.js';
import {verifyQdnaCertificate} from '../src/identity/qdna-certificate.js';
import {projectVerifiedMemoryHistory} from '../src/identity/qdna-memory-history.js';
import {verifyReceivedOrigin} from '../src/network/agent-knowledge-policy.js';
import {renderKnowledgeHistory} from '../src/ui/agent-knowledge-view.js';
import {renderSealDetail} from '../src/ui/memory-seal-detail.js';
import {BrainRenderer} from '../src/renderer/brain-renderer.js';
import {NetworkSimulation} from '../src/preview/evolution-model.js';
import {NeuralMemoryView} from '../src/memory/neural-memory-view.js';
import {NetworkMeter,formatNetworkBytes} from '../src/network/agent-network-meter.js';

const el=id=>document.getElementById(id);
const meter=new NetworkMeter();
let db,discovery,token='',busy=true,authError=false,brain,memoryView,latest,revision=-1,renderGeneration=0,activePage='dashboard',findings=[];
const network=new NetworkSimulation();network.configure(7,[]);
const initialSeed=new URL(location.href).searchParams.get('seed');
if(initialSeed!==null)el('seed').value=initialSeed;
const params=new URL(location.href).searchParams;
const instance=params.get('instance');
if(params.get('mode')==='p2p'||params.get('mode')==='legacy')el('transport').value=params.get('mode');
const budget=Number(params.get('budget'));if([2,4,9,16].includes(budget))el('peer-budget').value=String(budget);
const direct=()=>discovery instanceof AgentP2P||discovery instanceof AgentMultiPeer;
const multi=()=>discovery instanceof AgentMultiPeer;
function transportControls(){el('role-control').hidden=el('transport').value!=='p2p';el('peer-budget').parentElement.hidden=el('transport').value!=='multi';}
el('transport').addEventListener('change',transportControls);transportControls();
el('instance-label').textContent=instance?'Independent sandbox instance: '+instance:'Default sandbox instance (existing memories preserved)';
el('p2p-role').value=(params.get('role')|| (initialSeed==='2'?'answer':'offer'))==='answer'?'answer':'offer';
if(params.has('room'))el('p2p-room').value=params.get('room');
const append=(parent,title,body)=>{
 const div=document.createElement('div'),h=document.createElement('strong'),p=document.createElement('span');
 div.className='sandbox-record';h.textContent=title;p.textContent=body;div.append(h,p);parent.append(div);return div;
};
function setStatus(state,message){el('status').dataset.state=state;el('status').textContent=message;}
function showPage(page){
 activePage=page;
 for(const button of document.querySelectorAll('[data-page]')){if(button.dataset.page===page)button.setAttribute('aria-current','page');else button.removeAttribute('aria-current');}
 for(const panel of document.querySelectorAll('[data-page-panel]'))panel.hidden=panel.dataset.pagePanel!==page;
 memoryView?.setVisible(page==='memories');
 if(page==='dashboard'&&brain)brain.resize(el('brain').clientWidth,el('brain').clientHeight);
}
for(const button of document.querySelectorAll('[data-page]'))button.addEventListener('click',()=>showPage(button.dataset.page));
function drawNetwork(){
 const state=discovery?.state||'idle',connections=discovery?.connections||[],peers=discovery?.peers||[];
 if(authError)setStatus('unavailable','Diagnostics token rejected. Enter the correct token.');
 else if(!busy)setStatus(state,state==='unavailable'?(discovery?.error||'Test network unavailable · retrying automatically'):state==='ready'?(multi()?'Authenticated P2P · '+connections.length+' peers · discovery '+(discovery.discoveryEnabled?'enabled':'paused'):direct()?'Authenticated P2P · Redis signaling closed':'Isolated test network active'):state==='sleeping'?'Network sleeping · automatic rendezvous scheduled':state==='discovering'?'Discovering other test Mindlings…':'Not connected · enter your diagnostics token');
 el('social').textContent=connections.length?'Connected · '+connections.length+' Mindling'+(connections.length===1?'':'s'):'Not connected';
 el('network-status').textContent=peers.length+' discovered · '+connections.length+' connected'+(multi()&&discovery.error?' · '+discovery.error:'');
 for(const id of ['peers','network-peers']){
  const host=el(id);host.replaceChildren();
  if(!peers.length)append(host,'No peers yet','Open the sandbox in another browser with the same diagnostics token.');
  for(const p of peers)append(host,p.id,(connections.some(c=>c.fingerprint===p.fingerprint)?'Connected · mutual consent':'Discovered · awaiting handshake')+' · '+p.shared.join(' · '));
 }
 el('conversations').replaceChildren();
 for(const [,list] of discovery?.conversations||[])for(const m of list)append(el('conversations'),m.sender===latest?.record.fingerprint?'Your Mindling':m.mindlingId,messageText(m.profile));
 if(!el('conversations').childElementCount)append(el('conversations'),'Awaiting conversation','Mindlings initiate their own conversations after a mutual handshake.');
}
async function draw(){
 drawNetwork();if(!db)return;
 const generation=++renderGeneration,s=await db.readSnapshot();
 if(!s||generation!==renderGeneration)return;
 if(s.revision===revision){if(latest)drawCollaboration(latest.state.mind);return;}
 const mind=s.state.mind;
 const [ledger,cert]=await Promise.all([verifyMemoryLedger({head:s.head,seals:s.seals},s.record.certificate),verifyQdnaCertificate(s.record.certificate)]);
 const origins=await Promise.all(mind.memories.map(m=>verifyReceivedOrigin(m,s.record.fingerprint)));
 if(generation!==renderGeneration)return;
 latest=s;revision=s.revision;
 const {histories}=projectVerifiedMemoryHistory(ledger.seals);
 const seals=new Map(ledger.seals.map(x=>[x.payload.memoryId,x]));
 findings=mind.memories.map(m=>({memoryId:m.id,title:m.concept,status:seals.get(m.id)?.snapshot===memorySnapshot(m)?'quantum-sealed':'integrity-failed',origin:m.source,revisions:histories.get(m.id)?.length||0,history:histories.get(m.id)||[]}));
 const sealed=findings.filter(x=>x.status==='quantum-sealed').length,received=mind.memories.filter(m=>m.exchangeOrigin).length;
 el('name').textContent=mind.name;el('identity').textContent=mind.id+' · Hybrid identity';el('pathways').textContent=mind.pathways.join(' · ');
 const traits='Creative '+mind.traits.creative+' · Exploratory '+mind.traits.exploratory+' · Collaborative '+mind.traits.collaborative;
 el('personality').textContent=traits;el('development-traits').textContent=traits;el('development-seed').textContent='Scenario seed: '+s.seed;
 const summary=mind.memories.length+' memories · '+sealed+' quantum sealed · '+received+' received';
 drawCollaboration(mind);
 el('counts').textContent=summary;el('counts').dataset.received=String(received);el('counts').dataset.memories=String(mind.memories.length);el('counts').dataset.sealed=String(sealed);
 el('memory-summary').textContent=summary;el('dna-memory-summary').textContent=summary+' · '+(mind.memories.length-sealed)+' integrity issues';
 el('dna-id').textContent=mind.id;el('dna-state').textContent=cert.valid?'Both hybrid certificate signatures verified':'Identity verification failed';
 el('memories').replaceChildren();
 for(const [i,m] of mind.memories.entries()){
  const row=append(el('memories'),m.concept,m.content),detail=document.createElement('small');
  detail.textContent=m.exchangeOrigin?'Received from '+m.exchangeOrigin.mindlingId+' · '+(origins[i]?.valid&&origins[i]?.contentMatches?'Origin verified':'Origin check failed')+(m.exchangeRelay?' · Forwarded with original proof':'')+' · Unverified claim':'Original synthetic fixture';
  row.append(detail);
 }
 const old=el('seal-select').value;
 el('seal-select').replaceChildren(new Option('Select a memory',''),...findings.map(f=>new Option(f.title,f.memoryId)));
 if(findings.some(f=>f.memoryId===old))el('seal-select').value=old;
 renderSealDetail(el('seal-detail'),findings.find(f=>f.memoryId===el('seal-select').value));
 renderKnowledgeHistory(el('events'),mind.networkExchangeHistory,12);
 renderKnowledgeHistory(el('network-events'),mind.networkExchangeHistory,40);
 if(brain)brain.update(mind);
 memoryView?.update(mind);memoryView?.setSealFindings(findings,mind.id);
 drawNetwork();
}
let rendering=false,renderPending=false;
const render=()=>{
 if(document.hidden&&direct())return;renderPending=true;if(rendering)return;rendering=true;
 void (async()=>{try{while(renderPending&&!(document.hidden&&direct())){renderPending=false;await draw();}}catch{setStatus('unavailable','Sandbox storage or cryptographic verification failed.');}finally{rendering=false;}})();
};
function drawCollaboration(mind){
 const relationships=Object.values(mind.networkRelationships||{}),active=new Set((discovery?.connections||[]).map(c=>c.fingerprint));
 el('relationship-summary').textContent=relationships.length+' known relationships · '+relationships.filter(r=>active.has(r.fingerprint)).length+' connected';
 const host=el('relationships');host.replaceChildren();
 for(const r of relationships.sort((a,b)=>b.lastSeen-a.lastSeen))append(host,r.id,(active.has(r.fingerprint)?'Connected':'Offline / remembered')+' · '+r.sessions+' sessions · '+Object.keys(r.questions||{}).length+' discussed pairs');
 const events=relationships.flatMap(r=>(r.events||[]).map(e=>({...e,peer:r.id}))).sort((a,b)=>b.at-a.at).slice(0,40);
 const dialogue=el('collab-dialogue');dialogue.replaceChildren();for(const e of events)append(dialogue,e.peer+' · '+e.direction+' · '+e.kind,e.text);
 if(!events.length)append(dialogue,'Awaiting shared evidence','Questions are generated only for known related concepts.');
 const hypotheses=el('collab-hypotheses');hypotheses.replaceChildren();for(const r of relationships)for(const h of (r.hypotheses||[]).slice(-20))append(hypotheses,r.id+' · Unverified hypothesis',h.text);
 if(!hypotheses.childElementCount)append(hypotheses,'No hypotheses yet','Reflections are stored separately from canonical memories.');
}
let adding=false;
async function introduce(){if(adding||busy||!db)return;adding=true;el('add-evidence').disabled=true;
 try{const fact=await db.addFixture();el('evidence-status').textContent=fact?'New sealed test fact: '+fact:'All curated test facts already known.';render();}
 catch(e){el('evidence-status').textContent=e.message;}finally{adding=false;el('add-evidence').disabled=false;}
}
el('add-evidence').addEventListener('click',()=>void introduce());
setInterval(()=>{if(el('auto-evidence').checked&&multi()&&discovery.context)void introduce();},60000);
el('seal-select').addEventListener('change',()=>renderSealDetail(el('seal-detail'),findings.find(f=>f.memoryId===el('seal-select').value)));
function openSeal(id){showPage('dna');el('seal-select').value=id;renderSealDetail(el('seal-detail'),findings.find(f=>f.memoryId===id));}
async function sync(){
 if(!discovery||!db||!token||document.hidden&&!(direct()))return;
 const s=await db.readSnapshot();discovery.sync({id:s.identity.mindlingId,fingerprint:s.record.fingerprint});
}
async function start(){
 if(busy||!db)return;busy=true;el('start').disabled=true;authError=false;
 try{
  token=el('token').value;el('token').value='';if(token.length<10)throw Error('Enter the existing diagnostics access token.');
  discovery?.stop();
  const fetcher=async(url,options)=>{
   const endpoint=url.split('/').pop();
   const category=endpoint==='p2p-signal'&&JSON.parse(options.body).op==='join'?'p2p-discovery':endpoint;
   const target=endpoint==='p2p-signal'?'/api/mindling/p2p-signal':'/api/mindling/agent-sandbox?action='+encodeURIComponent(endpoint);
   const response=await meter.measure(category,options.body,()=>fetch(target,{...options,headers:{...options.headers,Authorization:'Bearer '+token}}));
   renderPerformance();
   if(response.status===401){authError=true;token='';discovery?.stop();el('disconnect').disabled=true;render();}
   return response;
  };
  discovery=el('transport').value==='multi'?new AgentMultiPeer(db,render,{fetcher,room:el('p2p-room').value.trim(),capacity:Number(el('peer-budget').value),onKnowledge:render}):el('transport').value==='p2p'?new AgentP2P(db,render,{fetcher,role:el('p2p-role').value,room:el('p2p-room').value.trim(),onKnowledge:render}):new AgentDiscovery(db,render,{scope:'sandbox',fetcher,onKnowledge:render});
  await sync();el('disconnect').disabled=false;
 }catch(e){setStatus('unavailable',e.message);}finally{busy=false;el('start').disabled=false;render();}
}
el('start').addEventListener('click',()=>void start());
el('disconnect').addEventListener('click',()=>{token='';authError=false;discovery?.stop();el('disconnect').disabled=true;render();});
el('reset').addEventListener('click',async()=>{
 if(busy||!db)return;busy=true;el('reset').disabled=true;el('start').disabled=true;discovery?.stop();setStatus('initializing','Generating a new test identity…');
 try{await db.reset(el('seed').value||null);revision=-1;renderGeneration++;await draw();await sync();}
 catch(e){setStatus('unavailable',e.message);}
 finally{busy=false;el('reset').disabled=false;el('start').disabled=false;render();}
});
document.addEventListener('visibilitychange',()=>{
 if(direct()){
  // Hiding a tab is not disconnecting. WebRTC and signed lease checks
  // continue independently of the visible dashboard and renderer.
  if(!document.hidden){discovery.resume();render();renderPerformance();}
  return;
 }
 if(document.hidden)discovery?.stop();else void sync().then(render);
});
window.addEventListener('pagehide',()=>{
 if(direct()){token='';discovery.stop();el('disconnect').disabled=true;}
});
window.addEventListener('pageshow',()=>{render();renderPerformance();});
window.addEventListener('online',()=>{if(!(direct()))void sync().then(render);});
window.addEventListener('offline',()=>{discovery?.stop();if(direct()){token='';el('disconnect').disabled=true;}render();});
let last=0;
function animate(time){
 requestAnimationFrame(animate);
 if(!brain||document.hidden||activePage!=='dashboard'){last=0;return;}
 const delta=last?Math.min(.1,(time-last)/1000):0;last=time;
 network.setLivePeers(7,(discovery?.connections||[]).map(p=>({...p,id:p.fingerprint,name:p.id,stage:7,lifeState:'ALIVE',demo:false,connections:[]})));
 network.setLiveTraffic(discovery?.traffic||[]);
 brain.interaction.update(delta);brain.render(time/1000,delta,network);
}
async function init(){
 try{
  db=await sandboxDatabase({seed:el('seed').value||null,instance});
  const s=await db.readSnapshot();
  memoryView=new NeuralMemoryView(el('memory-view'),{onOpenMemorySeal:openSeal});memoryView.showSidebarTab(true);
  await draw();
  el('start').disabled=false;el('reset').disabled=false;el('add-evidence').disabled=false;
  busy=false;render();
  try{
   brain=new BrainRenderer(el('brain'),null,{externallyScheduled:true});
   await brain.initialize(s.state.mind);
   if(latest)brain.update(latest.state.mind);
   const resize=()=>brain.resize(el('brain').clientWidth,el('brain').clientHeight);
   new ResizeObserver(resize).observe(el('brain'));resize();requestAnimationFrame(animate);
  }catch{el('brain').textContent='Neural renderer unavailable on this device. Network tests can still run.';}
 }catch(e){busy=false;setStatus('unavailable',e.message||'Sandbox unavailable');}
}
function renderPerformance(){
 const {total:t,recent:r,endpoints,elapsedMs}=meter.snapshot(),fmt=formatNetworkBytes,n=v=>v.toLocaleString('en-US');
 const mode=discovery?.mode||'disconnected',wake=discovery?.nextWake||0;
 el('performance-mode').textContent=({active:'Active',idle:'Idle · zero scheduled traffic',dormant:'Dormant · zero scheduled traffic',budget:'Budget pause',retry:'Retry backoff',disconnected:'Disconnected',signaling:'P2P signaling',authenticating:'Authenticating direct channel',p2p:'Authenticated P2P · Redis closed',multi:'Authenticated multi-peer P2P',failed:'P2P unavailable'})[mode]||mode;
 el('performance-wake').textContent=mode==='p2p'?'Direct connection · '+Math.floor((Date.now()-discovery.establishedAt)/1000)+' s established':mode==='failed'?(discovery.error||'Direct connection failed'):wake> Date.now()?'Next network cycle in '+Math.ceil((wake-Date.now())/1000)+' s':'No pending scheduled cycle';
 const set=(id,value)=>{el(id).textContent=value;};
 for(const [id,key] of [['redis','redisRequests'],['lua','luaCalls'],['api','apiCalls']]){
  set('perf-'+id,n(t[key]));set('perf-'+id+'-recent',n(r[key])+' / last 5 min');
 }
 set('perf-redis-bytes',fmt(t.redisSent+t.redisReceived));set('perf-redis-bytes-recent',fmt(r.redisSent+r.redisReceived)+' / last 5 min');
 set('perf-api-bytes',fmt(t.apiSent+t.apiReceived));set('perf-api-bytes-recent',fmt(r.apiSent+r.apiReceived)+' / last 5 min');
 set('perf-cache',n(t.scriptHits)+' / '+n(t.scriptMisses));
 set('perf-skips',n((discovery?.reusedHandshakes||0)+(discovery?.skippedConversations||0)+(discovery?.skippedOffers||0))+' avoided operations');
 set('perf-elapsed','Session: '+Math.floor(elapsedMs/1000)+' s · '+n(t.errors)+' failed API requests');
 set('perf-incomplete',t.unknown?n(t.unknown)+' incomplete measurements':'All returned measurements accounted for');
 const p=direct()?discovery.stats:null;
 el('multi-performance').hidden=!multi();
 if(multi()){
  const d=endpoints.find(([key])=>key==='p2p-discovery')?.[1];
  set('perf-links',String(discovery.connections.length));set('perf-budget',discovery.capacity+' simultaneous connection budget');
  set('perf-dialogue',n(p.dialogue)+' / '+n(p.reflections));set('perf-relays',n(p.relays)+' relay frames');
  set('perf-directory',n(d?.redisRequests||0));set('perf-directory-bytes',fmt((d?.redisSent||0)+(d?.redisReceived||0)));
  el('toggle-discovery').textContent=discovery.discoveryEnabled?'Pause discovery for benchmark':'Resume discovery';
  el('toggle-discovery').disabled=!discovery.context;
  set('discovery-note',discovery.scanning?'Discovery request in progress':discovery.discoveryEnabled?'Discovery enabled · separate Redis cost':'Discovery paused · existing channels remain active');
  const host=el('perf-peer-links');host.replaceChildren();for(const link of discovery.links){const row=document.createElement('tr');for(const value of [link.id,link.mode+(link.error?' · '+link.error:''),link.path,n(link.stats.sent)+' / '+n(link.stats.received),fmt(link.stats.sentBytes+link.stats.receivedBytes)]){const c=document.createElement('td');c.textContent=value;row.append(c);}host.append(row);}
 }
 el('p2p-performance').hidden=!p;
 set('perf-p2p-frames',p?n(p.sent)+' / '+n(p.received):'0 / 0');set('perf-p2p-verified',n(p?.verified||0)+' verified inbound frames');
 set('perf-p2p-bytes',fmt((p?.sentBytes||0)+(p?.receivedBytes||0)));set('perf-p2p-path',p?discovery.candidateType:'Connection path unknown');
 set('perf-p2p-activity',n((p?.offers||0)+(p?.receipts||0))+' / '+n(p?.conversations||0));set('perf-p2p-auth',n(p?.auth||0)+' authentication renewals received');
 const host=el('performance-endpoints');host.replaceChildren();
 for(const [name,v] of endpoints){
  const row=document.createElement('tr');for(const value of [name,n(v.apiCalls),n(v.redisRequests),n(v.luaCalls),fmt(v.redisSent+v.redisReceived)]){const cell=document.createElement('td');cell.textContent=value;row.append(cell);}host.append(row);
 }
}
el('toggle-discovery').addEventListener('click',()=>{if(multi())discovery.setDiscovery(!discovery.discoveryEnabled);renderPerformance();});
el('performance-reset').addEventListener('click',()=>{meter.reset();discovery?.resetCounters?.();if(discovery){discovery.reusedHandshakes=0;discovery.skippedConversations=0;discovery.skippedOffers=0;}renderPerformance();});
setInterval(()=>{if(!document.hidden)renderPerformance();},1000);
setInterval(()=>{if(direct())void discovery.inspectPath();},5000);
renderPerformance();
void init();
