// Portable proofs reuse the existing signed snapshot, never re-sign or redact it.
import {verifyMemorySeal,memorySnapshot,memorySealId} from './qdna-memory-seal.js';
import {decodeBytes,utf8} from './qdna-crypto.js';
const HASH=/^[a-f0-9]{96}$/;
export const MAX_PORTABLE_MEMORIES=10;
export const MAX_PORTABLE_BYTES=1024*1024;
const hash=v=>typeof v==='string'&&HASH.test(v);
export function canonicalMemoryProof(record,profile){
  const p=record?.payload;
  if(!p||p.version!==1||p.kind!=='memory-seal'||p.fingerprint!==profile.fingerprint||p.mindlingId!==profile.mindlingId||
    typeof p.memoryId!=='string'||!p.memoryId.trim()||!Number.isSafeInteger(p.sequence)||p.sequence<1||
    !['legacy','created','revised'].includes(p.classification)||!hash(p.previous)||!hash(p.contentDigest)||
    !Number.isSafeInteger(p.signedAt)||p.signedAt<0||p.signedAt>profile.issuedAt||!hash(record.hash)||
    typeof record.snapshot!=='string'||utf8(record.snapshot).length>MAX_PORTABLE_BYTES)throw Error('Invalid portable memory seal.');
  const payload={version:1,kind:'memory-seal',fingerprint:p.fingerprint,mindlingId:p.mindlingId,memoryId:p.memoryId,sequence:p.sequence,classification:p.classification,previous:p.previous,contentDigest:p.contentDigest,signedAt:p.signedAt};
  const snapshot=JSON.parse(record.snapshot);
  if(!Array.isArray(snapshot)||snapshot.length!==3||snapshot[0]!==1||snapshot[1]!==p.memoryId||snapshot[2]?.id!==p.memoryId||memorySnapshot(snapshot[2])!==record.snapshot)throw Error('Invalid portable memory snapshot.');
  const {classical,postQuantum}=record.signatures||{};decodeBytes(classical,64);decodeBytes(postQuantum,3309);
  return {payload,snapshot:record.snapshot,signatures:{classical,postQuantum},hash:record.hash};
}
export function canonicalMemoryProofs(records,profile){
  if(!Array.isArray(records)||!records.length||records.length>MAX_PORTABLE_MEMORIES)throw Error('Select up to 10 verified memories.');
  const seen=new Set(),proofs=records.map(record=>{const proof=canonicalMemoryProof(record,profile);if(seen.has(proof.payload.memoryId))throw Error('Duplicate memory proof.');seen.add(proof.payload.memoryId);return proof;});
  if(utf8(JSON.stringify(proofs)).length>MAX_PORTABLE_BYTES)throw Error('Selected memory records exceed 1 MiB.');
  return proofs;
}
export async function verifyPortableMemories(profile,certificate){
  const proofs=profile.memoryProofs||[];
  for(const proof of proofs){
    const p=proof.payload;
    await verifyMemorySeal({...proof,id:memorySealId(p.fingerprint,p.sequence),fingerprint:p.fingerprint,kind:'memory-seal',certificate});
  }
  return proofs.length;
}
export function eligibleMemoryProofs(memories,ledger){
  const latest=new Map(),origins=new Map();
  for(const seal of ledger.seals){const id=seal.payload.memoryId;if(!origins.has(id))origins.set(id,seal.payload.classification);latest.set(id,seal);}
  const counts=new Map();for(const m of memories)counts.set(m.id,(counts.get(m.id)||0)+1);
  const result=[];
  for(const m of memories){
    const seal=latest.get(m.id);
    if(!seal||counts.get(m.id)!==1)continue;
    try{if(memorySnapshot(m)!==seal.snapshot)continue;}catch{continue;}
    const title=[m.topic,m.concept,m.category].find(v=>typeof v==='string'&&v.trim())||'Canonical memory';
    result.push({id:m.id,hash:seal.hash,title:title.slice(0,160),legacy:origins.get(m.id)==='legacy',seal});
  }
  return result;
}
