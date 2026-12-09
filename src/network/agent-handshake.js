import {verifyQdnaCertificate} from '../identity/qdna-certificate.js';
import {base64url,decodeBytes,ECDSA_SHA256,P256,sha384,signSealedPostQuantum,utf8,verifyPostQuantum} from '../identity/qdna-crypto.js';
import {networkLifecycleLock} from '../identity/qdna-lifecycle.js';
import {assertNetworkContext} from './agent-network-runtime.js';
import {canonicalNetworkHeader,networkSigningInput,parseNetworkHeader,assertNetworkCertificateScope} from './agent-network-protocol.js';
import {DISCOVERY_PATHWAYS,MAX_PRESENCE_BYTES} from './agent-presence.js';
import {originPathways} from '../pathways/pathways.js';
export const HANDSHAKE_TTL=150000;
const profile=Object.freeze({intent:'connect'});
const canonical=JSON.stringify(profile);
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
// V4.2 baseline policy: independently select up to three peers with overlapping
// public pathway categories. V4.5 will replace this with richer agency.
export function willingPeers(peers,own,now=Date.now()){
 const interests=DISCOVERY_PATHWAYS.filter(p=>own.includes(p));
 return peers.filter(p=>p.expiresAt>now&&p.pathways.some(x=>interests.includes(x)))
 .sort((a,b)=>b.pathways.filter(x=>interests.includes(x)).length-a.pathways.filter(x=>interests.includes(x)).length||a.fingerprint.localeCompare(b.fingerprint)).slice(0,3);
}
// Restricted to this exact public handshake intent, not arbitrary content.
export async function signHandshake(identity,record,recipient,guard,now=Date.now(),scope='production'){
 await guard();
 const cert=await verifyQdnaCertificate(record.certificate);
 if(!cert.valid||cert.manifest.mindlingId!==identity.mindlingId||cert.manifest.qdnaFingerprint!==record.fingerprint)throw Error('Handshake identity mismatch');
 assertNetworkCertificateScope(cert.manifest,scope);
 const header=canonicalNetworkHeader({version:1,kind:'handshake',id:hex(crypto.getRandomValues(new Uint8Array(16))),sender:record.fingerprint,recipient,createdAt:now,expiresAt:now+HANDSHAKE_TTL,payloadDigest:await sha384(canonical)},now);
 const bytes=utf8(networkSigningInput(JSON.parse(header),now,scope));
 const key=await crypto.subtle.importKey('jwk',identity.privateKey,P256,false,['sign']);
 const classical=base64url(new Uint8Array(await crypto.subtle.sign(ECDSA_SHA256,key,bytes)));
 const postQuantum=base64url(await signSealedPostQuantum(bytes,record.envelope,cert.manifest,guard));
 await guard();return {header,profile,certificate:record.certificate,signatures:{classical,postQuantum}};
}
export async function makeHandshake(db,context,peer,isCurrent,scope='production'){
 return networkLifecycleLock(db,async()=>{
  const guard=async()=>{if(!isCurrent()||peer.expiresAt<=Date.now())throw Error('Handshake context expired');await assertNetworkContext(db,context);if(!isCurrent())throw Error('Handshake context changed');};
  await guard();
  const [saved,{identity,record,marker}]=await Promise.all([db.get('gameplay','primary'),db.readQdna(context.id)]);
  if(saved?.state?.mind?.id!==context.id||record?.fingerprint!==context.fingerprint||marker?.fingerprint!==context.fingerprint||!willingPeers([peer],originPathways(saved.state.mind).choices).length)throw Error('Handshake not eligible');
  return signHandshake(identity,record,peer.fingerprint,guard,Date.now(),scope);
 },true);
}
export async function verifyHandshake(wire,now=Date.now(),scope='production'){
 if(!wire||Object.keys(wire).sort().join(',')!=='certificate,header,profile,signatures'||typeof wire.certificate!=='string'||utf8(JSON.stringify(wire)).length>MAX_PRESENCE_BYTES||JSON.stringify(wire.profile)!==canonical||!wire.signatures||Object.keys(wire.signatures).sort().join(',')!=='classical,postQuantum')throw Error('Invalid handshake envelope');
 const h=parseNetworkHeader(wire.header,now);
 if(h.kind!=='handshake'||h.expiresAt-h.createdAt!==HANDSHAKE_TTL||h.payloadDigest!==await sha384(canonical))throw Error('Invalid handshake intent');
 const cert=await verifyQdnaCertificate(wire.certificate);
 if(!cert.valid||cert.manifest.qdnaFingerprint!==h.sender)throw Error('Invalid handshake identity');
 assertNetworkCertificateScope(cert.manifest,scope);
 const bytes=utf8(networkSigningInput(h,now,scope)),key=await crypto.subtle.importKey('jwk',cert.manifest.keys.classical,P256,false,['verify']);
 if(!await crypto.subtle.verify(ECDSA_SHA256,key,decodeBytes(wire.signatures.classical,64),bytes)||!verifyPostQuantum(decodeBytes(wire.signatures.postQuantum,3309),bytes,decodeBytes(cert.manifest.keys.postQuantum,1952)))throw Error('Invalid handshake signatures');
 return Object.freeze({...h,mindlingId:cert.manifest.mindlingId});
}
export async function mutualConnection(own,remote,peer,now=Date.now(),scope='production'){
 const a=await verifyHandshake(own,now,scope),b=await verifyHandshake(remote,now,scope);
 if(a.sender!==b.recipient||b.sender!==a.recipient||b.sender!==peer.fingerprint||b.mindlingId!==peer.id||peer.expiresAt<=now)throw Error('Handshake is not reciprocal');
 return Object.freeze({id:peer.id,fingerprint:peer.fingerprint,expiresAt:Math.min(a.expiresAt,b.expiresAt,peer.expiresAt)});
}
