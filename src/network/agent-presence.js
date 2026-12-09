import {verifyQdnaCertificate} from '../identity/qdna-certificate.js';
import {base64url,decodeBytes,ECDSA_SHA256,P256,sha384,signSealedPostQuantum,utf8,verifyPostQuantum} from '../identity/qdna-crypto.js';
import {networkLifecycleLock} from '../identity/qdna-lifecycle.js';
import {assertNetworkContext} from './agent-network-runtime.js';
import {canonicalNetworkHeader,networkSigningInput,parseNetworkHeader,assertNetworkCertificateScope} from './agent-network-protocol.js';

export const DISCOVERY_PATHWAYS=Object.freeze(['Developer','Social','Markets','Gaming','Researcher','Creator','Analyst','Assistant','General Intelligence']);
export const PRESENCE_TTL=150000;
export const MAX_PRESENCE_BYTES=24576;
export const MAX_PEERS=8;
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
const categories=items=>DISCOVERY_PATHWAYS.filter(p=>Array.isArray(items)&&items.includes(p));
function canonicalProfile(profile){
  const value={stage:7,lifeState:'ALIVE',pathways:categories(profile?.pathways)};
  if(JSON.stringify(profile)!==JSON.stringify(value))throw Error('Invalid public discovery profile.');
  return JSON.stringify(value);
}
// Only the public certificate, coarse game categories and signed presence leave
// the browser. No name, memory, wallet, life attributes or private key.
export async function makePresence(db,context,isCurrent=()=>true,scope='production'){
  return networkLifecycleLock(db,async()=>{
    const guard=async()=>{if(!isCurrent())throw Error('Discovery context changed.');await assertNetworkContext(db,context);if(!isCurrent())throw Error('Discovery context changed.');};
    await guard();
    const [saved,{record,identity,marker}]=await Promise.all([db.get('gameplay','primary'),db.readQdna(context.id)]);
    const mind=saved?.state?.mind;
    if(mind?.id!==context.id||mind.stage!==7||mind.life?.lifeState!=='ALIVE'||record?.fingerprint!==context.fingerprint||marker?.fingerprint!==context.fingerprint||identity?.mindlingId!==context.id)throw Error('Agent discovery unavailable.');
    const cert=await verifyQdnaCertificate(record.certificate);
    if(!cert.valid||cert.manifest.mindlingId!==context.id||cert.manifest.qdnaFingerprint!==context.fingerprint)throw Error('Discovery certificate mismatch.');
    assertNetworkCertificateScope(cert.manifest,scope);
    const profile={stage:7,lifeState:'ALIVE',pathways:categories(mind.originPathways??mind.pathways)};
    const createdAt=Date.now();
    const header=canonicalNetworkHeader({version:1,kind:'presence',id:hex(crypto.getRandomValues(new Uint8Array(16))),sender:context.fingerprint,recipient:null,createdAt,expiresAt:createdAt+PRESENCE_TTL,payloadDigest:await sha384(canonicalProfile(profile))},createdAt);
    const bytes=utf8(networkSigningInput(JSON.parse(header),createdAt,scope));
    await guard();
    const key=await crypto.subtle.importKey('jwk',identity.privateKey,P256,false,['sign']);
    const classical=base64url(new Uint8Array(await crypto.subtle.sign(ECDSA_SHA256,key,bytes)));
    const postQuantum=base64url(await signSealedPostQuantum(bytes,record.envelope,cert.manifest,guard));
    await guard();
    return {header,profile,certificate:record.certificate,signatures:{classical,postQuantum}};
  },true);
}
export async function verifyPresence(envelope,now=Date.now(),scope='production'){
  if(!envelope||Object.keys(envelope).sort().join(',')!=='certificate,header,profile,signatures'||
    typeof envelope.certificate!=='string'||utf8(JSON.stringify(envelope)).length>MAX_PRESENCE_BYTES||
    !envelope.signatures||Object.keys(envelope.signatures).sort().join(',')!=='classical,postQuantum')throw Error('Invalid discovery envelope.');
  const header=parseNetworkHeader(envelope.header,now);
  if(header.kind!=='presence'||header.expiresAt-header.createdAt!==PRESENCE_TTL||await sha384(canonicalProfile(envelope.profile))!==header.payloadDigest)throw Error('Invalid discovery presence.');
  const cert=await verifyQdnaCertificate(envelope.certificate);
  if(!cert.valid||cert.manifest.qdnaFingerprint!==header.sender)throw Error('Invalid discovery identity.');
  assertNetworkCertificateScope(cert.manifest,scope);
  const bytes=utf8(networkSigningInput(header,now,scope)),key=await crypto.subtle.importKey('jwk',cert.manifest.keys.classical,P256,false,['verify']);
  if(!await crypto.subtle.verify(ECDSA_SHA256,key,decodeBytes(envelope.signatures.classical,64),bytes)||
    !verifyPostQuantum(decodeBytes(envelope.signatures.postQuantum,3309),bytes,decodeBytes(cert.manifest.keys.postQuantum,1952)))throw Error('Discovery signatures invalid.');
  // Stage and life are authenticated SELF-REPORTS, not server-attested facts.
  return Object.freeze({fingerprint:header.sender,id:cert.manifest.mindlingId,pathways:Object.freeze([...envelope.profile.pathways]),createdAt:header.createdAt,expiresAt:header.expiresAt});
}
export function rankDiscovered(peers, own, now=Date.now()){
  const byId=new Map(),interests=categories(own?.pathways);
  for(const p of peers){
    if(!p||p.fingerprint===own?.fingerprint||p.expiresAt<=now)continue;
    const before=byId.get(p.fingerprint);if(!before||p.createdAt>before.createdAt)byId.set(p.fingerprint,p);
  }
  return [...byId.values()].map(p=>({...p,shared:categories(p.pathways).filter(x=>interests.includes(x))}))
    .sort((a,b)=>b.shared.length-a.shared.length||b.createdAt-a.createdAt||a.fingerprint.localeCompare(b.fingerprint)).slice(0,MAX_PEERS);
}
