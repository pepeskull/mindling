// Sandbox-only review evidence. Deferred claims remain outside the canonical
// memory ledger. Retain the exact signed offer, and reverify it historically
// before using its contents as discussion evidence with the original sender.
import {verifyExchange} from './agent-knowledge-exchange.js';
import {normalize,features,overlap} from '../learning/text.js';
import {memoryTopicCompatible} from './agent-knowledge-policy.js';
export const REVIEW_LIMIT=64;
const current=m=>m&&!m.supersededBy&&m.intelligence?.current!==false;
const extract=p=>{const x=JSON.parse(p.profile.proof.snapshot)[2];return {concept:String(x.concept||x.topic||x.content).slice(0,160),content:x.content};};
export function retainReviewEvidence(mind,p,wire){
 if(p.kind!=='memory-offer'||!['sandbox','pilot'].includes(p.profile.scope))return false;
 const source=JSON.parse(p.profile.proof.snapshot)[2],e=extract(p);
 if(typeof e.content!=='string'||e.content.length>700||!memoryTopicCompatible(source,p.profile.topic)||!mind.memories.some(m=>current(m)&&normalize(m.content)!==normalize(e.content)&&(normalize(m.concept||m.topic||m.content)===normalize(e.concept)||overlap(features(m.content).terms,features(e.content).terms)>=.65)))return false;
 const rows=Array.isArray(mind.networkReviewEvidence)?mind.networkReviewEvidence:[];
 if(rows.some(r=>r.sender===p.sender&&r.hash===p.profile.proof.hash))return false;
 if(rows.length>=REVIEW_LIMIT)return false;
 mind.networkReviewEvidence=[...rows,{sender:p.sender,hash:p.profile.proof.hash,concept:e.concept,content:e.content,observedAt:Date.now(),wire:structuredClone(wire)}];return true;
}
export function localReviewRows(mind,peer){return (Array.isArray(mind.networkReviewEvidence)?mind.networkReviewEvidence:[]).filter(r=>r.sender===peer).slice(0,REVIEW_LIMIT);}
export async function verifiedReviewEvidence(mind,peer,own){
 const out=[];
 for(const r of localReviewRows(mind,peer)){
  try{const h=JSON.parse(r.wire.header),p=await verifyExchange(r.wire,{scope:mind.networkPilot===true?'pilot':'sandbox',recipient:own,now:h.createdAt}),e=extract(p);
   if(p.kind==='memory-offer'&&p.sender===peer&&p.profile.proof.hash===r.hash&&e.concept===r.concept&&e.content===r.content)out.push({...e,createdAt:r.observedAt,reviewOnly:true});
  }catch{}
 }
 return out;
}
