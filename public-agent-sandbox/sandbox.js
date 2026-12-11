import '../src/identity/qdna-browser-verification.js';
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
if(['p2p','legacy','multi-legacy'].includes(params.get('mode')))el('transport').value=params.get('mode');
const budget=Number(params.get('budget'));if([2,4,9,16].includes(budget))el('peer-budget').value=String(budget);
const automaticBudget=()=>navigator.deviceMemory&&navigator.deviceMemory<=2?4:navigator.hardwareConcurrency&&navigator.hardwareConcurrency<=2?4:navigator.hardwareConcurrency>=12&&navigator.deviceMemory>=8?16:9;
const direct=()=>discovery instanceof AgentP2P||discovery instanceof AgentMultiPeer;
const multi=()=>discovery instanceof AgentMultiPeer;
function transportControls(){el('role-control').hidden=el('transport').value!=='p2p';el('peer-budget').parentElement.hidden=!['multi','multi-legacy'].includes(el('transport').value);}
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
 if(page==='performance')renderPerformance();
 if(page==='network')drawNetwork();
 if(page==='dashboard'&&brain)brain.resize(el('brain').clientWidth,el('brain').clientHeight);
}
for(const button of document.querySelectorAll('[data-page]'))button.addEventListener('click',()=>showPage(button.dataset.page));
function drawNetwork(){
 const state=discovery?.state||'idle',connections=discovery?.connections||[],peers=discovery?.peers||[];
 if(authError)setStatus('unavailable','Diagnostics token rejected. Enter the correct token.');
 else if(!busy)setStatus(state,state==='unavailable'?(discovery?.error||'Test network unavailable · retrying automatically'):state==='ready'?(multi()?'Authenticated P2P · '+connections.length+' peers · discovery '+(discovery.discoveryMode||'active'):direct()?'Authenticated P2P · Redis signaling closed':'Isolated test network active'):state==='sleeping'?'Network sleeping · automatic rendezvous scheduled':state==='discovering'?'Discovering other test Mindlings…':'Not connected · enter your diagnostics token');
 el('social').textContent=connections.length?'Connected · '+connections.length+' Mindling'+(connections.length===1?'':'s'):'Not connected';
 el('network-status').textContent=peers.length+' discovered · '+connections.length+' connected'+(multi()&&discovery.error?' · '+discovery.error:'');
 drawMesh(connections);
 for(const id of ['peers','network-peers']){
  const host=el(id);host.replaceChildren();
  if(!peers.length)append(host,'No peers yet','Open the sandbox in another browser with the same diagnostics token.');
  for(const p of peers)append(host,p.id,(connections.some(c=>c.fingerprint===p.fingerprint)?'Connected · mutual consent':'Discovered · awaiting handshake')+' · '+p.shared.join(' · '));
 }
 el('conversations').replaceChildren();
 for(const [,list] of discovery?.conversations||[])for(const m of list)append(el('conversations'),m.sender===latest?.record.fingerprint?'Your Mindling':m.mindlingId,messageText(m.profile));
 if(!el('conversations').childElementCount)append(el('conversations'),'Awaiting conversation','Mindlings initiate their own conversations after a mutual handshake.');
}
const labels={'auto-paused':'Auto-paused','manual-paused':'Manual pause','bootstrap':'Discovering',recovering:'Recovering','mesh-settling':'P2P settling',scanning:'Scanning',active:'Active'};
function drawMesh(connections){
 const m=multi()&&discovery.context?discovery:null,mode=m?.discoveryMode;
 el('network-active').textContent=String(connections.length);el('network-target').textContent=m?.automatic?m.expected+' available peer target · '+m.pending+' pending':'Authenticated P2P';el('network-known').textContent=String(Object.keys(latest?.state.mind.networkRelationships||{}).length);
 el('network-redis-state').textContent=mode?labels[mode]||mode:'Disconnected';
 el('network-redis-state').dataset.paused=String(mode==='auto-paused'||mode==='manual-paused');
 el('network-anchor').textContent=m?.anchor?'Expansion anchor: '+(m.members.get(m.anchor.fingerprint)?.id||m.children.get(m.anchor.fingerprint)?.member.id||'selected peer'):'';
 el('network-next-reserve').textContent=m?.nextWake>Date.now()?(mode==='mesh-settling'?'Fallback check in ':'Next Redis check in ')+Math.ceil((m.nextWake-Date.now())/1000)+' s':'No scheduled Redis check';
 el('network-mesh-state').textContent=m?.automatic&&connections.length?'Active':'Inactive';
 const routes=m?[...m.routes.values()].filter(r=>r.expiresAt>Date.now()&&!connections.some(c=>c.fingerprint===r.member.fingerprint)):[];
 el('network-routes').textContent=routes.length+' available introductions';
 const act=el('discovery-activity'),events=m?.activity||[];renderRows(act,events.map(e=>[new Date(e.at).toLocaleTimeString(),e.text]),'No discovery decisions yet');
 const recover=m?[...m.failures].map(([fp,v])=>[m.children.get(fp)?.member.id||m.members.get(fp)?.id||fp.slice(0,12),v.error+' · attempt '+v.attempt+' · '+(v.retryAt>Date.now()?'cooldown '+Math.ceil((v.retryAt-Date.now())/1000)+' s':'retry eligible')]):[];
 renderRows(el('connection-recovery'),recover,'No unresolved connection failures');
 const svg=el('mesh-map'),signature=JSON.stringify([connections.map(c=>[c.fingerprint,c.id]),routes.map(r=>[r.member.fingerprint,r.member.id])]);
 if(svg.dataset.signature===signature)return;svg.dataset.signature=signature;svg.replaceChildren();
 const node=(name,attrs,text)=>{const x=document.createElementNS('http://www.w3.org/2000/svg',name);for(const [k,v] of Object.entries(attrs))x.setAttribute(k,String(v));if(text)x.textContent=text;svg.append(x);return x;};
 const list=[...connections.map(c=>({id:c.id,route:false})),...routes.slice(0,12).map(r=>({id:r.member.id,route:true}))];
 const positions=list.map((p,i)=>({...p,x:320+Math.cos(i*2*Math.PI/Math.max(1,list.length)-Math.PI/2)*244,y:160+Math.sin(i*2*Math.PI/Math.max(1,list.length)-Math.PI/2)*118}));
 for(const p of positions)node('line',{x1:320,y1:160,x2:p.x,y2:p.y,stroke:p.route?'#cda26a':'#5bbd94','stroke-width':1.4,'stroke-dasharray':p.route?'5 5':'none'});
 for(const p of positions){node('circle',{cx:p.x,cy:p.y,r:17,fill:p.route?'#372d1d':'#17382e',stroke:p.route?'#cda26a':'#78b7a4'});node('text',{x:p.x,y:p.y+29,'text-anchor':'middle',fill:'currentColor','font-size':9},p.id);}
 node('circle',{cx:320,cy:160,r:27,fill:'#17382e',stroke:'#78b7a4'});node('text',{x:320,y:164,'text-anchor':'middle',fill:'#e5f4ed','font-size':11},'You');
}
function renderRows(host,rows,empty){
 const signature=JSON.stringify(rows);if(host.dataset.signature===signature)return;
 const selection=document.getSelection();if(selection&&!selection.isCollapsed&&selection.containsNode(host,true))return;
 host.dataset.signature=signature;host.replaceChildren();for(const [title,body] of rows)append(host,title,body);if(!rows.length&&empty)append(host,empty,'');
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
 el('dna-id').textContent=mind.id;el('dna-state').textContent=cert.valid?'Both hybrid certificate signatures verified':'Identity verification failed';el('identity-verification').textContent=cert.valid?'Hybrid verified · ECDSA + ML-DSA':'Identity verification failed';
 el('memories').replaceChildren();
 for(const [i,m] of mind.memories.entries()){
  const row=append(el('memories'),m.concept,m.content),detail=document.createElement('small');
  detail.textContent=m.exchangeOrigin?'Received from '+m.exchangeOrigin.mindlingId+' · '+(origins[i]?.valid&&origins[i]?.contentMatches?'Origin verified':'Origin check failed')+(m.exchangePropagation?' · '+m.exchangePropagation.hops.length+' verified forwarding hops':m.exchangeRelay?' · Forwarded with original proof':'')+' · Unverified claim':'Original synthetic fixture';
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
 renderRows(el('relationships'),relationships.sort((a,b)=>b.lastSeen-a.lastSeen).map(r=>[r.id,(active.has(r.fingerprint)?'Connected':'Offline / remembered')+' · '+r.sessions+' sessions · '+Object.keys(r.questions||{}).length+' legacy pairs · '+Object.values(r.deepThreads||{}).filter(t=>t.complete).length+' reviewed investigations']),'No relationships yet');
 const events=relationships.flatMap(r=>(r.events||[]).map(e=>({...e,peer:r.id}))).sort((a,b)=>b.at-a.at).slice(0,40);
 renderRows(el('collab-dialogue'),events.map(e=>[e.peer+' · '+e.direction+' · '+e.kind,e.text]),'Awaiting shared evidence');
 const investigations=relationships.flatMap(r=>Object.values(r.deepThreads||{}).map(t=>({...t,peer:r.id}))).sort((a,b)=>b.at-a.at).slice(0,30);
 renderRows(el('collab-investigations'),investigations.map(t=>[t.peer+' · '+(t.complete?'Reviewed':t.archived?'Archived':'In progress · '+t.last.kind),(t.last.parent?'Follow-up · ':'')+t.last.evidence.map(e=>e.concept).join(' / ')]),'No investigations yet');
 renderRows(el('collab-review-evidence'),(mind.networkReviewEvidence||[]).slice(-20).reverse().map(e=>[(relationships.find(r=>r.fingerprint===e.sender)?.id||'Peer')+' · '+e.concept+' · Review only',e.content]),'No deferred review claims');
 renderRows(el('collab-hypotheses'),relationships.flatMap(r=>(r.hypotheses||[]).slice(-20).map(h=>[r.id+' · '+(h.assessment==='possible-conflict'?'Unresolved potential conflict':'Unverified hypothesis')+(h.parent?' · Follow-up':''),h.text])),'No hypotheses yet');
}
let adding=false;
async function introduce(contrast=false){if(adding||busy||!db)return;adding=true;el('add-evidence').disabled=true;el('add-contrast').disabled=true;
 try{const fact=await db.addFixture({contrast});el('evidence-status').textContent=fact?(contrast?'New unverified synthetic contrast: ':'New sealed test fact: ')+fact:contrast?'No unused contrast with a known base claim.':'All curated test facts already known.';render();}
 catch(e){el('evidence-status').textContent=e.message;}finally{adding=false;el('add-evidence').disabled=false;el('add-contrast').disabled=false;}
}
el('add-evidence').addEventListener('click',()=>void introduce());
el('add-contrast').addEventListener('click',()=>void introduce(true));
setInterval(()=>{if(el('auto-evidence').checked&&multi()&&discovery.context)void introduce();},60000);
el('seal-select').addEventListener('change',()=>renderSealDetail(el('seal-detail'),findings.find(f=>f.memoryId===el('seal-select').value)));
function openSeal(id){showPage('settings');el('dna-details').open=true;el('seal-select').value=id;renderSealDetail(el('seal-detail'),findings.find(f=>f.memoryId===id));}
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
  discovery=['multi','multi-legacy'].includes(el('transport').value)?new AgentMultiPeer(db,render,{fetcher,room:el('p2p-room').value.trim(),automatic:el('transport').value==='multi',capacity:el('peer-budget').value==='auto'?automaticBudget():Number(el('peer-budget').value),onKnowledge:render}):el('transport').value==='p2p'?new AgentP2P(db,render,{fetcher,role:el('p2p-role').value,room:el('p2p-room').value.trim(),onKnowledge:render}):new AgentDiscovery(db,render,{scope:'sandbox',fetcher,onKnowledge:render});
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
window.addEventListener('online',()=>{if(token)void sync().then(render);});
window.addEventListener('offline',()=>{discovery?.stop();render();});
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
  el('seed').value=String(s.seed);el('instance-label').textContent=(instance?'Independent sandbox instance: '+instance:'Default sandbox instance')+' · Stored scenario '+s.seed;
  memoryView=new NeuralMemoryView(el('memory-view'),{onOpenMemorySeal:openSeal});memoryView.showSidebarTab(true);
  await draw();
  el('start').disabled=false;el('reset').disabled=false;el('add-evidence').disabled=false;el('add-contrast').disabled=false;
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
 el('performance-wake').textContent=multi()&&discovery.discoveryMode==='auto-paused'?'Redis auto-paused · reserve check in '+Math.max(0,Math.ceil((wake-Date.now())/1000))+' s':mode==='p2p'?'Direct connection · '+Math.floor((Date.now()-discovery.establishedAt)/1000)+' s established':mode==='failed'?(discovery.error||'Direct connection failed'):wake> Date.now()?'Next network cycle in '+Math.ceil((wake-Date.now())/1000)+' s':'No pending scheduled cycle';
 const set=(id,value)=>{el(id).textContent=value;};
 for(const [id,key] of [['redis','redisRequests'],['lua','luaCalls'],['api','apiCalls']]){
  set('perf-'+id,n(t[key]));set('perf-'+id+'-recent',n(r[key])+' / last 5 min');
 }
 set('perf-redis-bytes',fmt(t.redisSent+t.redisReceived));set('perf-redis-bytes-recent',fmt(r.redisSent+r.redisReceived)+' / last 5 min');
 set('perf-api-bytes',fmt(t.apiSent+t.apiReceived));set('perf-api-bytes-recent',fmt(r.apiSent+r.apiReceived)+' / last 5 min');
 set('perf-cache',n(t.scriptHits)+' / '+n(t.scriptMisses));
 set('perf-skips',n((discovery?.reusedHandshakes||0)+(discovery?.skippedConversations||0)+(discovery?.skippedOffers||0))+' avoided operations');
 set('perf-elapsed','Session: '+Math.floor(elapsedMs/1000)+' s · '+n(t.errors)+' failed API requests'+(multi()?' · '+discovery.failures.size+' unresolved connection failures':''));
 set('perf-incomplete',t.unknown?n(t.unknown)+' incomplete measurements':'All returned measurements accounted for');
 const p=direct()?discovery.stats:null;
 el('multi-performance').hidden=!multi();el('manual-discovery-controls').hidden=!multi();
 if(multi()){
  const d=endpoints.find(([key])=>key==='p2p-discovery')?.[1];
  set('perf-links',String(discovery.connections.length));set('perf-budget',discovery.capacity+' simultaneous connection budget · '+discovery.expected+' available target · '+discovery.pending+' pending');
  set('perf-dialogue',n(p.dialogue)+' / '+n(p.reflections));set('perf-relays',n(p.relays)+' relay frames');
  set('perf-avoided',n(p.avoided||0));set('perf-inventory',n(p.inventories||0));set('perf-introductions',n(p.introductions||0)+' / '+n(p.meshSignals||0));set('perf-accepted-relays',n(p.relayAccepted||0)+' accepted propagation receipts');set('perf-expansion',discovery.mailboxLinks+' / '+discovery.meshLinks);set('perf-deep',n(p.deepTurns||0)+' / '+n(p.deepReviews||0));set('perf-deep-detail','Turns / reviews · '+n(p.deepFollowups||0)+' follow-ups · '+n(p.deepConflicts||0)+' conflict reviews');
  set('perf-directory',n(d?.redisRequests||0));set('perf-directory-bytes',fmt((d?.redisSent||0)+(d?.redisReceived||0)));
  el('toggle-discovery').textContent=discovery.discoveryEnabled?'Pause discovery for benchmark':'Resume discovery';
  el('toggle-discovery').disabled=!discovery.context;
  set('discovery-note',discovery.scanning?'Discovery request in progress':discovery.discoveryMode==='auto-paused'?'Redis Discovery auto-paused · P2P active':discovery.discoveryEnabled?(discovery.discoveryMode==='recovering'?'Recovering unresolved peer links · batched mailbox polling':discovery.discoveryMode==='mesh-settling'?'P2P expansion settling · Redis polling deferred':'Discovery active · batched mailbox polling'):'Discovery manually paused · existing channels remain active');set('manual-discovery-state',el('discovery-note').textContent);
  const host=el('perf-peer-links');host.replaceChildren();for(const link of discovery.links){const row=document.createElement('tr');for(const value of [link.id,link.mode+(link.error?' · '+link.error:''),link.path+' · '+link.via,n(link.stats.sent)+' / '+n(link.stats.received),fmt(link.stats.sentBytes+link.stats.receivedBytes)]){const c=document.createElement('td');c.textContent=value;row.append(c);}host.append(row);}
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
el('performance-reset').addEventListener('click',()=>{el('copy-performance').textContent='Copy report';meter.reset();discovery?.resetCounters?.();if(discovery){discovery.reusedHandshakes=0;discovery.skippedConversations=0;discovery.skippedOffers=0;}renderPerformance();});
el('copy-performance').addEventListener('click',async()=>{try{await navigator.clipboard.writeText(document.querySelector('.performance-monitor').innerText);el('copy-performance').textContent='Copied';}catch{el('copy-performance').textContent='Copy unavailable';}});
setInterval(()=>{if(!document.hidden){if(activePage==='performance'&&document.getSelection()?.isCollapsed===false)return;renderPerformance();if(activePage==='network')drawMesh(discovery?.connections||[]);}},1000);
setInterval(()=>{if(direct())void discovery.inspectPath();},5000);
renderPerformance();
void init();
