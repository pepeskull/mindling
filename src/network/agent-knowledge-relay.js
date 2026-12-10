// Sandbox-only, one-hop forwarding of an original signed offer.
// The relay signs the exact original bytes; neither signature proves truth.
import {verifyP2P} from './agent-p2p-proof.js';
import {verifyExchange} from './agent-knowledge-exchange.js';
export function originalOffer(memory){
 const o=memory?.exchangeOrigin;
 if(!o||memory.exchangeRelay||!['sandbox','pilot'].includes(o.scope))return null;
 return {header:o.offerHeader,profile:{scope:o.scope,topic:o.topic,proof:o.proof},certificate:o.certificate,signatures:o.offerSignatures};
}
export async function verifyRelay(wire,expected={}){
 const relay=await verifyP2P(wire,{...expected,kind:'relay'});
 const raw=JSON.parse(relay.sdp),header=JSON.parse(raw.header);
 const original=await verifyExchange(raw,{scope:expected.scope||'sandbox',recipient:relay.sender,now:header.createdAt});
 const memory=JSON.parse(original.profile.proof.snapshot)[2];
 if(original.kind!=='memory-offer'||original.profile.topic!=='Gaming'||original.sender===relay.recipient||original.createdAt>relay.createdAt||memory.exchangeOrigin)throw Error('Invalid original relay provenance');
 return {relay,original,raw,memory};
}
