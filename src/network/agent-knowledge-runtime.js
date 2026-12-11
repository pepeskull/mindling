import {signExchange,verifyExchange,EXCHANGE_MAX_BYTES} from './agent-knowledge-exchange.js';
import {canonicalMemoryProof,eligibleMemoryProofs} from '../identity/qdna-portable-memory.js';
import {verifyMemoryLedger,createMemoryLedgerVerifier,memorySnapshot} from '../identity/qdna-memory-seal.js';
import {utf8} from '../identity/qdna-crypto.js';
import {assertNetworkContext} from './agent-network-runtime.js';
import {assessKnowledge,receivedMemory,appendReceivedMemory,memoryTopicCompatible} from './agent-knowledge-policy.js';
import {networkLifecycleLock} from '../identity/qdna-lifecycle.js';
import {originPathways} from '../pathways/pathways.js';
import {retainReviewEvidence} from './agent-review-evidence.js';
import {memoryLabel} from './live-network-events.js';

const MAX_LOG=40,MAX_RECORDS=256;
const exchangeVerifiers=new WeakMap();
function networkLedger(db,ledger,certificate){let verify=exchangeVerifiers.get(db);if(!verify){verify=createMemoryLedgerVerifier();exchangeVerifiers.set(db,verify);}return verify(ledger,certificate);}
const list=value=>Array.isArray(value)?value:[];
const limitRecords=(records,scope)=>scope==='sandbox'?records:records.slice(-MAX_RECORDS);
const same=(x,peer,hash)=>x.peer===peer&&x.hash===hash;
const decisionFor=(mind,message)=>list(mind.networkReceived).find(x=>x.peer===message.sender&&x.offerId===message.id&&x.hash===message.profile.proof.hash);
function history(mind,event){
 mind.networkExchangeHistory=[event,...list(mind.networkExchangeHistory).filter(x=>x.id!==event.id)].slice(0,MAX_LOG);
}
export function shareableMemory(memory,topic){
 return !!memory&&!memory.exchangeOrigin&&!memory.supersededBy&&memory.intelligence?.current!==false&&
 !['preference','goal','intention','historical'].includes(memory.intelligence?.kind||memory.kind)&&
 typeof memory.content==='string'&&memory.content.trim().length>0&&memory.content.length<=2000&&memoryTopicCompatible(memory,topic);
}
export function approvedKnowledgeProofs(mind,ledger,topic,scope='production'){
 if(!originPathways(mind).choices.includes(topic))return [];
 const memories=mind.memories.filter(m=>shareableMemory(m,topic));
 const approvals=list(mind.networkSharing);
 return eligibleMemoryProofs(memories,ledger).filter(p=>{
  const memory=memories.find(m=>m.id===p.id);
  return utf8(p.seal.snapshot).length<=24000&&(scope==='sandbox'||scope==='pilot'?
    memory.networkShareable===true&&memory.networkTopic===topic&&(scope==='sandbox'||mind.networkPilot===true&&memory.source==='PILOT_FIXTURE'):
    approvals.some(a=>a.memoryId===p.id&&a.hash===p.hash&&a.topic===topic));
 });
}
export async function readKnowledgeSharingOptions(db,context){
 await assertNetworkContext(db,context);
 const [{state:{mind}},{record}]=await Promise.all([db.get('gameplay','primary'),db.readQdna(context.id)]);
 if(mind.id!==context.id||record.fingerprint!==context.fingerprint)throw Error('Identity changed');
 const ledger=await verifyMemoryLedger(await db.readMemorySealLedger(context.fingerprint),record.certificate);
 const proofs=eligibleMemoryProofs(mind.memories,ledger),options=[];
 for(const p of proofs){
  const memory=mind.memories.find(m=>m.id===p.id);
  for(const topic of originPathways(mind).choices.filter(t=>shareableMemory(memory,t))){
   if(utf8(p.seal.snapshot).length>24000)continue;
   options.push({memoryId:p.id,hash:p.hash,topic,title:p.title,content:memory.content,snapshot:p.seal.snapshot,
    allowed:list(mind.networkSharing).some(x=>x.memoryId===p.id&&x.hash===p.hash&&x.topic===topic)});
  }
 }
 return options;
}
export function changeKnowledgeSharing(state,context,option,allow){
 const mind=state.mind;
 if(mind.id!==context.id||mind.stage!==7||mind.life.lifeState!=='ALIVE')throw Error('Agent Mind required');
 const memory=mind.memories.find(m=>m.id===option.memoryId);
 if(allow&&(!shareableMemory(memory,option.topic)||!originPathways(mind).choices.includes(option.topic)||memorySnapshot(memory)!==option.snapshot))throw Error('Memory version changed; review again');
 mind.networkSharing=list(mind.networkSharing).filter(x=>!(x.memoryId===option.memoryId&&x.topic===option.topic));
 if(allow)mind.networkSharing.push({memoryId:option.memoryId,hash:option.hash,topic:option.topic,approvedAt:Date.now()});
 if(!allow)mind.networkPending=list(mind.networkPending).filter(x=>x.hash!==option.hash);
 return state;
}
export async function runKnowledgeExchange({db,context,connection,peer,topic,scope,fetcher,signal,active,onEvent=()=>{},transport=null}){
 if(transport&&!['sandbox','pilot','production'].includes(scope))throw Error('Invalid direct transport scope');
 const guard=async()=>{if(!active()||signal.aborted||connection.expiresAt<=Date.now()||peer.expiresAt<=Date.now()||peer.fingerprint!==connection.fingerprint)throw Error('Exchange disconnected');await assertNetworkContext(db,context);if(!active()||signal.aborted)throw Error('Exchange canceled');};
 const read=async()=>{await guard();const {state}=await db.get('gameplay','primary');if(state.mind.id!==context.id)throw Error('Identity changed');return state;};
 const write=async(fn,requireExchangeSeal=null)=>{
  await guard();
  return db.changeGameplay(s=>{
   if(!active()||signal.aborted||s.mind.id!==context.id||s.mind.stage!==7||s.mind.life.lifeState!=='ALIVE')throw Error('Exchange canceled');
   return fn(s);
  },{requireExchangeSeal,networkContext:{...context,expiresAt:Math.min(connection.expiresAt,peer.expiresAt),isCurrent:()=>active()&&!signal.aborted}});
 };
 const submit=async wire=>{
  await guard();
  if(transport){await transport.send(wire);return [];}
  const response=await fetcher('/api/mindling/exchange',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',credentials:'same-origin',signal,body:JSON.stringify(wire)});
  if(response.status===409||response.status===410)return null;
  if(!response.ok)throw Error('Exchange unavailable');
  const raw=await response.text();
  if(raw.length>EXCHANGE_MAX_BYTES*2+1024)throw Error('Exchange response too large');
  const data=JSON.parse(raw);
  if(!Array.isArray(data.messages)||data.messages.length>2)throw Error('Invalid exchange response');
  return data.messages;
 };
 const sign=(kind,profile)=>networkLifecycleLock(db,async()=>{
  await guard();const {identity,record,marker}=await db.readQdna(context.id);
  if(record?.fingerprint!==context.fingerprint||marker?.fingerprint!==context.fingerprint)throw Error('Exchange identity changed');
  return signExchange({identity,record,recipient:peer.fingerprint,kind,profile,guard});
 },true);
 const seen=new Set();let activity=false,skippedOffers=0;
 const emit=event=>{activity=true;if(active()&&!signal.aborted)onEvent(event);};
 const receive=async wires=>{
  const messages=[];
  for(const wire of wires||[]){
   await guard();
   let m;try{m=await verifyExchange(wire,{scope,recipient:context.fingerprint});}catch{continue;}
   if(m.sender!==peer.fingerprint||m.profile.topic!==topic||seen.has(m.id)||!['memory-offer','memory-receipt'].includes(m.kind))continue;
   seen.add(m.id);messages.push({message:m,wire});
  }
  // Confirm previously sent offers first. Receipts must bind the exact signed offer.
  messages.sort((a,b)=>Number(b.message.kind==='memory-receipt')-Number(a.message.kind==='memory-receipt'));
  for(const {message,wire} of messages){
   if(message.kind==='memory-receipt'){
    const state=await read(),p=message.profile;
    const pending=list(state.mind.networkPending).find(x=>same(x,peer.fingerprint,p.proofHash)&&x.offerId===p.offerId);
    if(!pending)continue;
    const event={id:message.id,at:Date.now(),direction:'outgoing',peer:peer.id,decision:p.decision,content:pending.content};
    await write(s=>{
     if(!list(s.mind.networkPending).some(x=>same(x,peer.fingerprint,p.proofHash)&&x.offerId===p.offerId))throw Error('Receipt already applied');
     s.mind.networkPending=list(s.mind.networkPending).filter(x=>x.offerId!==p.offerId);
     s.mind.networkSent=limitRecords([...list(s.mind.networkSent).filter(x=>!same(x,peer.fingerprint,p.proofHash)),{peer:peer.fingerprint,hash:p.proofHash,offerId:p.offerId,decision:p.decision,retryAt:Date.now()+600000,...(['sandbox','pilot'].includes(scope)?{content:pending.content}:{})}],scope);
     history(s.mind,event);return s;
    });emit(event);continue;
   }
   const original=JSON.parse(message.profile.proof.snapshot)[2];
   let prior=decisionFor((await read()).mind,message),decision=prior?.decision;
   const remember=(s,outcome,memoryId=null)=>{
    s.mind.networkReceived=limitRecords([...list(s.mind.networkReceived),{peer:message.sender,offerId:message.id,hash:message.profile.proof.hash,decision:outcome,memoryId}],scope);
    history(s.mind,{id:message.id,at:Date.now(),direction:'incoming',peer:peer.id,decision:outcome,content:String(original.content).slice(0,2000)});
   };
   if(!prior){
    decision=assessKnowledge((await read()).mind,message);
    if(decision==='accepted'){
     const memory=receivedMemory(message,wire);
     try{
      await write(s=>{
       if(decisionFor(s.mind,message)||assessKnowledge(s.mind,message)!=='accepted')throw Error('Exchange decision changed');
       appendReceivedMemory(s.mind,memory);remember(s,'accepted',memory.id);return s;
      },memory.id);
     }catch{
      const latest=(await read()).mind;prior=decisionFor(latest,message);
      decision=prior?.decision||assessKnowledge(latest,message);
      if(!prior&&decision==='accepted')decision='deferred';
     }
    }
    if(!prior&&decision!=='accepted'){
     const saved=await write(s=>{
      if(!decisionFor(s.mind,message)){remember(s,decision);if(decision==='deferred'&&['sandbox','pilot'].includes(scope)&&transport?.reviewDeferred===true)retainReviewEvidence(s.mind,message,wire);}return s;
     });
     decision=decisionFor(saved.mind,message)?.decision||decision;
    }
    emit({id:message.id,at:Date.now(),direction:'incoming',peer:peer.id,decision,concept:memoryLabel(original),content:String(original.content).slice(0,2000)});
   }
   // An acceptance is never emitted until the local seal and memory commit together.
   const receipt=await sign('memory-receipt',{scope,topic,offerId:message.id,proofHash:message.profile.proof.hash,decision});
   await submit(receipt);
  }
 };
 const first=transport?await transport.read():await submit(await sign('memory-query',{scope,topic}));
 if(first===null)return {work:true,failed:true,skippedOffers};
 await receive(first);
 const state=await read(),{record}=await db.readQdna(context.id);
 const ledger=await (scope==='pilot'&&transport?networkLedger(db,await db.readMemorySealLedger(context.fingerprint),record.certificate):verifyMemoryLedger(await db.readMemorySealLedger(context.fingerprint),record.certificate));
 const candidates=approvedKnowledgeProofs(state.mind,ledger,topic,scope);
 const now=Date.now(),sent=list(state.mind.networkSent);
 let pending=list(state.mind.networkPending).find(x=>x.peer===peer.fingerprint&&x.expiresAt>now);
 if(pending&&!candidates.some(p=>p.hash===pending.hash))return {work:activity,failed:false,skippedOffers}; // permission revoked or version changed
 if(!pending){
  let candidate;
  for(const p of candidates){
   if(sent.some(x=>same(x,peer.fingerprint,p.hash)&&(x.decision!=='deferred'||x.retryAt>now)))continue;
   if(transport?.canOffer&&!await transport.canOffer(state.mind.memories.find(m=>m.id===p.id)))continue;
   candidate=p;break;
  }
  if(!candidate)return {work:activity,failed:false,skippedOffers};
  const proof=canonicalMemoryProof(candidate.seal,{fingerprint:context.fingerprint,mindlingId:context.id,issuedAt:now});
  const wire=await sign('memory-offer',{scope,topic,proof}),h=JSON.parse(wire.header);
  pending={peer:peer.fingerprint,hash:candidate.hash,offerId:h.id,expiresAt:h.expiresAt,wire,content:JSON.parse(proof.snapshot)[2].content};
  await write(s=>{
   const memory=s.mind.memories.find(m=>m.id===candidate.id);
   if(!memory||memorySnapshot(memory)!==proof.snapshot||!approvedKnowledgeProofs(s.mind,ledger,topic,scope).some(x=>x.hash===candidate.hash))throw Error('Sharing permission changed');
   const items=[...list(s.mind.networkPending).filter(x=>x.peer!==peer.fingerprint&&x.expiresAt>Date.now()),pending];
   s.mind.networkPending=scope==='sandbox'?items:items.slice(-8);return s;
  });
 }
 // Verify permission and exact signed snapshot again before every retry.
 const latest=await read();
 if(!approvedKnowledgeProofs(latest.mind,ledger,topic,scope).some(x=>x.hash===pending.hash))return {work:activity,failed:false,skippedOffers};
 // The query already retrieved any available receipt. Retry a pending offer
 // at most once per 90 seconds instead of sending it on every cycle.
 if((pending.lastAttemptAt||pending.sentAt)&&now-(pending.lastAttemptAt||pending.sentAt)<90000){skippedOffers++;return {work:true,failed:false,skippedOffers};}
 const result=await submit(pending.wire);
 if(result===null)return {work:true,failed:true,skippedOffers};
 const event={id:pending.offerId,at:Date.now(),direction:'outgoing',peer:peer.id,decision:'offered',concept:memoryLabel(JSON.parse(pending.wire.profile.proof.snapshot)[2]),content:pending.content};
 await write(s=>{
  const item=list(s.mind.networkPending).find(x=>x.offerId===pending.offerId);
  if(item){item.lastAttemptAt=event.at;if(!item.sentAt){item.sentAt=event.at;history(s.mind,event);}}return s;
 });
 if(!pending.sentAt)emit(event);
 await receive(result);
 return {work:true,failed:false,skippedOffers};
}
