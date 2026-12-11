import {investigationBubble} from './live-network-events.js';
// Durable six-turn investigations, signed again on retry/reconnect. Stable
// per-thread IDs make duplicate delivery idempotent. No canonical memories
// are written by this module; a review is an explicitly unverified hypothesis.
import {deepTurn,validateDeep,hasEvidence,verifyDiscussionEvidence,sharedEvidence,parentMatches,nextDeepQuestion,deepText,DEEP_LIMIT,DEEP_STAGES} from './agent-deep-reasoning.js';
import {ownsQuestion} from './agent-collaborative-reasoning.js';
const RETRY=30000,ABANDON=86400000,NEW_INVESTIGATION_INTERVAL=45000;
export class DeepDialogue{
 constructor(session){this.session=session;this.link=session.link;}
 async relationship(){return (await this.session.mind()).networkRelationships[this.link.peer.fingerprint];}
 async record(p,wire,direction){
  let added=false;const l=this.link;
  const snapshot=await this.session.mind();if(!await verifyDiscussionEvidence(snapshot,p,l.peer.fingerprint,l.context.fingerprint))return false;
  const baselineShared=p.kind==='acknowledge'?(await sharedEvidence(snapshot,l.peer.fingerprint,l.context.fingerprint,l.inventory?.remote)).map(x=>x.id):null;
  await this.session.change((m,r)=>{
   const threads=r.deepThreads||(r.deepThreads={}),prior=threads[p.key];
   if(prior?.last.id===p.id)return;
   if(p.step===0){if(prior||Object.keys(threads).length>=DEEP_LIMIT||!parentMatches(threads,p))return;}
   else if(!prior||prior.complete||prior.archived||prior.last.id!==p.replyTo||prior.last.step!==p.step-1||prior.direction===direction)return;
   if(!hasEvidence(m,p,l.peer.fingerprint))return;
   const complete=p.step===DEEP_STAGES.length-1,at=Date.now();
   threads[p.key]={last:p,direction,complete,at,startedAt:prior?.startedAt||at,archived:false,...(baselineShared?{baselineShared}:{})};
   if(p.kind!=='acknowledge')r.events=[{id:p.id,kind:p.kind,at,direction,text:deepText(p),wire},...r.events].slice(0,30);
   if(p.kind==='review'&&!r.hypotheses.some(h=>h.key===p.key))r.hypotheses.push({key:p.key,parent:p.parent,text:deepText(p),left:p.evidence[0],right:p.evidence[1],evidence:p.evidence,status:'unverified-hypothesis',assessment:p.relation.type,at,wire});
   added=true;
  });
  return added;
 }
 count(p,incoming){
  const l=this.link;l.stats.dialogue++;l.stats.deepTurns++;
  if(incoming)l.stats.verified++;
  if(p.kind==='review'){l.stats.reflections++;l.stats.deepReviews++;if(p.relation.type==='possible-conflict')l.stats.deepConflicts++;}
  if(p.kind==='question'&&p.parent)l.stats.deepFollowups++;
  l.pulse(incoming?'incoming':'outgoing',p.id,investigationBubble(p));l.onChange();
 }
 async send(p,{repeat=false}={}){
  const l=this.link;if(!this.session.active())return false;
  const wire=await this.session.signed('dialogue',p);if(!this.session.active())return false;
  // Persist first, so an interrupted send can resume without changing IDs.
  if(!repeat&&!await this.record(p,wire,'outgoing'))return false;
  if(!this.session.active())return false;
  l.send('collaborative',wire);
  this.lastSend||(this.lastSend=new Map());this.lastSend.set(p.key,Date.now());
  if(!repeat)this.count(p,false);
  return true;
 }
 async receive(raw,wire,generation){
  const l=this.link,p=await validateDeep(raw);
  if(!this.session.active(generation))return;
  const mind=await this.session.mind(),r=mind.networkRelationships[l.peer.fingerprint],threads=r.deepThreads||{},prior=threads[p.key];
  if(!await verifyDiscussionEvidence(mind,p,l.peer.fingerprint,l.context.fingerprint))return;
  if(p.kind==='question'&&(!ownsQuestion(p.key,l.peer.fingerprint,l.context.fingerprint)||!parentMatches(threads,p)))return;
  if(prior&&prior.last.step===p.step+1&&prior.last.replyTo===p.id&&prior.direction==='outgoing'){
   // Previous incoming turn was delivered again; retransmit its response.
   if(Date.now()-(this.lastSend?.get(p.key)||0)>=3000)await this.send(prior.last,{repeat:true});return;
  }
  if(prior?.last.id===p.id&&prior.direction==='incoming'){
   if(!prior.complete)await this.send(await deepTurn(p.evidence,p.parent,p.step+1));return;
  }
  if(!await this.record(p,wire,'incoming'))return;
  this.count(p,true);
  // One transition per received turn. Every response is individually signed.
  if(p.step<DEEP_STAGES.length-1)await this.send(await deepTurn(p.evidence,p.parent,p.step+1));
 }
 async tick(){
  const l=this.link,mind=await this.session.mind(),r=mind.networkRelationships[l.peer.fingerprint],threads=r.deepThreads||{},now=Date.now();
  const open=Object.values(threads).filter(t=>!t.complete&&!t.archived);
  for(const t of open){
   if(!await verifyDiscussionEvidence(mind,t.last,l.peer.fingerprint,l.context.fingerprint)||now-t.startedAt>ABANDON){
    await this.session.change((m,x)=>{const entry=x.deepThreads?.[t.last.key];if(entry&&!entry.complete)entry.archived=true;});continue;
   }
   if(t.direction==='incoming')await this.send(await deepTurn(t.last.evidence,t.last.parent,t.last.step+1));
   else if(now-(this.lastSend?.get(t.last.key)||0)>=RETRY)await this.send(t.last,{repeat:true});
   return;
  }
  // Ack was persisted before send; a reconnect can recover a lost ack via
  // duplicate review. Completed threads never create new canonical claims.
  if(Object.values(threads).some(t=>now-t.at<NEW_INVESTIGATION_INTERVAL))return;
  if(l.scope==='pilot'&&now<(this.nextSearchAt||0))return;
  const p=await nextDeepQuestion(mind,l.peer.fingerprint,l.context.fingerprint,r,l.inventory?.remote);
  if(l.scope==='pilot')this.nextSearchAt=now+(p?45000:90000);
  if(p)await this.send(p);
 }
}
