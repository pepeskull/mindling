import {parseCanonical,canonicalArtifact,verifyContent,FINGERPRINT} from './qdna-envelope.js';
import {utf8} from './qdna-crypto.js';
import {canonicalMemoryProofs,verifyPortableMemories} from './qdna-portable-memory.js';
export const PASSPORT_PURPOSE='Quantum Agent Passport v1';
export const MAX_PASSPORT_BYTES=2*1024*1024;
const count=v=>{if(!Number.isSafeInteger(v)||v<0)throw Error('Invalid passport count.');return v;};
const str=(v,max=160)=>{if(typeof v!=='string'||!v.trim()||v.length>max||/[\u0000-\u001f\u007f]/.test(v))throw Error('Invalid passport text.');return v;};
const strings=v=>{if(!Array.isArray(v)||v.length>128)throw Error('Invalid passport list.');return v.map(x=>str(x));};
const state=v=>{if(!['verified','partial','unavailable','failed'].includes(v))throw Error('Invalid passport status.');return v;};
export function canonicalPassportProfile(p){
  if(p?.version!==1||p.species!=='Mindling'||!FINGERPRINT.test(p.fingerprint)||!Number.isSafeInteger(p.issuedAt)||p.issuedAt<0||p.issuedAt>8640000000000000||!Number.isInteger(p.stage)||p.stage<1||p.stage>7)throw Error('Invalid passport profile.');
  const result={version:1,species:'Mindling',mindlingId:str(p.mindlingId),fingerprint:p.fingerprint,name:str(p.name),issuedAt:p.issuedAt,stage:p.stage};
  if(Object.hasOwn(p,'personality')){
    if(!Array.isArray(p.personality)||p.personality.length>32)throw Error('Invalid personality.');
    result.personality=p.personality.map(pair=>{if(!Array.isArray(pair)||pair.length!==2||!Number.isFinite(pair[1])||pair[1]<0||pair[1]>100)throw Error('Invalid personality.');return [str(pair[0]),pair[1]];});
  }
  if(Object.hasOwn(p,'pathways'))result.pathways=strings(p.pathways);
  if(Object.hasOwn(p,'knowledge')){
    const k=p.knowledge, memoryStatus=state(k.memoryStatus), developmentStatus=state(k.developmentStatus);
    const total=count(k.memories),verified=count(k.verifiedMemories),issues=count(k.integrityIssues);
    if(verified>total||memoryStatus==='verified'&&(verified!==total||issues!==0)||memoryStatus!=='verified'&&memoryStatus!=='partial'&&verified!==0)throw Error('Invalid memory summary.');
    result.knowledge={neurons:count(k.neurons),synapses:count(k.synapses),memories:total,areas:count(k.areas),specializations:count(k.specializations),verifiedMemories:verified,integrityIssues:issues,memoryStatus,developmentStatus,milestones:count(k.milestones)};
    if(developmentStatus!=='verified'&&result.knowledge.milestones!==0)throw Error('Invalid development summary.');
  }
  if(Object.hasOwn(p,'memoryProofs'))result.memoryProofs=canonicalMemoryProofs(p.memoryProofs,result);
  return result;
}
export function passportProfileBytes(profile){return utf8(JSON.stringify(canonicalPassportProfile(profile)));}
export function canonicalPassport(value){
  if(value?.format!=='mindling-agent-passport'||value.version!==1)throw Error('Unsupported Agent Passport.');
  const profile=canonicalPassportProfile(value.profile),signature=canonicalArtifact(value.signature);
  if(signature.kind!=='quantum-signature'||signature.payload.purpose!==PASSPORT_PURPOSE||signature.payload.contentType!=='document'||signature.payload.fingerprint!==profile.fingerprint||signature.payload.signedAt<profile.issuedAt)throw Error('Passport signature binding is invalid.');
  return {format:'mindling-agent-passport',version:1,profile,signature};
}
export function parsePassport(text){return parseCanonical(text,canonicalPassport,MAX_PASSPORT_BYTES);}
export async function verifyPassport(text){
  const passport=parsePassport(text);
  const verified=await verifyContent(passport.signature,passportProfileBytes(passport.profile));
  if(verified.manifest.mindlingId!==passport.profile.mindlingId||verified.manifest.qdnaFingerprint!==passport.profile.fingerprint)throw Error('Passport identity mismatch.');
  const memoryProofCount=await verifyPortableMemories(passport.profile,passport.signature.certificate);
  return {profile:passport.profile,valid:true,signedAt:passport.signature.payload.signedAt,memoryProofCount};
}
