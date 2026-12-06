import {normalize} from '../learning/text.js';
import {capturedContent} from '../memory/content-integrity.js';
import {newMemoryEvolution} from '../memory/evolution-policy.js';

export function assessKnowledge(mind,offer){
 if(offer?.kind!=='memory-offer'||mind?.stage!==7||mind.life?.lifeState!=='ALIVE')return 'rejected';
 const proof=offer.profile.proof, remote=JSON.parse(proof.snapshot)[2];
 const content=normalize(remote.content);
 if(!content||remote.content.length>4000)return 'rejected';
 if(!Array.isArray(mind.memories)||mind.memories.length>=1000)return 'deferred';
 if(mind.memories.some(m=>m.exchangeOrigin?.proofHash===proof.hash||normalize(m.content)===content))return 'duplicate';
 if(!(mind.originPathways??mind.pathways??[]).includes(offer.profile.topic))return 'rejected';
 const concept=normalize(remote.concept||remote.topic||remote.content);
 if(mind.memories.some(m=>normalize(m.concept||m.topic||m.content)===concept))return 'deferred';
 return 'accepted';
}
export function receivedMemory(offer,wire,now=Date.now(),id=crypto.randomUUID()){
 const remote=JSON.parse(offer.profile.proof.snapshot)[2],content=remote.content;
 const concept=String(remote.concept||remote.topic||content).slice(0,160);
 return {id,content,concept,normalized:normalize(content),normalizedConcept:normalize(concept),
 createdAt:now,...newMemoryEvolution(now),contentIntegrity:capturedContent(content),
 neuronIds:[],synapseIds:[],relatedMemoryIds:[],source:'AGENT_EXCHANGE',
 intelligence:{kind:'claim',certainty:'asserted',current:true,verification:'unverified-agent-claim'},
 exchangeOrigin:{sender:offer.sender,mindlingId:offer.mindlingId,offerId:offer.id,
 proofHash:offer.profile.proof.hash,topic:offer.profile.topic,certificate:wire.certificate,
 proof:structuredClone(offer.profile.proof),offerHeader:wire.header,offerSignatures:structuredClone(wire.signatures)}};
}
