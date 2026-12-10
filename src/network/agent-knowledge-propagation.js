// Bounded multi-hop origin chain. Each hop signs the exact prefix digest
// and intended recipient; the original signed offer remains unchanged.
import {sha384,utf8} from '../identity/qdna-crypto.js';
import {verifyP2P} from './agent-p2p-proof.js';
import {verifyExchange} from './agent-knowledge-exchange.js';
export const MAX_HOPS=4,MAX_PROPAGATION_BYTES=66000;
export function propagationRoot(memory){
 const o=memory?.exchangeOrigin;
 if(!o||!['sandbox','pilot'].includes(o.scope)||memory.exchangeRelay)return null;
 if(memory.exchangePropagation)return structuredClone(memory.exchangePropagation);
 return {root:{header:o.offerHeader,profile:{scope:o.scope,topic:o.topic,proof:o.proof},certificate:o.certificate,signatures:o.offerSignatures},hops:[]};
}
export async function prefixHash(root,hops){return sha384('mindling-propagation-v1\n'+JSON.stringify({root,hops}));}
export async function verifyPropagation(bundle,{sender,recipient,room,session,now=Date.now(),allowRoot=false,scope='sandbox'}={}){
 if(!bundle||Object.keys(bundle).sort().join(',')!=='hops,root'||!Array.isArray(bundle.hops)||bundle.hops.length>MAX_HOPS||!allowRoot&&!bundle.hops.length||utf8(JSON.stringify(bundle)).length>MAX_PROPAGATION_BYTES)throw Error('Invalid propagation bundle');
 const header=JSON.parse(bundle.root.header);
 const original=await verifyExchange(bundle.root,{scope,now:header.createdAt});
 const memory=JSON.parse(original.profile.proof.snapshot)[2];
 if(original.kind!=='memory-offer'||original.profile.topic!=='Gaming'||memory.exchangeOrigin||original.createdAt>now+30000)throw Error('Invalid propagation origin');
 let current=original.recipient,at=original.createdAt;
 const visited=new Set([original.sender,current]),hops=[];
 for(const [i,wire] of bundle.hops.entries()){
  const last=i===bundle.hops.length-1;
  const p=await verifyP2P(wire,{scope,kind:'relay-hop',sender:current,now:last?now:wire.payload.createdAt,...(last?{room,session,recipient}: {})});
  if(p.createdAt<at||p.createdAt>now+30000||visited.has(p.recipient))throw Error('Cyclic or out-of-order propagation');
  const body={prefix:await prefixHash(bundle.root,hops)};
  if(p.sdp!==JSON.stringify(body))throw Error('Propagation prefix mismatch');
  if(last&&sender!==undefined&&p.sender!==sender)throw Error('Propagation sender mismatch');
  visited.add(p.recipient);current=p.recipient;at=p.createdAt;hops.push(wire);
 }
 if(recipient!==undefined&&current!==recipient)throw Error('Propagation recipient mismatch');
 return {original,memory,visited,current,hops:bundle.hops.length};
}
export async function appendPropagation(bundle,link){
 const own=link.context.fingerprint,target=link.peer.fingerprint;
 const v=await verifyPropagation(bundle,{scope:link.scope||'sandbox',recipient:own,now:bundle.hops.at(-1)?.payload.createdAt??JSON.parse(bundle.root.header).createdAt,allowRoot:true});
 if(v.visited.has(target)||bundle.hops.length>=MAX_HOPS)return null;
 const body={prefix:await prefixHash(bundle.root,bundle.hops)};
 const wire=await link.proof('relay-hop',target,JSON.stringify(body),link.generation);
 const next={root:bundle.root,hops:[...bundle.hops,wire]};
 if(utf8(JSON.stringify(next)).length>MAX_PROPAGATION_BYTES)return null;
 return next;
}
