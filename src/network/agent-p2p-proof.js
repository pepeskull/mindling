// Sandbox-only authenticated SDP and channel lease. Both signatures bind
// the exact description, room, random session nonce and intended recipient.
import {verifyQdnaCertificate} from '../identity/qdna-certificate.js';
import {base64url,decodeBytes,ECDSA_SHA256,P256,signSealedPostQuantum,utf8,verifyPostQuantum} from '../identity/qdna-crypto.js';
import {assertNetworkCertificateScope} from './agent-network-protocol.js';
import {assertNetworkContext} from './agent-network-runtime.js';
import {lifecycleLock} from '../identity/qdna-lifecycle.js';
export const ROOM=/^[a-zA-Z0-9_-]{1,48}$/;
const HEX96=/^[a-f0-9]{96}$/,HEX32=/^[a-f0-9]{32}$/;
export const SIGNAL_TTL=120000,LEASE_TTL=150000;
export const MAX_SIGNAL_BYTES=65536;
const DOMAIN='mindling-sandbox-p2p-v1\n';
export const sessionNonce=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
function canonical(p,now){
 if(!p||typeof p.room!=='string'||!ROOM.test(p.room)||typeof p.session!=='string'||!HEX32.test(p.session)||typeof p.sender!=='string'||!HEX96.test(p.sender)||!['offer','answer','auth'].includes(p.kind)||
 (p.kind==='offer'?p.recipient!==null:typeof p.recipient!=='string'||!HEX96.test(p.recipient)||p.recipient===p.sender)||
 !Number.isSafeInteger(p.createdAt)||!Number.isSafeInteger(p.expiresAt)||p.createdAt>now+30000||p.expiresAt<=now||
 p.expiresAt-p.createdAt!==(p.kind==='auth'?LEASE_TTL:SIGNAL_TTL)||
 typeof p.sdp!=='string'||(p.kind==='auth'?p.sdp!=='':!p.sdp.startsWith('v=0')||utf8(p.sdp).length>24576))throw Error('Invalid P2P proof');
 const value={room:p.room,session:p.session,kind:p.kind,sender:p.sender,recipient:p.recipient,createdAt:p.createdAt,expiresAt:p.expiresAt,sdp:p.sdp};
 if(JSON.stringify(p)!==JSON.stringify(value))throw Error('Noncanonical P2P proof');
 return utf8(DOMAIN+JSON.stringify(value));
}
export async function signP2P(db,context,{room,session,kind,recipient=null,sdp=''},active){
 return lifecycleLock(async()=>{
  const guard=async()=>{if(!active())throw Error('P2P canceled');await assertNetworkContext(db,context);if(!active())throw Error('P2P canceled');};
  await guard();
  const {identity,record,marker}=await db.readQdna(context.id);
  const cert=await verifyQdnaCertificate(record.certificate);
  if(!cert.valid||cert.manifest.qdnaFingerprint!==context.fingerprint||record.fingerprint!==context.fingerprint||marker.fingerprint!==context.fingerprint||identity.mindlingId!==context.id||cert.manifest.mindlingId!==context.id)throw Error('P2P identity mismatch');
  assertNetworkCertificateScope(cert.manifest,'sandbox');
  const createdAt=Date.now(),payload={room,session,kind,sender:context.fingerprint,recipient,createdAt,expiresAt:createdAt+(kind==='auth'?LEASE_TTL:SIGNAL_TTL),sdp};
  const bytes=canonical(payload,createdAt),key=await crypto.subtle.importKey('jwk',identity.privateKey,P256,false,['sign']);
  const classical=base64url(new Uint8Array(await crypto.subtle.sign(ECDSA_SHA256,key,bytes)));
  const postQuantum=base64url(await signSealedPostQuantum(bytes,record.envelope,cert.manifest,guard));
  await guard();
  return {payload,certificate:record.certificate,signatures:{classical,postQuantum}};
 },true);
}
export async function verifyP2P(wire,{room,session,kind,sender,recipient,now=Date.now()}={}){
 if(!wire||Object.keys(wire).sort().join(',')!=='certificate,payload,signatures'||typeof wire.certificate!=='string'||utf8(JSON.stringify(wire)).length>MAX_SIGNAL_BYTES||Object.keys(wire.signatures||{}).sort().join(',')!=='classical,postQuantum')throw Error('Invalid P2P envelope');
 const p=wire.payload,bytes=canonical(p,now);
 if(room!==undefined&&p.room!==room||session!==undefined&&p.session!==session||kind!==undefined&&p.kind!==kind||sender!==undefined&&p.sender!==sender||recipient!==undefined&&p.recipient!==recipient)throw Error('P2P session mismatch');
 const cert=await verifyQdnaCertificate(wire.certificate);
 if(!cert.valid||cert.manifest.qdnaFingerprint!==p.sender)throw Error('Invalid P2P identity');
 assertNetworkCertificateScope(cert.manifest,'sandbox');
 const key=await crypto.subtle.importKey('jwk',cert.manifest.keys.classical,P256,false,['verify']);
 if(!await crypto.subtle.verify(ECDSA_SHA256,key,decodeBytes(wire.signatures.classical,64),bytes)||!verifyPostQuantum(decodeBytes(wire.signatures.postQuantum,3309),bytes,decodeBytes(cert.manifest.keys.postQuantum,1952)))throw Error('Invalid P2P signatures');
 return {...p,mindlingId:cert.manifest.mindlingId};
}
