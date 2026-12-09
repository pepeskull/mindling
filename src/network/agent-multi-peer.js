// Sandbox community discovery + one authenticated AgentP2P per fingerprint.
// Discovery is separate from application traffic and can be paused for a
// clean established-channel benchmark. The live directory is bounded, not
// the number of lifetime relationships stored locally.
import {AgentP2P} from './agent-p2p.js';
import {signP2P,ROOM,sessionNonce} from './agent-p2p-proof.js';
import {sha384} from '../identity/qdna-crypto.js';
import {assertNetworkContext} from './agent-network-runtime.js';
const HEX96=/^[a-f0-9]{96}$/,HEX32=/^[a-f0-9]{32}$/,ID=/^ML-(?:[A-F0-9]{4}-){2}[A-F0-9]{4}$/;
const RETRY_MS=130000,SCAN_MS=60000,INITIAL_SCAN_MS=8000;
const empty=()=>({sent:0,received:0,sentBytes:0,receivedBytes:0,verified:0,offers:0,receipts:0,conversations:0,auth:0,dialogue:0,reflections:0,relays:0,errors:0});
function add(a,b){for(const k of Object.keys(a))a[k]+=b[k]||0;return a;}
export function validMember(m,now=Date.now()){
 return m&&typeof m.fingerprint==='string'&&HEX96.test(m.fingerprint)&&typeof m.id==='string'&&ID.test(m.id)&&typeof m.session==='string'&&HEX32.test(m.session)&&Number.isSafeInteger(m.createdAt)&&Number.isSafeInteger(m.expiresAt)&&m.createdAt<=now+30000&&m.expiresAt>now&&m.expiresAt-m.createdAt===300000;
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
 constructor(db,onChange,{room,fetcher,capacity=9,peerFactory=(...args)=>new AgentP2P(...args),onKnowledge=()=>{}}={}){
  if(typeof room!=='string'||!ROOM.test(room)||room.startsWith('mp-')||!Number.isInteger(capacity)||capacity<1||capacity>16)throw Error('Invalid community or connection budget');
  this.db=db;this.onChange=onChange;this.room=room;this.fetcher=fetcher;this.capacity=capacity;this.peerFactory=peerFactory;this.onKnowledge=onKnowledge;
  this.children=new Map();this.members=new Map();this.archive=empty();this.generation=0;this.context=null;this.mode='disconnected';this.state='idle';this.error='';this.discoveryEnabled=true;this.nextWake=0;this.scanning=false;
 }
 get connections(){return [...this.children.values()].flatMap(x=>x.agent.active()?x.agent.connections:[]);}
 get peers(){const now=Date.now(),out=new Map([...this.members].filter(([,m])=>m.expiresAt>now).map(([fp,m])=>[fp,{...m,shared:['Gaming']}]));
  for(const x of this.children.values())if(x.agent.active())for(const p of x.agent.peers)out.set(p.fingerprint,p);return [...out.values()];}
 get conversations(){return new Map([...this.children.values()].flatMap(x=>[...x.agent.conversations]));}
 get traffic(){return [...this.children.values()].flatMap(x=>x.agent.traffic).filter(x=>x.until>Date.now()).slice(-96);}
 get stats(){return [...this.children.values()].reduce((s,x)=>add(s,x.agent.stats),{...this.archive});}
 get candidateType(){return [...new Set([...this.children.values()].filter(x=>x.agent.active()).map(x=>x.agent.candidateType))].join(' · ')||'Unknown';}
 get establishedAt(){const times=[...this.children.values()].filter(x=>x.agent.active()).map(x=>x.agent.establishedAt);return times.length?Math.min(...times):0;}
 get links(){return [...this.children].map(([fingerprint,x])=>({fingerprint,id:x.member.id,mode:x.agent.mode,error:x.agent.error,stats:{...x.agent.stats},path:x.agent.candidateType,establishedAt:x.agent.establishedAt}));}
 resetCounters(){this.archive=empty();for(const x of this.children.values())x.agent.resetCounters();}
 current(g=this.generation){return this.context!==null&&g===this.generation&&!this.controller?.signal.aborted;}
 sync(context){
  if(!context){this.stop();return;}
  if(this.context?.id===context.id&&this.context?.fingerprint===context.fingerprint)return;
  this.stop();this.context=context;this.controller=new AbortController();this.nonce=sessionNonce();this.startedAt=Date.now();this.error='';this.discoveryEnabled=true;this.scanning=false;
  this.update();void this.scan(this.generation);
 }
 stop(){
  this.generation++;this.controller?.abort();clearTimeout(this.timer);this.nextWake=0;this.context=null;this.scanning=false;
  const children=[...this.children.values()];this.children.clear();this.members.clear();
  for(const x of children){add(this.archive,x.agent.stats);x.agent.stop();}
  this.mode='disconnected';this.state='idle';this.onChange();
 }
 update(){
  if(!this.current())return;
  const n=this.connections.length;
  this.mode=n?'multi':this.error?'failed':'signaling';this.state=n?'ready':this.error?'unavailable':'discovering';this.onChange();
 }
 schedule(g=this.generation){
  clearTimeout(this.timer);this.nextWake=0;
  if(!this.current(g)||!this.discoveryEnabled)return;
  const delay=Date.now()-this.startedAt<90000?INITIAL_SCAN_MS:SCAN_MS;
  this.nextWake=Date.now()+delay;this.timer=setTimeout(()=>void this.scan(g),delay);
 }
 setDiscovery(enabled){
  this.discoveryEnabled=Boolean(enabled);clearTimeout(this.timer);this.nextWake=0;
  if(this.discoveryEnabled&&this.current()&&!this.scanning)void this.scan(this.generation);
  this.update();
 }
 async scan(g=this.generation){
  if(!this.current(g)||!this.discoveryEnabled||this.scanning)return;
  this.scanning=true;this.nextWake=0;
  try{
   await assertNetworkContext(this.db,this.context);
   const wire=await signP2P(this.db,this.context,{room:this.room,session:this.nonce,kind:'presence'},()=>this.current(g));
   if(!this.current(g))return;
   const response=await this.fetcher('/api/mindling/p2p-signal',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',credentials:'same-origin',signal:this.controller.signal,body:JSON.stringify({room:this.room,op:'join',session:this.nonce,wire})});
   if(!response.ok)throw Error('Community discovery failed ('+response.status+')');
   const raw=await response.text();if(raw.length>65536)throw Error('Oversized community directory');
   const data=JSON.parse(raw);
   if(!Array.isArray(data.members)||data.members.length>64||data.members.some(m=>!validMember(m)))throw Error('Invalid community directory');
   if(!this.current(g))return;
   const self=data.members.find(m=>m.fingerprint===this.context.fingerprint&&m.session===this.nonce);
   if(!self)throw Error('Community membership changed');
   this.error='';this.members=new Map(data.members.filter(m=>m.fingerprint!==self.fingerprint).map(m=>[m.fingerprint,m]));
   if(this.discoveryEnabled)await this.reconcile(self,g);
  }catch(e){if(this.current(g))this.error=e.message||'Community discovery unavailable';}
  finally{if(this.current(g)){this.scanning=false;this.schedule(g);this.update();}}
 }
 async reconcile(self,g){
  const now=Date.now();
  for(const [fp,x] of this.children){
   const current=this.members.get(fp);
   // Directory expiry is not a reason to close an authenticated P2P link.
   // A restarted membership may be retried after the old channel closes.
   if(x.agent.mode==='failed'||x.agent.mode==='disconnected'){
    if(!x.retryAt)x.retryAt=now+RETRY_MS;
    if(current&&current.session!==x.member.session||x.retryAt<=now){this.children.delete(fp);add(this.archive,x.agent.stats);x.agent.stop();}
   }
  }
  for(const m of selectPeers([...this.members.values()],self.fingerprint,this.children,this.capacity)){
   if(!this.current(g)||!this.discoveryEnabled)return;
   const descriptor=await pairDescriptor(this.room,self,m);
   if(!this.current(g)||!this.discoveryEnabled)return;
   const agent=this.peerFactory(this.db,()=>this.update(),{...descriptor,fetcher:this.fetcher,collaborative:true,onKnowledge:this.onKnowledge});
   this.children.set(m.fingerprint,{member:m,agent,retryAt:0});agent.sync(this.context);
  }
  this.update();
 }
 resume(){for(const x of this.children.values())x.agent.resume();this.update();}
 async inspectPath(){await Promise.all([...this.children.values()].map(x=>x.agent.inspectPath()));}
}
