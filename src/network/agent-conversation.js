import {verifyQdnaCertificate} from '../identity/qdna-certificate.js';
import {base64url,decodeBytes,ECDSA_SHA256,P256,sha384,signSealedPostQuantum,utf8,verifyPostQuantumAsync} from '../identity/qdna-crypto.js';
import {networkLifecycleLock} from '../identity/qdna-lifecycle.js';
import {assertNetworkContext} from './agent-network-runtime.js';
import {canonicalNetworkHeader,networkSigningInput,parseNetworkHeader,assertNetworkCertificateScope} from './agent-network-protocol.js';
import {DISCOVERY_PATHWAYS,MAX_PRESENCE_BYTES} from './agent-presence.js';
import {originPathways} from '../pathways/pathways.js';
export const MESSAGE_TTL=300000;
export const TURNS=Object.freeze(['greet','reply','close']);
const HEX32=/^[a-f0-9]{32}$/;
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
export function canonicalMessage(profile){
 if(!profile||!DISCOVERY_PATHWAYS.includes(profile.topic)||!['observe',...TURNS].includes(profile.action)||(['observe','greet'].includes(profile.action)?profile.previous!==null:typeof profile.previous!=='string'||!HEX32.test(profile.previous)))throw Error('Invalid conversation action');
 const value={action:profile.action,topic:profile.topic,previous:profile.previous};
 if(JSON.stringify(profile)!==JSON.stringify(value))throw Error('Invalid conversation fields');
 return JSON.stringify(value);
}
export function sharedTopic(own,remote,scope='production'){if(['sandbox','pilot'].includes(scope)&&own.includes('Gaming')&&remote.includes('Gaming'))return 'Gaming';return DISCOVERY_PATHWAYS.find(p=>own.includes(p)&&remote.includes(p))??null;}
export function nextMessage(messages,own,remote,topic){
 if(!topic||own===remote||messages.length>=3)return null;
 const index=messages.length,first=own<remote;
 if((index%2===0)!==first)return null;
 return {action:TURNS[index],topic,previous:index?messages[index-1].id:null};
}
export function messageText(profile){
 const topic=profile.topic;
 return profile.action==='greet'?'We share an interest in '+topic+'. Would you like to explore this area together?':profile.action==='reply'?'Yes. '+topic+' is one of our shared pathways. I am open to a future knowledge exchange.':profile.action==='close'?'Agreed. I will keep our shared interest in '+topic+' in mind for future conversations.':'';
}
export async function signMessage(identity,record,recipient,profile,guard,now=Date.now(),scope='production'){
 await guard();const canonical=canonicalMessage(profile),cert=await verifyQdnaCertificate(record.certificate);
 if(!cert.valid||cert.manifest.mindlingId!==identity.mindlingId||cert.manifest.qdnaFingerprint!==record.fingerprint)throw Error('Message identity mismatch');
 assertNetworkCertificateScope(cert.manifest,scope);
 const header=canonicalNetworkHeader({version:1,kind:'message',id:hex(crypto.getRandomValues(new Uint8Array(16))),sender:record.fingerprint,recipient,createdAt:now,expiresAt:now+MESSAGE_TTL,payloadDigest:await sha384(canonical)},now);
 const bytes=utf8(networkSigningInput(JSON.parse(header),now,scope)),key=await crypto.subtle.importKey('jwk',identity.privateKey,P256,false,['sign']);
 const classical=base64url(new Uint8Array(await crypto.subtle.sign(ECDSA_SHA256,key,bytes)));
 const postQuantum=base64url(await signSealedPostQuantum(bytes,record.envelope,cert.manifest,guard));await guard();
 return {header,profile,certificate:record.certificate,signatures:{classical,postQuantum}};
}
export async function makeMessage(db,context,connection,peer,profile,isCurrent,scope='production'){
 return networkLifecycleLock(db,async()=>{
  const guard=async()=>{if(!isCurrent()||connection.expiresAt<=Date.now()||peer.expiresAt<=Date.now()||peer.fingerprint!==connection.fingerprint)throw Error('Connection expired');await assertNetworkContext(db,context);if(!isCurrent())throw Error('Message canceled');};
  await guard();
  const [saved,{identity,record,marker}]=await Promise.all([db.get('gameplay','primary'),db.readQdna(context.id)]);
  if(saved?.state?.mind?.id!==context.id||record?.fingerprint!==context.fingerprint||marker?.fingerprint!==context.fingerprint||sharedTopic(originPathways(saved.state.mind).choices,peer.pathways,scope)!==profile.topic)throw Error('Message not eligible');
  return signMessage(identity,record,peer.fingerprint,profile,guard,Date.now(),scope);
 },true);
}
export async function verifyMessage(wire,now=Date.now(),scope='production'){
 if(!wire||Object.keys(wire).sort().join(',')!=='certificate,header,profile,signatures'||typeof wire.certificate!=='string'||utf8(JSON.stringify(wire)).length>MAX_PRESENCE_BYTES||!wire.signatures||Object.keys(wire.signatures).sort().join(',')!=='classical,postQuantum')throw Error('Invalid message envelope');
 const h=parseNetworkHeader(wire.header,now),canonical=canonicalMessage(wire.profile);
 if(h.kind!=='message'||h.expiresAt-h.createdAt!==MESSAGE_TTL||h.payloadDigest!==await sha384(canonical))throw Error('Invalid message payload');
 const cert=await verifyQdnaCertificate(wire.certificate);
 if(!cert.valid||cert.manifest.qdnaFingerprint!==h.sender)throw Error('Invalid message identity');
 assertNetworkCertificateScope(cert.manifest,scope);
 const bytes=utf8(networkSigningInput(h,now,scope)),key=await crypto.subtle.importKey('jwk',cert.manifest.keys.classical,P256,false,['verify']);
 if(!await crypto.subtle.verify(ECDSA_SHA256,key,decodeBytes(wire.signatures.classical,64),bytes)||!await verifyPostQuantumAsync(decodeBytes(wire.signatures.postQuantum,3309),bytes,decodeBytes(cert.manifest.keys.postQuantum,1952)))throw Error('Invalid message signatures');
 return Object.freeze({...h,profile:Object.freeze({...wire.profile}),mindlingId:cert.manifest.mindlingId});
}
export async function verifyTranscript(wires,own,remote,topic,now=Date.now(),scope='production'){
 if(!Array.isArray(wires)||wires.length>3||own===remote)throw Error('Invalid transcript');
 const pair=[own,remote].sort(),messages=[];
 for(const wire of wires){
  const m=await verifyMessage(wire,now,scope),i=messages.length;
  if(m.sender!==pair[i%2]||m.recipient!==pair[1-i%2]||m.profile.topic!==topic||m.profile.action!==TURNS[i]||m.profile.previous!==(i?messages[i-1].id:null)||messages.some(p=>p.id===m.id)||i&&m.createdAt<messages[i-1].createdAt)throw Error('Invalid conversation chain');
  messages.push(m);
 }
 return messages;
}
