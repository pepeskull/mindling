// V4.4.8 sandbox-only content-driven deliberation. No model/API calls.
// Lexical relationships are clues, not factual entailment or truth.
import {sha384} from '../identity/qdna-crypto.js';
import {contentId} from './agent-knowledge-inventory.js';
import {verifiedReviewEvidence,localReviewRows} from './agent-review-evidence.js';
import {themeFor,ownsQuestion,exactEvidence} from './agent-collaborative-reasoning.js';
export const DEEP_STAGES=['question','analysis','hypothesis','challenge','review','acknowledge'];
export const DEEP_LIMIT=64;
const HEX96=/^[a-f0-9]{96}$/;
const STOP=new Set('a an the and or of to in on at for by with as is are be been being was were can could may might should would will do does did not no never without from into between through about than their its this that these those it they them use uses using used make makes game games gaming system systems helps help based based observed more less other same different'.split(' '));
const negation=/\b(?:not|never|cannot|no longer|doesn't|does not|do not|can't|without)\b/i;
const tokens=s=>[...new Set((s.toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]).filter(w=>w.length>2&&!STOP.has(w)).map(w=>w.replace(/(?:ing|ed|s)$/,'')).filter(w=>w.length>2))].sort();
const signature=e=>JSON.stringify([e.concept,e.content]);
const order=items=>[...items].sort((a,b)=>signature(a)<signature(b)?-1:signature(a)>signature(b)?1:0);
const valid=e=>e&&Object.keys(e).join(',')==='concept,content'&&typeof e.concept==='string'&&e.concept.trim()&&e.concept.length<=160&&typeof e.content==='string'&&e.content.trim()&&e.content.length<=700;
export function relationFor(a,b){
 if(!valid(a)||!valid(b)||a.content===b.content)return null;
 const x=tokens(a.concept+' '+a.content),y=new Set(tokens(b.concept+' '+b.content)),shared=x.filter(w=>y.has(w)).slice(0,8);
 const same=a.concept.trim().toLowerCase()===b.concept.trim().toLowerCase();
 const conflicting=Boolean(negation.test(a.content)!==negation.test(b.content)&&shared.length>=2&&(same||shared.length>=3));
 if(conflicting)return {type:'possible-conflict',terms:shared,score:100+shared.length};
 if(same)return {type:'same-concept',terms:shared,score:60+shared.length};
 if(shared.length>=2)return {type:'shared-terms',terms:shared,score:30+shared.length};
 const curated=themeFor(a,b);return curated?{type:'related-domain',terms:[curated],score:10+shared.length}:null;
}
export function relationOf(items){
 const matches=[];
 for(let i=0;i<items.length;i++)for(let j=i+1;j<items.length;j++){const r=relationFor(items[i],items[j]);if(r)matches.push({...r,i,j});}
 matches.sort((a,b)=>b.score-a.score||a.i-b.i||a.j-b.j);
 const best=matches[0];if(!best)return null;
 if(items.length===3&&new Set(matches.flatMap(m=>[m.i,m.j])).size!==3)return null;
 return {type:best.type,terms:best.terms,pair:[best.i,best.j]};
}
export async function investigationKey(items,parent=null){return sha384('mindling-deep-v1\n'+JSON.stringify([order(items),parent]));}
export async function deepTurn(items,parent=null,step=0){
 if(!Array.isArray(items)||![2,3].includes(items.length)||items.some(e=>!valid(e)))throw Error('Invalid investigation evidence');
 const evidence=order(items),relation=relationOf(evidence);
 if(![2,3].includes(evidence.length)||evidence.some(e=>!valid(e))||new Set(evidence.map(e=>e.content)).size!==evidence.length||!relation||!Number.isInteger(step)||step<0||step>=DEEP_STAGES.length||(evidence.length===2?parent!==null:typeof parent!=='string'||!HEX96.test(parent)))throw Error('Invalid investigation evidence');
 const key=await investigationKey(evidence,parent);
 const id=async n=>(await sha384('mindling-deep-turn-v1\n'+key+':'+n)).slice(0,32);
 const p={version:2,kind:DEEP_STAGES[step],id:await id(step),key,replyTo:step?await id(step-1):null,parent,evidence,relation,step};
 if(new TextEncoder().encode(JSON.stringify(p)).length>4096)throw Error('Investigation evidence exceeds payload limit');
 return p;
}
export async function validateDeep(p){
 if(!p||p.version!==2||!Array.isArray(p.evidence)||![2,3].includes(p.evidence.length)||!p.evidence.every(valid))throw Error('Invalid deep dialogue');
 const canonical=await deepTurn(p.evidence,p.parent,p.step);
 if(JSON.stringify(p)!==JSON.stringify(canonical))throw Error('Noncanonical deep dialogue');
 return canonical;
}
const current=(m,mind)=>m&&!m.supersededBy&&m.intelligence?.current!==false&&(mind?.networkPilot===true?(m.source==='PILOT_FIXTURE'&&m.networkShareable===true||m.exchangeOrigin?.scope==='pilot'):(m.networkShareable===true||Boolean(m.exchangeOrigin)));
const exactCanonical=(mind,e)=>exactEvidence(mind,e)&&mind.memories.some(m=>current(m,mind)&&m.concept===e.concept&&m.content===e.content);
export function hasEvidence(mind,p,peer){const review=peer?localReviewRows(mind,peer):[];return p.evidence.every(e=>exactCanonical(mind,e)||review.some(r=>r.concept===e.concept&&r.content===e.content));}
export async function verifyDiscussionEvidence(mind,p,peer,own){if(!hasEvidence(mind,p,peer))return false;if(p.evidence.every(e=>exactCanonical(mind,e)))return true;const review=await verifiedReviewEvidence(mind,peer,own);return p.evidence.every(e=>exactCanonical(mind,e)||review.some(r=>r.concept===e.concept&&r.content===e.content));}
export async function sharedEvidence(mind,peer,own,remoteIds){
 if(!remoteIds)return [];
 const shared=[];for(const m of [...mind.memories.filter(m=>current(m,mind)),...await verifiedReviewEvidence(mind,peer,own)].slice(0,164)){
  const e={concept:m.concept,content:m.content};if(!valid(e)||shared.some(n=>n.e.content===e.content))continue;const id=await contentId(e.content);if(remoteIds.has(id))shared.push({e,id,at:m.createdAt||0});
 }return shared;
}
export function parentMatches(threads,p){
 if(!p.parent)return p.evidence.length===2;
 const prior=threads[p.parent];
 return prior?.complete===true&&prior.last.evidence.length===2&&prior.last.evidence.every(e=>p.evidence.some(n=>signature(e)===signature(n)));
}
export async function nextDeepQuestion(mind,peer,own,relationship,remoteIds){
 if(!remoteIds)return null;
 const threads=relationship.deepThreads||{};
 if(Object.keys(threads).length>=DEEP_LIMIT||Object.values(threads).some(t=>!t.complete&&!t.archived))return null;
 const entries=await sharedEvidence(mind,peer,own,remoteIds),shared=entries.map(x=>x.e);
 const candidates=[];
 // Reopen a reviewed pair only when a distinct related third item is present.
 for(const t of Object.values(threads)){
  if(!t.complete||t.last.evidence.length!==2)continue;
  for(const {e,id,at} of entries){
   if(Array.isArray(t.baselineShared)?t.baselineShared.includes(id):at<=t.at)continue;
   if(t.last.evidence.some(x=>x.content===e.content)||!t.last.evidence.some(x=>relationFor(x,e)))continue;
   const items=[...t.last.evidence,e];if(relationOf(order(items)))candidates.push({items,parent:t.last.key,score:120+(relationOf(order(items)).type==='possible-conflict'?50:0)});
  }
 }
 for(let i=0;i<shared.length;i++)for(let j=i+1;j<shared.length;j++){const r=relationFor(shared[i],shared[j]);if(r)candidates.push({items:[shared[i],shared[j]],parent:null,score:r.score});}
 candidates.sort((a,b)=>b.score-a.score||JSON.stringify(order(a.items)).localeCompare(JSON.stringify(order(b.items))));
 for(const c of candidates.slice(0,512)){
  let p;try{p=await deepTurn(c.items,c.parent);}catch{continue;}
  if(threads[p.key]||!ownsQuestion(p.key,own,peer))continue;
  return p;
 }
 return null;
}
export function deepText(p){
 const a=p.evidence[p.relation.pair[0]],b=p.evidence[p.relation.pair[1]],terms=p.relation.terms.join(', ')||a.concept;
 const conflict=p.relation.type==='possible-conflict',third=p.evidence.length===3?p.evidence.find(e=>e!==a&&e!==b):null;
 const context=third?' Additional evidence: '+third.content:'';
 const focus=a.concept+' / '+b.concept;
 switch(p.kind){
 case 'question':return (p.parent?'New evidence reopens an earlier investigation. ':'')+(conflict?'Do these claims disagree, or are their conditions different? ':'How are these claims related, and what would distinguish their effects? ')+focus+' · '+terms;
 case 'analysis':return 'Stored claim A: '+a.content+' Claim B: '+b.content+context+' Shared clue: '+terms+'. '+(conflict?'The wording has different polarity; the scope may still differ.':'The claims share a topic or mechanism, but overlap alone is not causation.');
 case 'hypothesis':return (conflict?'Hypothesis: the apparent disagreement may depend on different conditions for ':'Hypothesis: the mechanisms may interact under a shared condition involving ')+terms+'. '+(third?'The additional claim provides another comparison, not confirmation. ':'')+'This is an unverified possibility.';
 case 'challenge':return 'Countercheck: compare each claim independently, then under the same conditions; vary the factor associated with '+terms+'. '+(conflict?'Look for a case where both claims can be true under different scopes.':'Check whether the overlap is merely terminology or a confounding factor.')+' No outcome has been observed.';
 case 'review':return (conflict?'Unresolved potential conflict: ':'Unverified relationship: ')+focus+'. '+(third?'New evidence has been considered. ':'')+'No controlled observation or external verification establishes the hypothesis. Next step: collect evidence that can distinguish the alternatives.';
 default:return 'Investigation recorded; no claim promoted to verified knowledge.';
 }
}
