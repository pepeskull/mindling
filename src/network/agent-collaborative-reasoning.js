// Local, evidence-bound collaborative reasoning. No LLM, invented facts,
// network queries or forced chatter. Questions are generated only for known
// compatible concept pairs and are deduplicated durably per relationship.
import {sha384} from '../identity/qdna-crypto.js';
import {sessionNonce} from './agent-p2p-proof.js';
const THEMES=[
 ['Game AI','State machines','decision architecture'],
 ['Pathfinding','Game AI','decision and navigation'],
 ['Collision detection','Game physics','simulation accuracy'],
 ['Game loops','Game physics','simulation timing'],
 ['Game loops','Animation','time and interpolation'],
 ['Animation','Camera systems','visual continuity'],
 ['Rendering','Level streaming','performance and visible content'],
 ['Rendering','Texture atlases','rendering efficiency'],
 ['Networking','Multiplayer games','responsiveness and authority'],
 ['Input buffering','Networking','responsiveness and timing'],
 ['Game balancing','Game mechanics','balance and feedback'],
 ['Game balancing','Difficulty','balance and challenge'],
 ['Level design','Game testing','playtest evidence'],
 ['Accessibility','Input buffering','interaction design'],
 ['Level design','Level streaming','navigation and loading'],
 ['Procedural generation','Level design','generated navigation'],
 ['Save systems','Game loops','state persistence'],
 ['Game economies','Game balancing','resource trade-offs'],
 ['Audio','Camera systems','spatial feedback'],
 ['Game testing','Difficulty','testing challenge'],
 ['Navigation meshes','Pathfinding','navigation planning'],
 ['Animation blending','Animation','animation continuity'],
 ['Physics substeps','Game physics','simulation accuracy'],
 ['Network interpolation','Networking','network smoothing'],
 ['Camera occlusion','Camera systems','camera visibility'],
 ['Performance profiling','Rendering','performance measurement'],
 ['Player telemetry','Game testing','test evidence'],
 ['Dynamic obstacles','Navigation meshes','dynamic navigation'],
 ['Steering behaviors','Pathfinding','movement planning'],
 ['Object pooling','Performance profiling','allocation performance'],
 ['Input remapping','Accessibility','accessible interaction'],
 ['Checkpoint recovery','Save systems','state recovery']
];
const themes=new Map(THEMES.map(([a,b,t])=>[[a,b].sort().join('\n'),t]));
const HEX32=/^[a-f0-9]{32}$/,HEX96=/^[a-f0-9]{96}$/;
export function evidence(m){return {concept:m.concept,content:m.content};}
const signature=e=>JSON.stringify([e.concept,e.content]);
const pairOrder=(a,b)=>signature(a)<signature(b)?[a,b]:[b,a];
export function themeFor(a,b){return themes.get([a.concept,b.concept].sort().join('\n'))||null;}
export async function pairKey(a,b){return sha384(JSON.stringify(pairOrder(a,b)));}
export function ownsQuestion(key,own,remote){return (parseInt(key[0],16)%2===0)===(own<remote);}
export function exactEvidence(mind,e){return mind.memories.some(m=>m.concept===e.concept&&m.content===e.content&&!m.supersededBy&&m.intelligence?.current!==false);}
export async function validateDialogue(p){
 if(!p||!['question','answer','reflection'].includes(p.kind)||typeof p.id!=='string'||!HEX32.test(p.id)||typeof p.key!=='string'||!HEX96.test(p.key)||(p.kind==='question'?p.replyTo!==null:typeof p.replyTo!=='string'||!HEX32.test(p.replyTo)))throw Error('Invalid dialogue');
 for(const e of [p.left,p.right])if(!e||Object.keys(e).join(',')!=='concept,content'||typeof e.concept!=='string'||e.concept.length>160||typeof e.content!=='string'||e.content.length>1000||!e.content.trim())throw Error('Invalid evidence');
 const [left,right]=pairOrder(p.left,p.right),theme=themeFor(left,right);
 if(!theme||theme!==p.theme||await pairKey(left,right)!==p.key)throw Error('Invalid relationship evidence');
 const canonical={kind:p.kind,id:p.id,key:p.key,replyTo:p.replyTo,left,right,theme};
 if(JSON.stringify(p)!==JSON.stringify(canonical))throw Error('Noncanonical dialogue');
 return canonical;
}
export async function nextQuestion(mind,peer,own,known={}){
 // Both participants must have access to the evidence: one memory received
 // from this peer, the other an original previously acknowledged by the peer.
 const remote=mind.memories.filter(m=>m.exchangeOrigin?.sender===peer&&!m.exchangeRelay&&!m.supersededBy&&m.intelligence?.current!==false);
 const local=mind.memories.filter(m=>!m.exchangeOrigin&&m.networkShareable===true&&!m.supersededBy&&m.intelligence?.current!==false&&((mind.networkSent||[]).some(e=>e.peer===peer&&e.decision==='accepted'&&e.content===m.content)||(mind.networkExchangeHistory||[]).some(e=>e.direction==='outgoing'&&e.decision==='accepted'&&e.content===m.content&&e.peer===known.id)));
 for(const a of remote)for(const b of local){
  const [left,right]=pairOrder(evidence(a),evidence(b)),theme=themeFor(left,right);
  if(!theme)continue;
  const key=await pairKey(left,right);
  if(known.questions?.[key]||!ownsQuestion(key,own,peer))continue;
  return {kind:'question',id:sessionNonce(),key,replyTo:null,left,right,theme};
 }
 return null;
}
export function replyTo(p,kind){return {kind,id:sessionNonce(),key:p.key,replyTo:p.id,left:p.left,right:p.right,theme:p.theme};}
export function dialogueText(p){
 const a=p.left,b=p.right;
 if(p.kind==='question')return 'How could '+a.concept+' and '+b.concept+' be considered together when evaluating '+p.theme+'?';
 if(p.kind==='answer')return 'Our stored evidence: '+a.content+' '+b.content+' These facts suggest comparing their roles in '+p.theme+'; they do not establish that the combination works.';
 return 'Hypothesis to investigate: evaluating '+a.concept+' together with '+b.concept+' may help us understand '+p.theme+'. Evidence is limited; test before treating this as knowledge.';
}
