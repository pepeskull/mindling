// Decisions concern storage, not factual truth. Only verified envelopes may reach this policy.
import {normalize,validateText,features,overlap} from '../learning/text.js';
import {capturedContent,sourceStatus} from '../memory/content-integrity.js';
import {newMemoryEvolution} from '../memory/evolution-policy.js';
import {originPathways,recordPathwayLearning} from '../pathways/pathways.js';
import {classifyKnowledge} from '../pathways/knowledge-attribution.js';
import {specializationFor} from '../pathways/specialization-taxonomy.js';
import {assignCategory} from '../semantic/memory-intelligence.js';
import {growCanonical} from '../brain/canonical-growth.js';
import {verifyExchange} from './agent-knowledge-exchange.js';
import {verifyRelay} from './agent-knowledge-relay.js';
import {verifyPropagation} from './agent-knowledge-propagation.js';
export function memoryTopicCompatible(memory,topic){
 const family=specializationFor(topic)?.family;
 return !!family&&classifyKnowledge(memory).pathwayId===family;
}
export function assessKnowledge(mind,offer){
 if(offer?.kind!=='memory-offer'||mind?.stage!==7||mind.life?.lifeState!=='ALIVE')return 'rejected';
 const proof=offer.profile.proof,remote=JSON.parse(proof.snapshot)[2];
 try{validateText(remote.content);}catch{return 'rejected';}
 if(sourceStatus(remote)==='incomplete'||remote.supersededBy||remote.intelligence?.current===false||
 ['preference','goal','intention','historical'].includes(remote.intelligence?.kind||remote.kind))return 'rejected';
 if(!originPathways(mind).choices.includes(offer.profile.topic))return 'rejected';
 const content=normalize(remote.content);
 if(!Array.isArray(mind.memories)||mind.memories.length>=1000)return 'deferred';
 if(mind.memories.some(m=>m.exchangeOrigin?.proofHash===proof.hash||[m.content,...(Array.isArray(m.matchedVariants)?m.matchedVariants:[])].some(v=>normalize(v)===content)))return 'duplicate';
 if(!memoryTopicCompatible(remote,offer.profile.topic))return 'deferred';
 const concept=normalize(remote.concept||remote.topic||remote.content),terms=features(remote.content);
 // Conservative conflict detection: never overwrite existing claims. Similar
 // claims with different wording may be complementary; defer rather than guess.
 if(mind.memories.some(m=>normalize(m.concept||m.topic||m.content)===concept||
 overlap(features(m.content).terms,terms.terms)>=.65))return 'deferred';
 return 'accepted';
}
export function receivedMemory(offer,wire,now=Date.now(),id=crypto.randomUUID()){
 const remote=JSON.parse(offer.profile.proof.snapshot)[2],content=remote.content;
 const concept=String(remote.concept||remote.topic||content).slice(0,160);
 return {id,content,concept,normalized:normalize(content),normalizedConcept:normalize(concept),
 createdAt:now,...newMemoryEvolution(now),contentIntegrity:capturedContent(content),
 neuronIds:[],synapseIds:[],relatedMemoryIds:[],source:'AGENT_EXCHANGE',
 areaSuggestion:offer.profile.topic,
 intelligence:{kind:'claim',certainty:'asserted',current:true,verification:'unverified-agent-claim'},
 exchangeOrigin:{sender:offer.sender,recipient:offer.recipient,mindlingId:offer.mindlingId,offerId:offer.id,
 proofHash:offer.profile.proof.hash,topic:offer.profile.topic,scope:offer.profile.scope,certificate:wire.certificate,
 proof:structuredClone(offer.profile.proof),offerHeader:wire.header,offerSignatures:structuredClone(wire.signatures)}};
}
export function appendReceivedMemory(mind,memory){
 if(Array.isArray(mind.nodes)&&Array.isArray(mind.synapses)&&mind.synapses.length>=4){
  const route=growCanonical(mind,'exchange:'+memory.id);
  memory.neuronIds=route.neuronIds;memory.synapseIds=route.synapseIds;
 }
 assignCategory(mind,memory,{category:memory.exchangeOrigin.topic,topic:memory.concept});
 mind.memories.push(memory);
 recordPathwayLearning(mind,memory,{eventId:'exchange:'+memory.id,activity:'AGENT_EXCHANGE',at:memory.createdAt});
 return memory;
}
// Historical origin verification checks the original signed bytes at their
// signed time; it does not pretend the original short-lived packet is live now.
export async function verifyReceivedOrigin(memory,recipient=memory?.exchangePropagation?.hops?.at(-1)?.payload?.recipient??memory?.exchangeRelay?.payload?.recipient??memory?.exchangeOrigin?.recipient){
 const o=memory?.exchangeOrigin;
 if(!o)return null;
 try{
  if(memory.exchangePropagation){
   const bundle=memory.exchangePropagation;
   const {original,memory:source}=await verifyPropagation(bundle,{scope:o.scope,recipient,now:bundle.hops.at(-1).payload.createdAt});
   return {valid:original.id===o.offerId&&original.sender===o.sender&&original.mindlingId===o.mindlingId&&original.profile.proof.hash===o.proofHash&&original.recipient===o.recipient,contentMatches:source.content===memory.content,mindlingId:original.mindlingId};
  }
  if(memory.exchangeRelay){
   const wire=memory.exchangeRelay;
   const {relay,original,memory:source}=await verifyRelay(wire,{scope:o.scope,recipient,now:wire.payload.createdAt});
   return {valid:original.id===o.offerId&&original.sender===o.sender&&original.mindlingId===o.mindlingId&&original.profile.proof.hash===o.proofHash&&original.recipient===o.recipient&&relay.sender===o.recipient,contentMatches:source.content===memory.content,mindlingId:original.mindlingId};
  }
  const header=JSON.parse(o.offerHeader);
  const offer=await verifyExchange({header:o.offerHeader,profile:{scope:o.scope,topic:o.topic,proof:o.proof},certificate:o.certificate,signatures:o.offerSignatures},{scope:o.scope,recipient,now:header.createdAt});
  const original=JSON.parse(offer.profile.proof.snapshot)[2];
  return {valid:offer.kind==='memory-offer'&&offer.id===o.offerId&&offer.sender===o.sender&&offer.mindlingId===o.mindlingId&&offer.profile.proof.hash===o.proofHash,
   contentMatches:original.content===memory.content,mindlingId:offer.mindlingId};
 }catch{return {valid:false,contentMatches:false};}
}
