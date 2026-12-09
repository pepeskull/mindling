import {verifyP2P} from './agent-p2p-proof.js';
import {validateDialogue,nextQuestion,replyTo,dialogueText,exactEvidence,ownsQuestion} from './agent-collaborative-reasoning.js';
import {originalOffer,verifyRelay} from './agent-knowledge-relay.js';
import {assessKnowledge,receivedMemory,appendReceivedMemory} from './agent-knowledge-policy.js';
import {assertNetworkContext} from './agent-network-runtime.js';
const RELAY_INTERVAL=15000,DIALOGUE_INTERVAL=12000;
const initial=(peer)=>({id:peer.id,fingerprint:peer.fingerprint,firstSeen:Date.now(),lastSeen:Date.now(),sessions:0,questions:{},relayed:{},events:[],hypotheses:[]});
export class CollaborativeSession{
 constructor(link){this.link=link;this.generation=link.generation;this.ready=false;this.lastDialogue=0;this.lastRelay=0;}
 active(g=this.generation){return this.link.current(g)&&this.link.active();}
 async mind(){await assertNetworkContext(this.link.db,this.link.context);if(!this.active())throw Error('Collaboration canceled');return (await this.link.db.get('gameplay','primary')).state.mind;}
 async change(fn,seal=null){
  const l=this.link,g=this.generation;
  if(!this.active())throw Error('Collaboration canceled');
  return l.db.changeGameplay(s=>{
   if(!this.active(g)||s.mind.id!==l.context.id)throw Error('Collaboration canceled');
   const all=s.mind.networkRelationships||(s.mind.networkRelationships={});
   const r=all[l.peer.fingerprint]||(all[l.peer.fingerprint]=initial(l.peer));
   r.lastSeen=Date.now();fn(s.mind,r);return s;
  },{requireExchangeSeal:seal,networkContext:{...l.context,expiresAt:l.link.expiresAt,isCurrent:()=>this.active(g)}});
 }
 async ensure(){if(this.ready)return;await this.change((m,r)=>{r.sessions++;});this.ready=true;this.link.onChange();}
 async signed(kind,p){const l=this.link;return l.proof(kind,l.peer.fingerprint,JSON.stringify(p),this.generation);}
 event(r,p,wire,direction){
  r.events=[{id:p.id,kind:p.kind,at:Date.now(),direction,text:dialogueText(p),wire},...r.events].slice(0,30);
  r.questions[p.key]={id:p.id,kind:p.kind,direction};
  if(p.kind==='reflection'&&!r.hypotheses.some(h=>h.key===p.key))r.hypotheses.push({key:p.key,text:dialogueText(p),left:p.left,right:p.right,status:'unverified-hypothesis',at:Date.now(),wire});
 }
 async sendDialogue(p){
  const l=this.link;await validateDialogue(p);const wire=await this.signed('dialogue',p);
  if(!this.active())return;
  l.send('collaborative',wire);
  await this.change((m,r)=>this.event(r,p,wire,'outgoing'));
  l.stats.dialogue++;if(p.kind==='reflection')l.stats.reflections++;l.pulse('outgoing',p.id);l.onChange();
 }
 async receive(wire,generation){
  const l=this.link;if(!this.active(generation))return;await this.ensure();
  const expected={room:l.room,session:l.session,sender:l.peer.fingerprint,recipient:l.context.fingerprint};
  if(wire?.payload?.kind==='relay'){
   const v=await verifyRelay(wire,expected);if(!this.active(generation))return;
   const id='relay:'+v.original.id+':'+v.relay.sender;
   const mind=await this.mind(),decision=assessKnowledge(mind,v.original);
   if(decision==='accepted'){
    const memory=receivedMemory(v.original,v.raw);memory.exchangeRelay=wire;
    // Keep original sender/recipient and the independently signed relay chain.
    await this.change((m,r)=>{
     const actual=assessKnowledge(m,v.original);if(actual!=='accepted')throw Error('Relay decision changed');
     appendReceivedMemory(m,memory);
     m.networkExchangeHistory=[{id,at:Date.now(),direction:'incoming',peer:l.peer.id,decision:'accepted',content:memory.content},...(m.networkExchangeHistory||[])].slice(0,40);
     r.events=[{id,kind:'relay',at:Date.now(),direction:'incoming',text:'Forwarded knowledge accepted: '+memory.concept},...r.events].slice(0,30);
    },memory.id).catch(async e=>{if(assessKnowledge(await this.mind(),v.original)==='accepted')throw e;});
   }
   l.stats.verified++;l.stats.relays++;l.pulse('incoming',id);l.onChange();return;
  }
  const verified=await verifyP2P(wire,{...expected,kind:'dialogue'});
  const p=await validateDialogue(JSON.parse(verified.sdp));
  if(!this.active(generation))return;
  const mind=await this.mind(),r=mind.networkRelationships?.[l.peer.fingerprint],prior=r?.questions?.[p.key];
  // Do not turn unverified text into new memory. Both evidence items must
  // match existing local stored knowledge, or the dialogue is ignored.
  if(!exactEvidence(mind,p.left)||!exactEvidence(mind,p.right))return;
  if(p.kind==='question'){
   if(prior||!ownsQuestion(p.key,l.peer.fingerprint,l.context.fingerprint))return;
  }else if(!prior||prior.id!==p.replyTo||prior.direction!=='outgoing'||prior.kind!==(p.kind==='answer'?'question':'answer'))return;
  await this.change((m,relationship)=>this.event(relationship,p,wire,'incoming'));
  l.stats.verified++;l.stats.dialogue++;if(p.kind==='reflection')l.stats.reflections++;l.pulse('incoming',p.id);l.onChange();
  if(p.kind==='question')await this.sendDialogue(replyTo(p,'answer'));
  else if(p.kind==='answer')await this.sendDialogue(replyTo(p,'reflection'));
 }
 async tick(generation){
  if(!this.active(generation))return;await this.ensure();const l=this.link;
  const now=Date.now();
  if(now-this.lastDialogue>=DIALOGUE_INTERVAL){
   this.lastDialogue=now;const mind=await this.mind(),r=mind.networkRelationships[l.peer.fingerprint];
   const p=await nextQuestion(mind,l.peer.fingerprint,l.context.fingerprint,r);
   if(p)await this.sendDialogue(p);
  }
  if(now-this.lastRelay<RELAY_INTERVAL)return;this.lastRelay=now;
  const mind=await this.mind(),r=mind.networkRelationships[l.peer.fingerprint];
  const memory=mind.memories.find(m=>m.exchangeOrigin?.scope==='sandbox'&&!m.exchangeRelay&&!m.supersededBy&&m.intelligence?.current!==false&&m.exchangeOrigin.sender!==l.peer.fingerprint&&!r.relayed[m.exchangeOrigin.proofHash]);
  if(!memory)return;
  const original=originalOffer(memory);if(!original)return;
  if(new TextEncoder().encode(JSON.stringify(original)).length>35000){await this.change((m,r)=>{r.relayed[memory.exchangeOrigin.proofHash]='too-large';});return;}
  const wire=await this.signed('relay',original);
  const v=await verifyRelay(wire,{room:l.room,session:l.session,sender:l.context.fingerprint,recipient:l.peer.fingerprint});
  if(v.memory.content!==memory.content||!this.active(generation))return;
  l.send('collaborative',wire);
  await this.change((m,relationship)=>{
   relationship.relayed[memory.exchangeOrigin.proofHash]=Date.now();
   relationship.events=[{id:'relay-out:'+memory.exchangeOrigin.proofHash,kind:'relay',at:Date.now(),direction:'outgoing',text:'Forwarded original proof: '+memory.concept},...relationship.events].slice(0,30);
  });
  l.stats.relays++;l.pulse('outgoing',v.original.id);l.onChange();
 }
}
