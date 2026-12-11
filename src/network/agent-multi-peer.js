// Sandbox community discovery + one authenticated AgentP2P per fingerprint.
// Discovery is separate from application traffic and can be paused for a
// clean established-channel benchmark. The live directory is bounded, not
// the number of lifetime relationships stored locally.
import {AgentP2P} from './agent-p2p.js';
import {signP2P,verifyP2P,ROOM,sessionNonce} from './agent-p2p-proof.js';
import {sha384} from '../identity/qdna-crypto.js';
import {assertNetworkContext} from './agent-network-runtime.js';
import {EXPANSION_GRACE,validExpansion,chooseAnchor,membership,sameAnchor,expansionDecision} from './agent-expansion-policy.js';
const HEX96=/^[a-f0-9]{96}$/,HEX32=/^[a-f0-9]{32}$/,ID=/^ML-(?:[A-F0-9]{4}-){2}[A-F0-9]{4}$/;
const RETRY_MS=130000,SCAN_MS=60000,INITIAL_SCAN_MS=8000;
const MIN_BOOTSTRAP_MS=45000,MAIL_SCAN_MS=10000,MAX_MAIL_RESPONSE=2400000;
export const retryDelay=attempt=>Math.min(300000,30000*2**Math.min(4,Math.max(0,attempt-1)));
export const RESERVE_SCAN_MS=600000,INITIAL_WINDOW_MS=90000;
const INTRO_INTERVAL=10000,INTRO_REFRESH_MS=240000;
export function discoveryPlan({automatic=true,manual=false,connected=0,expected=connected,pending=0,elapsed=0,scans=0,quiet=0,failed=0,retryIn=0,pilot=false,meshPending=0}={}){
 if(manual)return {mode:'manual-paused',delay:Infinity};
 if(!automatic)return {mode:'active',delay:elapsed<INITIAL_WINDOW_MS?INITIAL_SCAN_MS:SCAN_MS};
 // A live pending negotiation must receive its mailbox even if isolated.
 if(pending)return {mode:'bootstrap',delay:MAIL_SCAN_MS};
 if(pilot&&connected&&meshPending)return {mode:'mesh-settling',delay:45000};
 if(!connected&&expected===0)return {mode:'bootstrap',delay:Math.min(120000,INITIAL_SCAN_MS*2**Math.min(4,Math.max(0,failed)))};
 if(connected<expected||!connected)return {mode:'recovering',delay:retryIn>0?Math.max(MAIL_SCAN_MS,Math.min(pilot&&connected?300000:30000,retryIn)):pilot&&connected?30000:MAIL_SCAN_MS};
 if(scans<2||elapsed<MIN_BOOTSTRAP_MS||quiet<2&&elapsed<INITIAL_WINDOW_MS)return {mode:'bootstrap',delay:MAIL_SCAN_MS};
 return {mode:'auto-paused',delay:RESERVE_SCAN_MS};
}
const memberShape=m=>({fingerprint:m.fingerprint,id:m.id,session:m.session});
const validDescriptor=m=>m&&Object.keys(m).sort().join(',')==='fingerprint,id,session'&&typeof m.fingerprint==='string'&&HEX96.test(m.fingerprint)&&typeof m.id==='string'&&ID.test(m.id)&&typeof m.session==='string'&&HEX32.test(m.session);
const sameMember=(a,b)=>a&&b&&a.fingerprint===b.fingerprint&&a.id===b.id&&a.session===b.session;
const directMember=(m,now=Date.now())=>({...memberShape(m),createdAt:now,expiresAt:now+300000});
const empty=()=>({sent:0,received:0,sentBytes:0,receivedBytes:0,verified:0,offers:0,receipts:0,conversations:0,auth:0,dialogue:0,reflections:0,relays:0,inventories:0,avoided:0,introductions:0,meshSignals:0,relayAccepted:0,deepTurns:0,deepReviews:0,deepFollowups:0,deepConflicts:0,errors:0});
function add(a,b){for(const k of Object.keys(a))a[k]+=b[k]||0;return a;}
export function validMember(m,now=Date.now()){
 return m&&typeof m.fingerprint==='string'&&HEX96.test(m.fingerprint)&&typeof m.id==='string'&&ID.test(m.id)&&typeof m.session==='string'&&HEX32.test(m.session)&&Number.isSafeInteger(m.createdAt)&&Number.isSafeInteger(m.expiresAt)&&m.createdAt<=now+30000&&m.expiresAt>now&&m.expiresAt-m.createdAt===300000&&(m.expansion===undefined||validExpansion(m.expansion));
}
// Directory entries are discovery hints, not authenticated channels. An
// invalid optional hint must not poison the directory or bypass the core
// member checks. Expired/invalid remote rows can be dropped independently.
export function readDirectory(data,own,now=Date.now()){
 if(!data||!Array.isArray(data.members)||data.members.length>64)throw Error('Invalid community directory shape');
 const members=new Map();let rejected=0,ignoredHints=0;
 for(const raw of data.members){
  if(!raw||typeof raw!=='object'||Array.isArray(raw)){rejected++;continue;}
  const {expansion,...core}=raw;
  const m=expansion===undefined?core:validExpansion(expansion)?raw:core;
  if(expansion!==undefined&&!validExpansion(expansion))ignoredHints++;
  if(!validMember(m,now)){rejected++;continue;}
  if(m.fingerprint===own.fingerprint&&(m.session!==own.session||m.id!==own.id)){rejected++;continue;}
  const previous=members.get(m.fingerprint);
  if(!previous||m.createdAt>previous.createdAt)members.set(m.fingerprint,m);
 }
 const self=members.get(own.fingerprint);
 if(!self)throw Error('Community membership missing or invalid (check browser clock and refresh)');
 members.delete(own.fingerprint);
 return {self,members,rejected,ignoredHints};
}
export async function pairDescriptor(room,own,other){
 if(own.fingerprint===other.fingerprint)throw Error('Self connection');
 const sorted=[own,other].sort((a,b)=>a.fingerprint.localeCompare(b.fingerprint));
 const digest=await sha384(JSON.stringify([room,...sorted.map(m=>[m.fingerprint,m.session])]));
 return {room:'mp-'+digest.slice(0,44),role:own.fingerprint===sorted[0].fingerprint?'offer':'answer',expectedPeer:other.fingerprint};
}
export function selectPeers(members,own,existing,capacity,now=Date.now()){
 const candidates=members.filter(m=>validMember(m,now)&&m.fingerprint!==own&&!existing.has(m.fingerprint));
 return candidates.sort((a,b)=>a.fingerprint.localeCompare(b.fingerprint)).slice(0,Math.max(0,capacity-existing.size));
}
export class AgentMultiPeer{
 constructor(db,onChange,{room,fetcher,scope='sandbox',capacity=9,automatic=true,expansion=automatic,peerFactory=(...args)=>new AgentP2P(...args),onKnowledge=()=>{}}={}){
  if(typeof room!=='string'||!ROOM.test(room)||room.startsWith('mp-')||!Number.isInteger(capacity)||capacity<1||capacity>16)throw Error('Invalid community or connection budget');
  this.db=db;this.onChange=onChange;this.room=room;this.scope=scope;this.fetcher=fetcher;this.capacity=capacity;this.automatic=automatic;this.expansion=automatic&&expansion;this.peerFactory=peerFactory;this.onKnowledge=onKnowledge;
  this.children=new Map();this.members=new Map();this.archive=empty();this.generation=0;this.context=null;this.mode='disconnected';this.state='idle';this.error='';this.discoveryEnabled=true;this.nextWake=0;this.scanning=false;this.discoveryMode='bootstrap';this.manualPause=false;this.routes=new Map();this.meshSeen=new Map();this.activity=[];this.scans=0;this.quiet=0;this.failedScans=0;this.meshBusy=false;this.failures=new Map();this.anchor=null;this.anchorAt=0;this.observedMembers=new Map();
 }
 get connections(){return [...this.children.values()].flatMap(x=>x.agent.active()?x.agent.connections:[]);}
 get peers(){const now=Date.now(),out=new Map([...this.members].filter(([,m])=>m.expiresAt>now).map(([fp,m])=>[fp,{...m,shared:['Gaming'],pathways:['Gaming']}]));
  for(const x of this.children.values())if(x.agent.active())for(const p of x.agent.peers)out.set(p.fingerprint,p);return [...out.values()];}
 get willing(){return [...new Set([...this.children.keys(),...this.members.keys()])];}
 get knowledgeStatus(){return this.connections.length?'ready':'idle';}
 get conversations(){return new Map([...this.children.values()].flatMap(x=>[...x.agent.conversations]));}
 get traffic(){return [...this.children.values()].flatMap(x=>x.agent.traffic).filter(x=>x.until+350>Date.now()).slice(-96);}
 get topologyReports(){const now=Date.now();return [...this.children].flatMap(([sender,x])=>x.agent.active()&&x.topology?.expiresAt>now?[{sender,...x.topology}]:[]);}
 get bubbleTraffic(){return [...this.children.values()].filter(x=>x.agent.active()).flatMap(x=>x.agent.bubbleTraffic||[]).filter(e=>e.until>Date.now()).sort((a,b)=>a.at-b.at).slice(-96);}
 get stats(){return [...this.children.values()].reduce((s,x)=>add(s,x.agent.stats),{...this.archive});}
 get candidateType(){return [...new Set([...this.children.values()].filter(x=>x.agent.active()).map(x=>x.agent.candidateType))].join(' · ')||'Unknown';}
 get establishedAt(){const times=[...this.children.values()].filter(x=>x.agent.active()).map(x=>x.agent.establishedAt);return times.length?Math.min(...times):0;}
 get links(){return [...this.children].map(([fingerprint,x])=>({fingerprint,id:x.member.id,mode:x.agent.mode,error:x.agent.error,stats:{...x.agent.stats},path:x.agent.candidateType,establishedAt:x.agent.establishedAt,via:x.via?'P2P introduction':this.automatic?'Redis mailbox':'Redis signaling'}));}
 get pending(){return [...this.children.values()].filter(x=>['signaling','authenticating'].includes(x.agent.mode)).length;}
 get expected(){const known=new Set(this.connections.map(c=>c.fingerprint));for(const m of this.members.values())if(validMember(m)&&m.fingerprint!==this.context?.fingerprint)known.add(m.fingerprint);for(const r of this.routes.values())if(r.expiresAt>Date.now()&&(this.scope!=='pilot'||this.children.get(r.via)?.agent.active()))known.add(r.member.fingerprint);return Math.min(this.capacity,known.size);}
 get discoveryDiagnostics(){return {mode:this.discoveryMode,connected:this.connections.length,expected:this.expected,pending:this.pending,pendingMailbox:this.pendingMailbox,nextWake:this.nextWake,scans:this.scans,quiet:this.quiet,failedScans:this.failedScans,retryIn:this.retryIn,lastScanAt:this.lastScanAt||0,scanReasons:{...this.scanReasons},failures:[...this.failures.values()].map(({error,attempt,retryAt})=>({error,attempt,retryAt})),activity:this.activity.slice(0,12)};}
 get retryIn(){const now=Date.now(),times=[...this.children.values()].filter(x=>x.retryAt>now).map(x=>x.retryAt-now);return times.length?Math.min(...times):0;}
 get pendingMailbox(){return [...this.children.values()].filter(x=>!x.via&&['signaling','authenticating'].includes(x.agent.mode)).length;}
 get meshLinks(){return [...this.children.values()].filter(x=>x.via&&x.agent.active()).length;}
 get mailboxLinks(){return this.connections.length-this.meshLinks;}
 get own(){return {fingerprint:this.context.fingerprint,id:this.context.id,session:this.nonce};}
 observeExpansion(now=Date.now()){
  if(!this.expansion)return;
  for(const [fp,m] of this.members){const hint=JSON.stringify([m.session,m.expansion?.anchor||null]),previous=this.observedMembers.get(fp);if(!previous||previous.hint!==hint)this.observedMembers.set(fp,{hint,at:now});}
  for(const fp of this.observedMembers.keys())if(!this.members.has(fp)&&!this.children.has(fp))this.observedMembers.delete(fp);
  if(this.connections.length||this.pending)return;
  const existing=this.anchor&&this.members.get(this.anchor.fingerprint);
  if(this.anchor&&sameAnchor(this.anchor,existing)&&now-this.anchorAt<EXPANSION_GRACE)return;
  const candidate=chooseAnchor([...this.members.values()].filter(x=>!sameAnchor(this.anchor,x)&&!(this.failures.get(x.fingerprint)?.session===x.session&&now-this.failures.get(x.fingerprint).at<EXPANSION_GRACE)),this.context.fingerprint);
  if(candidate){this.anchor=membership(candidate);this.anchorAt=now;this.note('Expansion anchor selected: '+candidate.id+' · prefer one Redis bridge');}
  else if(this.anchor&&now-this.anchorAt>=EXPANSION_GRACE){this.anchor=null;this.anchorAt=0;}
 }
 decision(member,now=Date.now()){
  if(!this.expansion)return 'mail';
  const route=this.routes.get(member.fingerprint),failure=this.failures.get(member.fingerprint);
  const usable=route&&sameMember(route.member,member)&&route.expiresAt>now&&this.children.get(route.via)?.agent.active()&&!(failure?.session===member.session&&failure.error&&now-failure.at<EXPANSION_GRACE);
  return expansionDecision({own:this.own,connected:this.connections.length,anchor:this.anchor,anchorAt:this.anchorAt,member,seenAt:this.observedMembers.get(member.fingerprint)?.at||0,now,route:Boolean(usable)});
 }
 get meshSettling(){
  if(!this.expansion||!this.context||!this.connections.length||this.pendingMailbox||this.connections.length>=this.expected)return false;
  const now=Date.now(),missing=[...this.members.values()].filter(m=>validMember(m,now)&&!this.children.get(m.fingerprint)?.agent.active());
  if(missing.some(m=>['mail','await-anchor'].includes(this.decision(m,now))))return false;
  if([...this.routes.values()].some(r=>{const f=this.failures.get(r.member.fingerprint);return f?.session===r.member.session&&f.retryAt<=now&&!this.children.get(r.member.fingerprint)?.agent.active()&&!this.pending;}))return false;
  // Pure introductions use the live direct channels; no Redis poll while
  // the mesh is settling. A bounded timer restores the normal fallback.
  return this.pending>0||missing.length>0||[...this.routes.values()].some(r=>r.expiresAt>now&&!this.children.get(r.member.fingerprint)?.agent.active());
 }
 note(text){this.activity=[{at:Date.now(),text},...this.activity].slice(0,30);this.onChange();}
 resetCounters(){this.archive=empty();for(const x of this.children.values())x.agent.resetCounters();}
 current(g=this.generation){return this.context!==null&&g===this.generation&&!this.controller?.signal.aborted;}
 sync(context){
  if(!context){if(this.context||this.children.size)this.stop();return;}
  if(this.context?.id===context.id&&this.context?.fingerprint===context.fingerprint)return;
  this.stop();this.context=context;this.controller=new AbortController();this.nonce=sessionNonce();this.startedAt=Date.now();this.lastScanAt=0;this.scanReasons={};this.error='';this.discoveryEnabled=true;this.manualPause=false;this.discoveryMode='bootstrap';this.scanning=false;this.scans=0;this.quiet=0;this.failedScans=0;this.meshBusy=false;this.activity=[];this.failures.clear();this.anchor=null;this.anchorAt=0;this.observedMembers.clear();
  this.update();void this.scan(this.generation);if(this.automatic)this.scheduleMesh(this.generation);
 }
 stop(){
  this.generation++;this.controller?.abort();clearTimeout(this.timer);clearTimeout(this.meshTimer);this.nextWake=0;this.context=null;this.scanning=false;
  const children=[...this.children.values()];this.children.clear();this.members.clear();this.routes.clear();this.meshSeen.clear();this.failures.clear();this.anchor=null;this.anchorAt=0;this.observedMembers.clear();
  for(const x of children){add(this.archive,x.agent.stats);x.agent.stop();}
  this.mode='disconnected';this.state='idle';this.onChange();
 }
 update(){
  if(!this.current())return;
  const n=this.connections.length;
  for(const [fp,x] of this.children){if(x.agent.active()){this.failures.delete(fp);x.retryAt=0;}else if(x.agent.mode==='failed')this.markFailure(fp,x);}
  if(this.automatic&&this.discoveryEnabled&&!this.scanning){
   if(this.scope==='pilot'&&this.pendingMailbox&&this.nextWake>Date.now()+MAIL_SCAN_MS)this.schedule(this.generation);
   else if(this.scope==='pilot'&&n>0&&n>=this.expected&&!this.pending&&this.discoveryMode!=='auto-paused'&&this.scans>=2&&Date.now()-this.startedAt>=MIN_BOOTSTRAP_MS&&(this.quiet>=2||Date.now()-this.startedAt>=INITIAL_WINDOW_MS))this.schedule(this.generation);
   else if(this.meshSettling&&(this.discoveryMode==='auto-paused'||this.discoveryMode==='recovering'||this.discoveryMode==='bootstrap'))this.schedule(this.generation);
   else if(this.discoveryMode==='mesh-settling'&&!this.meshSettling&&!(this.scope==='pilot'&&this.pending&&!this.pendingMailbox)){if(n>=this.expected&&!this.pending)this.schedule(this.generation);else this.wakeRecovery();}
   else if(this.discoveryMode==='auto-paused'&&(n<this.expected||!n||this.pending))this.wakeRecovery();
  }
  this.mode=n?'multi':this.error?'failed':'signaling';this.state=n?'ready':this.error?'unavailable':'discovering';this.onChange();
 }
 wakeRecovery(){if(this.scope==='pilot'&&this.connections.length&&!this.pendingMailbox){this.schedule(this.generation);return;}clearTimeout(this.timer);this.discoveryMode='recovering';this.nextWake=Date.now()+1000;const g=this.generation;this.timer=setTimeout(()=>void this.scan(g),1000);}
 schedule(g=this.generation){
  clearTimeout(this.timer);this.nextWake=0;
  if(!this.current(g)||!this.discoveryEnabled)return;
  const plan=this.meshSettling?{mode:'mesh-settling',delay:45000}:discoveryPlan({automatic:this.automatic,manual:this.manualPause,connected:this.connections.length,expected:this.expected,pending:this.scope==='pilot'?this.pendingMailbox:this.pending,meshPending:this.scope==='pilot'?this.pending-this.pendingMailbox:0,retryIn:this.retryIn,elapsed:Date.now()-this.startedAt,scans:this.scans,quiet:this.quiet,failed:this.failedScans,pilot:this.scope==='pilot'});
  if(this.discoveryMode!==plan.mode){this.discoveryMode=plan.mode;if(plan.mode==='auto-paused')this.note('Redis discovery automatically paused · all available peer links established');else if(plan.mode==='mesh-settling')this.note('P2P expansion settling · Redis polling deferred');}
  if(!Number.isFinite(plan.delay))return;
  // Reserve rendezvous slots overlap across independent groups. Preserve at
  // least five minutes of quiet time; jitter avoids synchronized requests.
  const now=Date.now(),delay=plan.mode==='auto-paused'?Math.ceil((now+300000)/RESERVE_SCAN_MS)*RESERVE_SCAN_MS-now+(parseInt(this.context.fingerprint.slice(0,6),16)%30000):plan.delay;
  this.nextWake=now+delay;this.timer=setTimeout(()=>{if(this.scope==='pilot'&&this.discoveryMode==='mesh-settling'&&this.pending&&!this.pendingMailbox){this.schedule(g);return;}void this.scan(g);},delay);
 }
 setDiscovery(enabled){
  this.discoveryEnabled=Boolean(enabled);this.manualPause=!enabled;this.discoveryMode=enabled?'bootstrap':'manual-paused';clearTimeout(this.timer);this.nextWake=0;
  if(this.discoveryEnabled&&this.current()&&!this.scanning)void this.scan(this.generation);
  this.update();
 }
 async scan(g=this.generation){
  if(!this.current(g)||!this.discoveryEnabled||this.scanning)return;
  const reason=this.discoveryMode;this.lastScanAt=Date.now();this.scanReasons||={};this.scanReasons[reason]=(this.scanReasons[reason]||0)+1;
  this.scanning=true;this.nextWake=0;if(this.discoveryMode==='auto-paused')this.note('Reserve Redis discovery · checking for new network groups');this.discoveryMode='scanning';
  try{
   await assertNetworkContext(this.db,this.context);
   const sdp=this.expansion?JSON.stringify({degree:this.connections.length,slots:Math.max(0,this.capacity-this.children.size),anchor:this.anchor}):'';
   const wire=await signP2P(this.db,this.context,{room:this.room,session:this.nonce,kind:'presence',sdp,scope:this.scope},()=>this.current(g));
   if(!this.current(g))return;
   const response=await this.fetcher('/api/mindling/p2p-signal',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',credentials:'same-origin',signal:this.controller.signal,body:JSON.stringify({room:this.room,op:'join',session:this.nonce,wire,...(this.automatic?{mailbox:true}:{})})});
   if(!response.ok){let code='';try{const body=await response.json();if(typeof body.error==='string'&&/^[A-Z_]{1,60}$/.test(body.error))code=body.error;if(typeof body.reason==='string'&&/^[A-Z_]{1,60}$/.test(body.reason))code+=(code?' / ':'')+body.reason;}catch{}throw Error('Community discovery failed ('+response.status+(code?' · '+code:'')+')');}
   const raw=await response.text();if(raw.length>(this.automatic?MAX_MAIL_RESPONSE:65536))throw Error('Oversized community directory');
   const data=JSON.parse(raw);
   if(!this.current(g))return;
   const {self,members,rejected,ignoredHints}=readDirectory(data,this.own);
   this.error='';this.scans++;const old=this.members;this.members=members;
   if(rejected||ignoredHints)this.note('Directory: ignored '+rejected+' invalid or expired member(s), '+ignoredHints+' invalid expansion hint(s)');
   const fresh=[...this.members].some(([fp,m])=>!sameMember(old.get(fp),m));this.quiet=fresh?0:this.quiet+1;this.observeExpansion();
   if(this.automatic){if(!Array.isArray(data.packets)||data.packets.length>32)throw Error('Invalid signaling mailbox');for(const packet of data.packets){if(!this.current(g))return;try{await this.receiveMail(packet,g);}catch(e){this.note('Rejected signaling packet: '+String(e.message).slice(0,100));}}}
   if(this.discoveryEnabled)await this.reconcile(self,g);
   this.failedScans=this.connections.length||this.pending?0:this.failedScans+1;
  }catch(e){if(this.current(g)){this.error=e.message||'Community discovery unavailable';this.failedScans++;}}
  finally{if(this.current(g)){this.scanning=false;this.schedule(g);this.update();}}
 }
 async reconcile(self,g){
  const now=Date.now();
  for(const [fp,x] of this.children){
   const current=this.members.get(fp);
   // Directory expiry is not a reason to close an authenticated P2P link.
   // A restarted membership may be retried after the old channel closes.
   if(x.agent.mode==='failed'||x.agent.mode==='disconnected'){
    this.markFailure(fp,x);
    if(current&&current.session!==x.member.session||x.retryAt<=now){this.children.delete(fp);add(this.archive,x.agent.stats);x.agent.stop();}
   }
  }
  const candidates=this.expansion?selectPeers([...this.members.values()],self.fingerprint,this.children,64+this.children.size).sort((a,b)=>Number(sameAnchor(this.anchor,b)||false)-Number(sameAnchor(this.anchor,a)||false)||Number(this.decision(b)==='mesh')-Number(this.decision(a)==='mesh')||a.fingerprint.localeCompare(b.fingerprint)):selectPeers([...this.members.values()],self.fingerprint,this.children,this.capacity);
  for(const m of candidates){
   if(this.children.size>=this.capacity)break;
   if(!this.current(g)||!this.discoveryEnabled)return;
   const failure=this.failures.get(m.fingerprint);if(this.scope==='pilot'&&failure?.session===m.session&&failure.retryAt>now)continue;
   const descriptor=await pairDescriptor(this.room,self,m);
   if(!this.current(g)||!this.discoveryEnabled)return;
   // Only the deterministic offerer starts a new smart negotiation. The
   // answerer is started by the incoming signed offer, not blind polling.
   if(this.automatic&&descriptor.role!=='offer')continue;
   if(this.expansion){const action=this.decision(m);if(action==='mesh'){await this.tryRoute(this.routes.get(m.fingerprint),g);continue;}if(action!=='mail')continue;}
   else if(this.automatic&&this.routes.get(m.fingerprint)?.expiresAt>Date.now()){await this.tryRoute(this.routes.get(m.fingerprint),g);if(this.children.has(m.fingerprint))continue;}
   this.createChild(m,descriptor);
  }
  this.update();
 }
 markFailure(fp,x){
  if(x.retryAt)return;
  const previous=this.failures.get(fp),attempt=previous?.session===x.member.session?(previous.attempt||0)+1:1;
  x.retryAt=Date.now()+(this.automatic?retryDelay(attempt):RETRY_MS);
  const error=x.agent.error||'Connection closed';this.failures.set(fp,{session:x.member.session,attempt,error,at:Date.now(),retryAt:x.retryAt});
  this.note(x.member.id+' · '+error+' · retry in '+Math.ceil((x.retryAt-Date.now())/1000)+' s');
 }
 createChild(member,descriptor,route=null,offer=null){
  if(this.children.has(member.fingerprint)||this.children.size>=this.capacity)return null;
  const box={member,agent:null,role:descriptor.role,retryAt:0,via:route?.via||null,mailbox:new Map()};if(offer)box.mailbox.set('read-offer',offer);
  const signaler=route?async(op,session,wire,signal)=>{
   if(signal.aborted||!this.current())throw Error('Mesh signaling canceled');
   if(op.startsWith('read-')){const value=box.mailbox.get(op);if(value&&session&&value.payload.session!==session)return null;return value||null;}
   const via=this.children.get(route.via)?.agent;if(!via?.active())throw Error('Introducer unavailable');
   via.send('mesh-signal',{source:memberShape(this.own),target:memberShape(member),proof:wire});via.stats.meshSignals++;return null;
  }:this.automatic?async(op,session,wire,signal)=>{
   if(signal.aborted||!this.current())throw Error('Mailbox signaling canceled');
   if(op.startsWith('read-')){const value=box.mailbox.get(op);return value&&(!session||value.payload.session===session)?value:null;}
   const response=await this.fetcher('/api/mindling/p2p-signal',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',credentials:'same-origin',signal,body:JSON.stringify({room:this.room,op:'mail-send',session:this.nonce,source:memberShape(this.own),target:memberShape(member),wire})});
   if(!response.ok)throw Error('Mailbox signaling unavailable ('+response.status+')');return null;
  }:null;
  const agent=this.peerFactory(this.db,()=>this.update(),{...descriptor,scope:this.scope,fetcher:this.fetcher,collaborative:true,smart:this.automatic,signaler,onMesh:(type,wire,link,g)=>this.receiveMesh(type,wire,link,g),onKnowledge:this.onKnowledge});
  box.agent=agent;this.children.set(member.fingerprint,box);agent.sync(this.context);return box;
 }
 async receiveMail(packet,g){
  if(!this.current(g)||!this.automatic||!packet||Object.keys(packet).sort().join(',')!=='proof,source,target'||!validDescriptor(packet.source)||!validDescriptor(packet.target)||!sameMember(packet.target,this.own))return;
  const {source,target,proof}=packet,kind=proof?.payload?.kind;
  if(source.fingerprint===target.fingerprint||!['offer','answer'].includes(kind))return;
  const desc=await pairDescriptor(this.room,source,target);if(desc.role!==(kind==='offer'?'offer':'answer'))return;
  const p=await verifyP2P(proof,{scope:this.scope,room:desc.room,kind,sender:source.fingerprint,recipient:target.fingerprint});
  if(!this.current(g)||p.mindlingId!==source.id)return;
  const known=this.members.get(source.fingerprint);if(known&&!sameMember(known,source))return;
  const replay='mail:'+kind+':'+p.room+':'+p.session+':'+p.sender;if(this.meshSeen.has(replay)||this.meshSeen.size>=512)return;
  let child=this.children.get(source.fingerprint);
  if(kind==='offer'){
   if(child?.agent.active())return;
   if(child?.via&&['signaling','authenticating'].includes(child.agent.mode))return;
   if(child&&sameMember(child.member,source)&&child.role==='answer'&&!child.via&&['signaling','authenticating'].includes(child.agent.mode)){
    // Replayed or conflicting offer cannot replace an ongoing answer.
    if(child.mailbox.get('read-offer')?.payload?.session!==p.session)return;
    return;
   }
   if(child){if(child.role!=='answer')return;this.children.delete(source.fingerprint);add(this.archive,child.agent.stats);child.agent.stop();}
   if(this.children.size>=this.capacity)return;
   const member=known||directMember(source),ownDesc=await pairDescriptor(this.room,this.own,source);if(!this.current(g))return;
   if(this.createChild(member,ownDesc,null,proof)){this.meshSeen.set(replay,p.expiresAt);this.note('Accepted mailbox offer from '+source.id);}
  }else if(child?.role==='offer'&&!child.via&&sameMember(child.member,source)&&child.agent.session===p.session){child.mailbox.set('read-answer',proof);this.meshSeen.set(replay,p.expiresAt);}
 }
 scheduleMesh(g){if(!this.current(g)||!this.automatic)return;clearTimeout(this.meshTimer);this.meshTimer=setTimeout(()=>{void this.meshCycle(g).finally(()=>this.scheduleMesh(g));},INTRO_INTERVAL);}
 async meshCycle(g){
  if(!this.current(g)||this.meshBusy)return;this.meshBusy=true;
  try{
   const now=Date.now();for(const [id,expiry] of this.meshSeen)if(expiry<=now)this.meshSeen.delete(id);
   for(const [fp,r] of this.routes)if(r.expiresAt<=now||!this.children.get(r.via)?.agent.active())this.routes.delete(fp);
   // A failed child never displaces a healthy connection. It is reclaimed
   // after the signaling TTL; a new peer session can be attempted sooner.
   for(const [fp,x] of this.children)if(x.agent.mode==='failed'||x.agent.mode==='disconnected'){
    this.markFailure(fp,x);
    if(x.retryAt<=now){this.children.delete(fp);add(this.archive,x.agent.stats);x.agent.stop();}
   }
   if(!this.connections.length&&this.discoveryEnabled&&!this.scanning&&this.discoveryMode==='auto-paused'){clearTimeout(this.timer);void this.scan(g);}
   const active=[...this.children.values()].filter(x=>x.agent.active());
   for(const x of active){
    if(!this.current(g))return;
    const neighbors=active.filter(y=>y!==x).map(y=>memberShape(y.member)).sort((a,b)=>a.fingerprint.localeCompare(b.fingerprint));
    if(!neighbors.length&&this.scope!=='pilot'&&!x.lastIntro)continue;
    const body=JSON.stringify({community:this.room,self:memberShape(this.own),neighbors});
    // Refresh only if the topology changes or the route lease needs renewal.
    if(x.lastIntro===body&&now-(x.lastIntroAt||0)<INTRO_REFRESH_MS)continue;
    try{const wire=await x.agent.proof('mesh-intro',x.member.fingerprint,body,x.agent.generation);
     if(!this.current(g)||!x.agent.active())continue;x.agent.send('mesh-intro',wire);x.agent.stats.introductions++;x.lastIntro=body;x.lastIntroAt=now;
    }catch{ /* independent peer failure; next cycle may retry */ }
   }
   for(const r of this.routes.values())if(this.current(g))await this.tryRoute(r,g);
   if(this.expansion&&this.discoveryEnabled&&!this.scanning&&this.discoveryMode==='mesh-settling'&&!this.meshSettling&&!(this.scope==='pilot'&&this.pending&&!this.pendingMailbox)){if(this.connections.length>=this.expected&&!this.pending)this.schedule(g);else this.wakeRecovery();}
  }catch(e){if(this.current(g))this.note('P2P discovery deferred: '+String(e.message).slice(0,100));}
  finally{if(this.current(g)){this.meshBusy=false;this.update();}}
 }
 async tryRoute(route,g){
  if(!this.current(g)||!this.automatic||route.expiresAt<=Date.now()||this.children.has(route.member.fingerprint)||this.children.size>=this.capacity||!this.children.get(route.via)?.agent.active())return;
  const failure=this.failures.get(route.member.fingerprint);if(this.expansion&&failure?.session===route.member.session&&(Date.now()-failure.at<EXPANSION_GRACE||this.scope==='pilot'&&failure.retryAt>Date.now()))return;
  const descriptor=await pairDescriptor(this.room,this.own,route.member);
  if(!this.current(g)||descriptor.role!=='offer'||this.children.has(route.member.fingerprint))return;
  if(this.createChild(route.member,descriptor,route))this.note('Connecting to '+route.member.id+' through P2P introduction · no Redis');
 }
 async receiveMesh(type,wire,link,generation){
  const g=this.generation;if(!this.current(g)||!this.automatic||!link.current(generation)||!link.active())return;
  const neighbor=this.children.get(link.peer.fingerprint);if(neighbor?.agent!==link)return;
  if(type==='mesh-intro'){
   const p=await verifyP2P(wire,{scope:this.scope,room:link.room,session:link.session,kind:'mesh-intro',sender:link.peer.fingerprint,recipient:this.context.fingerprint});
   const body=JSON.parse(p.sdp);
   if(!body||Object.keys(body).join(',')!=='community,self,neighbors'||body.community!==this.room||!validDescriptor(body.self)||!sameMember(body.self,neighbor.member)||!Array.isArray(body.neighbors)||body.neighbors.length>16||body.neighbors.some(m=>!validDescriptor(m)))throw Error('Invalid P2P introduction');
   if(!this.current(g)||!link.active()||p.createdAt<=(neighbor.introAt||0))return;neighbor.introAt=p.createdAt;neighbor.topology={createdAt:p.createdAt,expiresAt:p.expiresAt,neighbors:body.neighbors.filter(m=>m.fingerprint!==body.self.fingerprint).map(memberShape)};link.stats.verified++;link.stats.introductions++;
   // A fresh signed neighbor list supersedes that introducer's stale routes.
   if(this.scope==='pilot')for(const [fp,route] of this.routes)if(route.via===link.peer.fingerprint&&!body.neighbors.some(m=>sameMember(m,route.member)))this.routes.delete(fp);
   for(const m of body.neighbors){
    if(m.fingerprint===this.context.fingerprint||m.fingerprint===link.peer.fingerprint)continue;
    const child=this.children.get(m.fingerprint);
    if(child){if(['failed','disconnected'].includes(child.agent.mode)&&(!sameMember(child.member,m)||child.retryAt<=Date.now())){this.children.delete(m.fingerprint);add(this.archive,child.agent.stats);child.agent.stop();}else continue;}
    if(this.routes.size>=128&&!this.routes.has(m.fingerprint))continue;
    const existing=this.routes.get(m.fingerprint);const route={member:directMember(m),via:link.peer.fingerprint,expiresAt:p.expiresAt};this.routes.set(m.fingerprint,route);
    // Introductions arriving while a Redis reserve scan is deferred may
    // immediately create the P2P child without an additional server call.
    if(!existing||!sameMember(existing.member,m))this.note(neighbor.member.id+' introduced '+m.id+' via P2P');
    await this.tryRoute(route,g);
   }
   return;
  }
  if(!wire||Object.keys(wire).sort().join(',')!=='proof,source,target'||!validDescriptor(wire.source)||!validDescriptor(wire.target)||wire.source.fingerprint===wire.target.fingerprint)return;
  const {source,target,proof}=wire,descriptor=await pairDescriptor(this.room,source,target),kind=proof?.payload?.kind;
  if(!['offer','answer'].includes(kind)||descriptor.role!==(kind==='offer'?'offer':'answer'))return;
  const p=await verifyP2P(proof,{scope:this.scope,room:descriptor.room,kind,sender:source.fingerprint,recipient:target.fingerprint});
  if(!this.current(g)||!link.active()||p.mindlingId!==source.id)return;
  const replay=kind+':'+p.room+':'+p.session+':'+p.sender;if(this.meshSeen.has(replay)||this.meshSeen.size>=512)return;
  if(target.fingerprint!==this.context.fingerprint){
   // A single introducer can relay only between its own authenticated links.
   if(!sameMember(source,neighbor.member))return;
   const dest=this.children.get(target.fingerprint);if(!dest?.agent.active()||!sameMember(target,dest.member))return;
   this.meshSeen.set(replay,p.expiresAt);try{dest.agent.send('mesh-signal',wire);link.stats.verified++;dest.agent.stats.meshSignals++;}catch{this.note('Introducer could not deliver signaling · retry may use reserve discovery');}return;
  }
  if(!sameMember(target,this.own))return;
  const knownRoute=this.routes.get(source.fingerprint);if(knownRoute&&knownRoute.expiresAt>Date.now()&&!sameMember(source,knownRoute.member))return;
  this.meshSeen.set(replay,p.expiresAt);link.stats.verified++;link.stats.meshSignals++;
  let child=this.children.get(source.fingerprint);
  if(kind==='offer'){
   if(child?.agent.active())return;
   if(child){if(child.role!=='answer'||['signaling','authenticating'].includes(child.agent.mode))return;this.children.delete(source.fingerprint);add(this.archive,child.agent.stats);child.agent.stop();}
   if(this.children.size>=this.capacity)return;
   const route={member:directMember(source),via:link.peer.fingerprint,expiresAt:p.expiresAt};this.routes.set(source.fingerprint,route);
   const desc=await pairDescriptor(this.room,this.own,source);if(!this.current(g)||desc.role!=='answer')return;
   if(this.createChild(route.member,desc,route,proof))this.note('Accepted signed P2P introduction from '+source.id+' · no Redis');
  }else if(child?.via===link.peer.fingerprint&&child.agent.session===p.session&&sameMember(child.member,source))child.mailbox.set('read-answer',proof);
 }
 resume(){for(const x of this.children.values())x.agent.resume();this.update();}
 async inspectPath(){await Promise.all([...this.children.values()].map(x=>x.agent.inspectPath()));}
}
