// V4.4 foundation: signed, bounded exchange envelopes. No automatic disclosure.
import {verifyQdnaCertificate} from '../identity/qdna-certificate.js';
import {base64url,decodeBytes,ECDSA_SHA256,P256,sha384,signSealedPostQuantum,utf8,verifyPostQuantumAsync} from '../identity/qdna-crypto.js';
import {canonicalNetworkHeader,networkSigningInput,parseNetworkHeader,assertNetworkCertificateScope} from './agent-network-protocol.js';
import {canonicalMemoryProof,verifyPortableMemories} from '../identity/qdna-portable-memory.js';
import {DISCOVERY_PATHWAYS} from './agent-presence.js';

export const EXCHANGE_MAX_BYTES=65536;
const HEX96=/^[a-f0-9]{96}$/;
const HEX32=/^[a-f0-9]{32}$/;
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
const scopeValid=s=>['production','sandbox','pilot'].includes(s);
function canonicalProfile(kind,p,manifest,now){
 if(!p||!scopeValid(p.scope)||!DISCOVERY_PATHWAYS.includes(p.topic))throw Error('Invalid exchange scope or topic');
 let result;
 if(kind==='memory-offer'){
   const proof=canonicalMemoryProof(p.proof,{fingerprint:manifest.qdnaFingerprint,mindlingId:manifest.mindlingId,issuedAt:now});
   result={scope:p.scope,topic:p.topic,proof};
 }else if(kind==='memory-query'){
   result={scope:p.scope,topic:p.topic};
 }else if(kind==='memory-receipt'){
   if(typeof p.offerId!=='string'||!HEX32.test(p.offerId)||typeof p.proofHash!=='string'||!HEX96.test(p.proofHash)||!['accepted','rejected','deferred','duplicate'].includes(p.decision))throw Error('Invalid receipt');
   result={scope:p.scope,topic:p.topic,offerId:p.offerId,proofHash:p.proofHash,decision:p.decision};
 }else throw Error('Invalid exchange kind');
 if(JSON.stringify(p)!==JSON.stringify(result))throw Error('Noncanonical exchange profile');
 return result;
}
export async function signExchange({identity,record,recipient,kind,profile,guard,now=Date.now()}){
 await guard();
 const cert=await verifyQdnaCertificate(record.certificate);
 if(!cert.valid||cert.manifest.mindlingId!==identity.mindlingId||cert.manifest.qdnaFingerprint!==record.fingerprint)throw Error('Exchange identity mismatch');
 assertNetworkCertificateScope(cert.manifest,profile.scope);
 const canonical=canonicalProfile(kind,profile,cert.manifest,now);
 if(kind==='memory-offer')await verifyPortableMemories({memoryProofs:[canonical.proof]},record.certificate);
 const header=canonicalNetworkHeader({version:1,kind,id:hex(crypto.getRandomValues(new Uint8Array(16))),sender:record.fingerprint,recipient,createdAt:now,expiresAt:now+300000,payloadDigest:await sha384(JSON.stringify(canonical))},now);
 const bytes=utf8(networkSigningInput(JSON.parse(header),now,canonical.scope));
 await guard();
 const key=await crypto.subtle.importKey('jwk',identity.privateKey,P256,false,['sign']);
 const classical=base64url(new Uint8Array(await crypto.subtle.sign(ECDSA_SHA256,key,bytes)));
 const postQuantum=base64url(await signSealedPostQuantum(bytes,record.envelope,cert.manifest,guard));
 await guard();
 const wire={header,profile:canonical,certificate:record.certificate,signatures:{classical,postQuantum}};
 if(utf8(JSON.stringify(wire)).length>EXCHANGE_MAX_BYTES)throw Error('Exchange exceeds size limit');
 return wire;
}
export async function verifyExchange(wire,{scope,recipient,now=Date.now()}={}){
 if(!scopeValid(scope)||!wire||Object.keys(wire).sort().join(',')!=='certificate,header,profile,signatures'||typeof wire.certificate!=='string'||utf8(JSON.stringify(wire)).length>EXCHANGE_MAX_BYTES||Object.keys(wire.signatures||{}).sort().join(',')!=='classical,postQuantum')throw Error('Invalid exchange envelope');
 const h=parseNetworkHeader(wire.header,now),cert=await verifyQdnaCertificate(wire.certificate);
 if(!cert.valid||cert.manifest.qdnaFingerprint!==h.sender||recipient!==undefined&&h.recipient!==recipient)throw Error('Exchange identity or recipient mismatch');
 assertNetworkCertificateScope(cert.manifest,scope);
 const profile=canonicalProfile(h.kind,wire.profile,cert.manifest,h.createdAt);
 if(profile.scope!==scope||await sha384(JSON.stringify(profile))!==h.payloadDigest)throw Error('Exchange scope or digest mismatch');
 const bytes=utf8(networkSigningInput(h,now,scope)),key=await crypto.subtle.importKey('jwk',cert.manifest.keys.classical,P256,false,['verify']);
 if(!await crypto.subtle.verify(ECDSA_SHA256,key,decodeBytes(wire.signatures.classical,64),bytes)||!await verifyPostQuantumAsync(decodeBytes(wire.signatures.postQuantum,3309),bytes,decodeBytes(cert.manifest.keys.postQuantum,1952)))throw Error('Invalid exchange signatures');
 if(h.kind==='memory-offer')await verifyPortableMemories({memoryProofs:[profile.proof]},wire.certificate);
 return Object.freeze({...h,profile,mindlingId:cert.manifest.mindlingId});
}
