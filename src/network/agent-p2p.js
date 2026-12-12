import {recordBubble,knowledgeBubble,conversationBubble} from './live-network-events.js';
// V4.4.3 experimental sandbox transport. A connected data channel never
// calls the signaling API. All application messages remain hybrid signed.
import {signP2P,verifyP2P,sessionNonce,ROOM} from './agent-p2p-proof.js';
import {makeMessage,verifyTranscript,nextMessage,messageText} from './agent-conversation.js';
import {runKnowledgeExchange} from './agent-knowledge-runtime.js';
import {verifyExchange} from './agent-knowledge-exchange.js';
import {assertNetworkContext} from './agent-network-runtime.js';
import {CollaborativeSession} from './agent-collaborative-session.js';
import {KnowledgeInventory} from './agent-knowledge-inventory.js';
import {networkScheduler} from './network-work-scheduler.js';
const MAX_FRAME=70000,MAX_INBOX=32,TOPIC='Gaming';
const enc=new TextEncoder();
const pause=(ms,signal)=>new Promise((resolve,reject)=>{
 if(signal.aborted){reject(Error('Canceled'));return;}
 const timer=setTimeout(()=>{signal.removeEventListener('abort',cancel);resolve();},ms);
 function cancel(){clearTimeout(timer);reject(Error('Canceled'));}
 signal.addEventListener('abort',cancel,{once:true});
});
async function gather(pc,signal){
 const deadline=Date.now()+15000;
 while(pc.iceGatheringState!=='complete'){
  if(Date.now()>deadline)throw Error('ICE gathering timed out');
  await pause(150,signal);
 }
 if(signal.aborted||!pc.localDescription?.sdp)throw Error('ICE canceled');
 return pc.localDescription.sdp;
}
const emptyStats=()=>({sent:0,received:0,sentBytes:0,receivedBytes:0,verified:0,offers:0,receipts:0,conversations:0,auth:0,dialogue:0,reflections:0,relays:0,inventories:0,avoided:0,introductions:0,meshSignals:0,relayAccepted:0,deepTurns:0,deepReviews:0,deepFollowups:0,deepConflicts:0,errors:0});
export class AgentP2P {
 constructor(db,onChange,{fetcher,role,room,scope='sandbox',expectedPeer=null,collaborative=false,smart=false,signaler=null,onMesh=()=>{},onKnowledge=()=>{},rtcFactory=()=>new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'}]})}={}){
  if(!['offer','answer'].includes(role)||typeof room!=='string'||!ROOM.test(room))throw Error('Choose a P2P role and valid room');
  this.db=db;this.onChange=onChange;this.onKnowledge=onKnowledge;this.fetcher=fetcher;this.role=role;this.room=room;this.scope=scope;this.expectedPeer=expectedPeer;this.collaborative=collaborative;this.smart=smart;this.signaler=signaler;this.onMesh=onMesh;this.rtcFactory=rtcFactory;
  this.context=null;this.state='idle';this.mode='disconnected';this.connections=[];this.peers=[];this.conversations=new Map();this.traffic=[];this.bubbleTraffic=[];this.stats=emptyStats();this.candidateType='Unknown';this.error='';this.generation=0;this.nextWake=0;this.establishedAt=0;this.chain=Promise.resolve();
 }
 resetCounters(){this.stats=emptyStats();this.inventory?.avoided.clear();}
 sync(context){
  if(!context){this.stop();return;}
  if(this.context?.id===context.id&&this.context?.fingerprint===context.fingerprint)return;
  this.stop();this.context=context;this.controller=new AbortController();const generation=this.generation;
  this.state='discovering';this.mode='signaling';this.candidateType='Unknown';this.error='';this.establishedAt=0;this.inbox=[];this.transcript=[];this.messages=[];this.seen=new Set();this.chain=Promise.resolve();this.collaboration=null;this.inventory=null;this.localAuth=0;this.remoteAuth=0;this.remoteCreated=0;this.peer=null;this.link=null;this.session=null;this.ownAuthAt=0;this.nextExchangeAt=0;
  this.onChange();
  void this.negotiate(generation).catch(e=>{if(this.current(generation))this.fail(e);});
 }
 current(generation=this.generation){return generation===this.generation&&Boolean(this.context)&&!this.controller?.signal.aborted;}
 active(){return this.current()&&this.channel?.readyState==='open'&&this.link?.expiresAt>Date.now();}
 stop(){
  this.generation++;this.controller?.abort();clearTimeout(this.timer);clearTimeout(this.connectTimer);
  const channel=this.channel,pc=this.pc;this.channel=null;this.pc=null;
  try{channel?.close();}catch{}try{pc?.close();}catch{}
  this.context=null;this.connections=[];this.peers=[];this.conversations.clear();this.traffic=[];this.bubbleTraffic=[];this.mode='disconnected';this.state='idle';this.establishedAt=0;
  this.onChange();
 }
 fail(e){this.stats.errors++;this.stop();this.error=e?.message||'P2P failed';this.mode='failed';this.state='unavailable';this.onChange();}
 enqueue(fn,generation=this.generation){
  this.chain=this.chain.then(async()=>{if(this.current(generation))await fn();}).catch(e=>{if(this.current(generation))this.fail(e);});
  return this.chain;
 }
 async signal(op,session,wire,generation){
  if(!this.current(generation)||this.establishedAt)throw Error('Signaling closed');
  if(this.signaler)return this.signaler(op,session,wire,this.controller.signal);
  const response=await this.fetcher('/api/mindling/p2p-signal',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',credentials:'same-origin',signal:this.controller.signal,body:JSON.stringify({room:this.room,op,session,wire})});
  if(!response.ok)throw Error(response.status===409?'P2P room busy; use a new shared room':response.status===429?'Signaling rate limit':'Signaling unavailable ('+response.status+')');
  const text=await response.text();if(enc.encode(text).length>70000)throw Error('Oversized signaling response');
  return JSON.parse(text).wire;
 }
 async waitFor(op,session,generation){
  const deadline=Date.now()+100000;
  while(this.current(generation)&&Date.now()<deadline){
   const wire=await this.signal(op,session,null,generation);
   if(wire)return wire;
   await pause(3000,this.controller.signal);
  }
  throw Error('Signaling timed out; use a new shared room and reconnect both browsers');
 }
 proof(kind,recipient,sdp,generation){return signP2P(this.db,this.context,{room:this.room,session:this.session,kind,recipient,sdp,scope:this.scope},()=>this.current(generation));}
 setPeer(proof){
  if(this.expectedPeer&&proof.sender!==this.expectedPeer)throw Error('Discovered peer identity mismatch');
  if(proof.sender===this.context.fingerprint)throw Error('Use two different sandbox identities');
  this.peer={fingerprint:proof.sender,id:proof.mindlingId,pathways:[TOPIC],shared:[TOPIC],expiresAt:0};
 }
 async negotiate(generation){
  if(!this.current(generation))return;
  const pc=this.rtcFactory();this.pc=pc;const signal=this.controller.signal;
  pc.onconnectionstatechange=()=>{if(this.current(generation)&&['failed','closed'].includes(pc.connectionState))this.fail(Error('WebRTC connection '+pc.connectionState));};
  pc.oniceconnectionstatechange=()=>{if(this.current(generation)&&pc.iceConnectionState==='failed')this.fail(Error('ICE failed; this network may require TURN'));};
  if(this.role==='offer'){
   this.session=sessionNonce();
   this.attach(pc.createDataChannel('mindling-qDNA-v1',{ordered:true}),generation);
   await pc.setLocalDescription(await pc.createOffer());
   const sdp=await gather(pc,signal),wire=await this.proof('offer',this.expectedPeer,sdp,generation);
   await this.signal('offer',this.session,wire,generation);
   const answer=await this.waitFor('read-answer',this.session,generation);
   const p=await verifyP2P(answer,{scope:this.scope,room:this.room,session:this.session,kind:'answer',sender:this.expectedPeer||undefined,recipient:this.context.fingerprint});
   if(!this.current(generation))return;this.setPeer(p);
   await pc.setRemoteDescription({type:'answer',sdp:p.sdp});
  }else{
   pc.ondatachannel=e=>{if(this.current(generation))this.attach(e.channel,generation);else e.channel.close();};
   const offer=await this.waitFor('read-offer',null,generation);
   const p=await verifyP2P(offer,{scope:this.scope,room:this.room,kind:'offer',sender:this.expectedPeer||undefined,recipient:this.expectedPeer?this.context.fingerprint:null});
   if(!this.current(generation))return;this.session=p.session;this.setPeer(p);
   await pc.setRemoteDescription({type:'offer',sdp:p.sdp});
   await pc.setLocalDescription(await pc.createAnswer());
   const sdp=await gather(pc,signal),wire=await this.proof('answer',p.sender,sdp,generation);
   await this.signal('answer',this.session,wire,generation);
  }
  if(!this.current(generation)||this.establishedAt)return;
  this.mode='authenticating';this.onChange();
  this.connectTimer=setTimeout(()=>{if(this.current(generation)&&!this.establishedAt)this.fail(Error('Direct connection unavailable; a TURN relay may be needed'));},45000);
 }
 attach(channel,generation){
  if(this.channel||channel.label!=='mindling-qDNA-v1'||!channel.ordered){channel.close();return;}
  this.channel=channel;
  channel.onopen=()=>{void this.enqueue(async()=>{if(!this.peer)throw Error('Missing signed remote identity');await this.sendAuth(generation);this.schedule(generation);},generation);};
  channel.onmessage=e=>{void this.enqueue(()=>this.receive(e.data,generation),generation);};
  channel.onclose=()=>{if(this.current(generation))this.fail(Error('Direct channel closed'));};
  channel.onerror=e=>{if(this.current(generation))this.fail(Error('Direct channel error'+(e?.error?.message?': '+e.error.message:'')));};
 }
 send(type,wire){
  if(!this.current()||this.channel?.readyState!=='open')throw Error('Direct channel unavailable');
  const text=JSON.stringify({type,wire}),size=enc.encode(text).length,max=this.pc?.sctp?.maxMessageSize;
  if(size>MAX_FRAME||max>0&&size>max||this.channel.bufferedAmount>262144)throw Error('Direct channel payload limit');
  this.channel.send(text);this.stats.sent++;this.stats.sentBytes+=size;
 }
 async sendAuth(generation){
  const wire=await this.proof('auth',this.peer.fingerprint,'',generation);
  if(!this.current(generation))return;
  this.send('auth',wire);this.localAuth=wire.payload.expiresAt;this.ownAuthAt=wire.payload.createdAt;this.refreshLink();
 }
 refreshLink(){
  const expiresAt=Math.min(this.localAuth,this.remoteAuth);
  if(!this.current()||this.channel?.readyState!=='open'||expiresAt<=Date.now())return;
  this.peer.expiresAt=expiresAt;
  if(!this.link)this.link={id:this.peer.id,fingerprint:this.peer.fingerprint,expiresAt};else this.link.expiresAt=expiresAt;
  if(!this.establishedAt){
   this.establishedAt=Date.now();clearTimeout(this.connectTimer);this.state='ready';this.mode='p2p';
   this.connections=[this.link];this.peers=[this.peer];
   if(this.smart)this.inventory=new KnowledgeInventory(this);
   if(this.collaborative)this.collaboration=new CollaborativeSession(this);
   this.onChange();void this.inspectPath();
  }
 }
 pulse(direction,id,detail=null){
  const at=Date.now();if(detail)this.bubbleTraffic=recordBubble(this.bubbleTraffic,{...detail,peer:this.peer.fingerprint,direction,id},at);this.traffic=[...this.traffic.filter(e=>e.until>at),{peer:this.peer.fingerprint,direction,id,at,until:at+1400}].slice(-18);
 }
 pruneTranscript(){
  if(this.transcript.length>0&&this.transcript.length<3&&this.messages?.some(m=>m.expiresAt<=Date.now())){this.transcript=[];this.messages=[];this.conversations.clear();}
 }
 async receive(raw,generation){
  if(typeof raw!=='string'||enc.encode(raw).length>MAX_FRAME)throw Error('Invalid direct frame size');
  this.stats.received++;this.stats.receivedBytes+=enc.encode(raw).length;
  const frame=JSON.parse(raw);
  if(!frame||Object.keys(frame).sort().join(',')!=='type,wire')throw Error('Invalid direct frame');
  if(this.establishedAt&&!this.active())throw Error('Authenticated P2P lease expired; reconnect with a new room');
  if(frame.type==='auth'){
   const p=await verifyP2P(frame.wire,{scope:this.scope,room:this.room,session:this.session,kind:'auth',sender:this.peer.fingerprint,recipient:this.context.fingerprint});
   if(!this.current(generation))return;
   if(p.createdAt<=this.remoteCreated)throw Error('Replayed direct authentication');
   this.remoteCreated=p.createdAt;this.remoteAuth=p.expiresAt;this.stats.verified++;this.stats.auth++;this.refreshLink();return;
  }
  if(!this.active())throw Error('Direct session not mutually authenticated');
  await assertNetworkContext(this.db,this.context);
  if(!this.current(generation))return;
  if(frame.type==='mesh-intro'||frame.type==='mesh-signal'){
   if(!this.smart)throw Error('Mesh control not enabled');
   await this.onMesh(frame.type,frame.wire,this,generation);return;
  }
  if(frame.type==='inventory'){
   if(!this.inventory)throw Error('Inventory not enabled');
   await this.inventory.receive(frame.wire);return;
  }
  if(frame.type==='propagation'||frame.type==='relay-receipt'){
   if(!this.smart||!this.collaboration||this.transcript.length!==3)throw Error('Propagation not ready');
   await this.collaboration.receivePropagation(frame.type,frame.wire,generation);return;
  }
  this.pruneTranscript();
  if(frame.type==='conversation'){
   if(this.transcript.length>=3)throw Error('Unexpected conversation turn');
   const wires=[...this.transcript,frame.wire],messages=await verifyTranscript(wires,this.context.fingerprint,this.peer.fingerprint,TOPIC,Date.now(),this.scope);
   const last=messages.at(-1);
   if(last.sender!==this.peer.fingerprint||this.seen.has(last.id))throw Error('Replayed or wrong conversation turn');
   if(!this.current(generation)||!this.active())return;this.rememberConversation(wires,messages,'incoming');return;
  }
  if(frame.type==='collaborative'){
   if(!this.collaboration||this.transcript.length!==3)throw Error('Collaborative session not ready');
   await this.collaboration.receive(frame.wire,generation);return;
  }
  if(frame.type==='exchange'){
   if(this.transcript.length!==3||this.inbox.length>=MAX_INBOX)throw Error('Direct exchange not ready');
   const m=await verifyExchange(frame.wire,{scope:this.scope,recipient:this.context.fingerprint});
   if(m.sender!==this.peer.fingerprint||m.profile.topic!==TOPIC||!['memory-offer','memory-receipt'].includes(m.kind))throw Error('Invalid direct exchange');
   if(!this.current(generation)||!this.active())return;
   this.stats.verified++;this.stats[m.kind==='memory-offer'?'offers':'receipts']++;
   // Repeated offers may need a fresh receipt, so the existing durable
   // decision ledger (not an ephemeral replay set) handles them.
   this.inbox.push(frame.wire);this.onChange();return;
  }
  throw Error('Unknown direct frame');
 }
 rememberConversation(wires,messages,direction){
  const m=messages.at(-1);this.seen.add(m.id);if(this.seen.size>256)this.seen.delete(this.seen.values().next().value);
  this.transcript=wires;this.messages=messages;this.conversations.set(this.peer.fingerprint,messages);
  this.stats.conversations++;if(direction==='incoming')this.stats.verified++;this.pulse(direction,m.id,conversationBubble(m.profile));this.onChange();
 }
 schedule(generation){
  clearTimeout(this.timer);
  this.timer=setTimeout(()=>{void this.enqueue(async()=>{await this.tick(generation);if(this.current(generation))this.schedule(generation);},generation);},this.scope==='pilot'?3000+(parseInt((this.expectedPeer||this.peer?.fingerprint||'0').slice(0,4),16)%1700):3000);
 }
 async tick(generation){
  if(!this.current(generation)||this.channel?.readyState!=='open')return;
  await assertNetworkContext(this.db,this.context);
  if(!this.current(generation))return;
  if(this.establishedAt&&!this.active())throw Error('Authenticated P2P lease expired; reconnect with a new room');
  if(Date.now()-this.ownAuthAt>=45000)await this.sendAuth(generation);
  if(!this.current(generation))return;
  if(this.establishedAt&&!this.active())throw Error('Authenticated P2P lease expired');
  if(!this.active())return;
  // Authentication is renewed outside the shared background queue. Ordered
  // inbound frames remain on their existing per-peer chain.
  if(this.scope==='pilot')return networkScheduler(this.db).run(()=>this.applicationTick(generation),this.controller.signal);
  return this.applicationTick(generation);
 }
 async applicationTick(generation){
  if(!this.current(generation)||!this.active())return;
  this.pruneTranscript();
  const next=nextMessage(this.messages||[],this.context.fingerprint,this.peer.fingerprint,TOPIC);
  if(next){
   const wire=await makeMessage(this.db,this.context,this.link,this.peer,next,()=>this.current(generation)&&this.active(),this.scope);
   const wires=[...this.transcript,wire],messages=await verifyTranscript(wires,this.context.fingerprint,this.peer.fingerprint,TOPIC,Date.now(),this.scope);
   if(!this.current(generation)||!this.active())return;
   this.send('conversation',wire);this.rememberConversation(wires,messages,'outgoing');
  }
  if(this.inventory&&this.active())await this.inventory.tick();
  if(this.transcript.length===3&&this.active()){
   if(this.scope!=='pilot'||this.inbox.length||Date.now()>=(this.nextExchangeAt||0)){
   const exchange=await runKnowledgeExchange({db:this.db,context:this.context,connection:this.link,peer:this.peer,topic:TOPIC,scope:this.scope,signal:this.controller.signal,active:()=>this.current(generation)&&this.active(),transport:{
    ...(this.inventory?{canOffer:memory=>this.inventory.canOffer(memory),reviewDeferred:true}:{}),
    read:async()=>{if(!this.current(generation))throw Error('P2P canceled');return this.inbox.splice(0,MAX_INBOX);},
    send:async wire=>{if(!this.current(generation)||!this.active())throw Error('Direct exchange disconnected');this.send('exchange',wire);const h=JSON.parse(wire.header);this.stats[h.kind==='memory-offer'?'offers':'receipts']++;}
   },onEvent:event=>{if(this.current(generation)){this.pulse(event.direction,event.id,knowledgeBubble(event));this.onKnowledge(event);}}});
   if(this.scope==='pilot')this.nextExchangeAt=Date.now()+(exchange?.work&&!exchange?.skippedOffers?4000:15000);
   }
   if(this.collaboration&&this.current(generation)&&this.active())await this.collaboration.tick(generation);
  }
  if(this.current(generation))this.onChange();
 }
 // Returning to a visible dashboard does not restart signaling.
 resume(){
  if(!this.current()||this.channel?.readyState!=='open')return;
  const generation=this.generation;
  if(this.establishedAt&&!this.active()){this.fail(Error('Authenticated P2P lease expired while suspended; reconnect with a new room'));return;}
  clearTimeout(this.timer);
  return this.enqueue(async()=>{clearTimeout(this.timer);await this.tick(generation);if(this.current(generation))this.schedule(generation);},generation);
 }
 async inspectPath(){
  const pc=this.pc;
  if(!pc||!this.establishedAt)return;
  try{
   const report=await pc.getStats();if(this.pc!==pc)return;
   let selected;
   for(const v of report.values())if(v.type==='transport'&&v.selectedCandidatePairId)selected=report.get(v.selectedCandidatePairId);
   if(!selected)for(const v of report.values())if(v.type==='candidate-pair'&&v.nominated&&v.state==='succeeded')selected=v;
   if(selected){const a=report.get(selected.localCandidateId),b=report.get(selected.remoteCandidateId);this.candidateType=a&&b?(a.candidateType==='relay'||b.candidateType==='relay'?'TURN relay':a.candidateType+' ↔ '+b.candidateType):'Unknown';}
  }catch{}
 }
}
