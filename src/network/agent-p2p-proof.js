// Sandbox-only authenticated SDP and channel lease. Both signatures bind
// the exact description, room, random session nonce and intended recipient.
import {verifyQdnaCertificate} from '../identity/qdna-certificate.js';
import {base64url,decodeBytes,ECDSA_SHA256,P256,signSealedPostQuantum,utf8,verifyPostQuantumAsync} from '../identity/qdna-crypto.js';
import {assertNetworkCertificateScope} from './agent-network-protocol.js';
import {assertNetworkContext} from './agent-network-runtime.js';
import {networkLifecycleLock} from '../identity/qdna-lifecycle.js';
import {parseExpansion} from './agent-expansion-policy.js';
export const ROOM=/^[a-zA-Z0-9_-]{1,48}$/;
const HEX96=/^[a-f0-9]{96}$/,HEX32=/^[a-f0-9]{32}$/;
export const SIGNAL_TTL=120000,LEASE_TTL=150000,DIRECTORY_TTL=300000;
const ttlFor=kind=>kind==='auth'?LEASE_TTL:['presence','mesh-intro'].includes(kind)?DIRECTORY_TTL:SIGNAL_TTL;
export const MAX_SIGNAL_BYTES=65536;
const domain=scope=>{if(!['sandbox','pilot','production'].includes(scope))throw Error('Invalid P2P scope');return 'mindling-'+scope+'-p2p-v1\n';};
export const sessionNonce=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
function canonical(p,now,scope){
 if(!p||typeof p.room!=='string'||!ROOM.test(p.room)||typeof p.session!=='string'||!HEX32.test(p.session)||typeof p.sender!=='string'||!HEX96.test(p.sender)||!['offer','answer','auth','presence','dialogue','relay','mesh-intro','inventory','relay-hop','relay-receipt'].includes(p.kind)||
 (p.kind==='presence'?p.recipient!==null:p.kind==='offer'&&p.recipient===null?false:typeof p.recipient!=='string'||!HEX96.test(p.recipient)||p.recipient===p.sender)||
 !Number.isSafeInteger(p.createdAt)||!Number.isSafeInteger(p.expiresAt)||p.createdAt>now+30000||p.expiresAt<=now||
 p.expiresAt-p.createdAt!==ttlFor(p.kind)||
 typeof p.sdp!=='string'||(p.kind==='auth'?p.sdp!=='':p.kind==='presence'?p.sdp.length>512:['dialogue','mesh-intro','relay-hop','relay-receipt'].includes(p.kind)?utf8(p.sdp).length>(p.kind==='mesh-intro'?10000:4096)||!p.sdp.startsWith('{'):p.kind==='inventory'?utf8(p.sdp).length>40000||!p.sdp.startsWith('{'):p.kind==='relay'?utf8(p.sdp).length>45000||!p.sdp.startsWith('{'):!p.sdp.startsWith('v=0')||utf8(p.sdp).length>24576))throw Error('Invalid P2P proof');
 if(p.kind==='presence'){const h=parseExpansion(p.sdp);if(h?.anchor?.fingerprint===p.sender)throw Error('Self expansion anchor');}
 const value={room:p.room,session:p.session,kind:p.kind,sender:p.sender,recipient:p.recipient,createdAt:p.createdAt,expiresAt:p.expiresAt,sdp:p.sdp};
 if(JSON.stringify(p)!==JSON.stringify(value))throw Error('Noncanonical P2P proof');
 return utf8(domain(scope)+JSON.stringify(value));
}
export async function signP2P(db,context,{room,session,kind,recipient=null,sdp='',scope='sandbox'},active){
 return networkLifecycleLock(db,async()=>{
  const guard=async()=>{if(!active())throw Error('P2P canceled');await assertNetworkContext(db,context);if(!active())throw Error('P2P canceled');};
  await guard();
  const {identity,record,marker}=await db.readQdna(context.id);
  const cert=await verifyQdnaCertificate(record.certificate);
  if(!cert.valid||cert.manifest.qdnaFingerprint!==context.fingerprint||record.fingerprint!==context.fingerprint||marker.fingerprint!==context.fingerprint||identity.mindlingId!==context.id||cert.manifest.mindlingId!==context.id)throw Error('P2P identity mismatch');
  assertNetworkCertificateScope(cert.manifest,scope);
  const createdAt=Date.now(),payload={room,session,kind,sender:context.fingerprint,recipient,createdAt,expiresAt:createdAt+ttlFor(kind),sdp};
  const bytes=canonical(payload,createdAt,scope),key=await crypto.subtle.importKey('jwk',identity.privateKey,P256,false,['sign']);
  const classical=base64url(new Uint8Array(await crypto.subtle.sign(ECDSA_SHA256,key,bytes)));
  const postQuantum=base64url(await signSealedPostQuantum(bytes,record.envelope,cert.manifest,guard));
  await guard();
  return {payload,certificate:record.certificate,signatures:{classical,postQuantum}};
 },true);
}
export async function verifyP2P(wire,{room,session,kind,sender,recipient,now=Date.now(),scope='sandbox'}={}){
 if(!wire||Object.keys(wire).sort().join(',')!=='certificate,payload,signatures'||typeof wire.certificate!=='string'||utf8(JSON.stringify(wire)).length>MAX_SIGNAL_BYTES||Object.keys(wire.signatures||{}).sort().join(',')!=='classical,postQuantum')throw Error('Invalid P2P envelope');
 const p=wire.payload,bytes=canonical(p,now,scope);
 if(room!==undefined&&p.room!==room||session!==undefined&&p.session!==session||kind!==undefined&&p.kind!==kind||sender!==undefined&&p.sender!==sender||recipient!==undefined&&p.recipient!==recipient)throw Error('P2P session mismatch');
 const cert=await verifyQdnaCertificate(wire.certificate);
 if(!cert.valid||cert.manifest.qdnaFingerprint!==p.sender)throw Error('Invalid P2P identity');
 assertNetworkCertificateScope(cert.manifest,scope);
 const key=await crypto.subtle.importKey('jwk',cert.manifest.keys.classical,P256,false,['verify']);
 if(!await crypto.subtle.verify(ECDSA_SHA256,key,decodeBytes(wire.signatures.classical,64),bytes)||!await verifyPostQuantumAsync(decodeBytes(wire.signatures.postQuantum,3309),bytes,decodeBytes(cert.manifest.keys.postQuantum,1952)))throw Error('Invalid P2P signatures');
 return {...p,mindlingId:cert.manifest.mindlingId};
}
