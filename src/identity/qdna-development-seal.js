// Local hybrid signatures, isolated from external signing and memory seals.
import {verifyQdnaCertificate} from './qdna-certificate.js';
import {base64url,decodeBytes,ECDSA_SHA256,P256,sha384,signSealedPostQuantum,utf8,verifyPostQuantum} from './qdna-crypto.js';
import {lifecycleLock} from './qdna-lifecycle.js';
import {developmentSnapshot,milestoneKeys,planDevelopment,milestonePresentation} from './qdna-development-plan.js';
import {knowledgeEvidence} from '../pathways/knowledge-evidence.js';
const DOMAIN='mindling-qdna-development-seal-v1';
const HASH=/^[a-f0-9]{96}$/;
export const developmentHeadId=fingerprint=>'qdna-development-head:'+fingerprint;
const recordId=(fingerprint,sequence)=>'qdna-development:'+fingerprint+':'+sequence;
const rootHash=certificate=>sha384(DOMAIN+'-root\n'+certificate);
const bytes=payload=>utf8(DOMAIN+'\n'+JSON.stringify(payload));
const recordHash=record=>sha384(DOMAIN+'-record\n'+JSON.stringify([record.payload,record.signatures]));
export function observeDevelopment(mind){
  const specializations=knowledgeEvidence(mind).specializations.filter(item=>item.ready&&item.evidenceUnits>0).map(item=>item.id);
  return developmentSnapshot(mind,specializations);
}
function checkedSnapshot(value){
  if(!value||!Number.isSafeInteger(value.stage)||value.stage<1||value.stage>7||
    !Number.isSafeInteger(value.neurons)||value.neurons<0||!Number.isSafeInteger(value.memories)||value.memories<0||
    !Array.isArray(value.specializations)||value.specializations.some(x=>typeof x!=='string'||!x||x.length>160)||
    JSON.stringify([...new Set(value.specializations)].sort())!==JSON.stringify(value.specializations))throw Error('Invalid development observation.');
  const result={stage:value.stage,neurons:value.neurons,memories:value.memories,specializations:value.specializations};
  if(JSON.stringify(result)!==JSON.stringify(value))throw Error('Noncanonical development observation.');
  return result;
}
function checkedPayload(p){
  if(!p||p.version!==1||p.kind!=='development-seal'||!HASH.test(p.fingerprint)||typeof p.mindlingId!=='string'||!p.mindlingId||
    !Number.isSafeInteger(p.sequence)||p.sequence<1||!HASH.test(p.previous)||!Number.isSafeInteger(p.signedAt)||p.signedAt<0||
    !Number.isSafeInteger(p.gameplayRevision)||p.gameplayRevision<0||!Array.isArray(p.milestones))throw Error('Invalid development seal.');
  const canonical={version:1,kind:'development-seal',fingerprint:p.fingerprint,mindlingId:p.mindlingId,sequence:p.sequence,previous:p.previous,signedAt:p.signedAt,gameplayRevision:p.gameplayRevision,before:checkedSnapshot(p.before),after:checkedSnapshot(p.after),milestones:p.milestones};
  if(JSON.stringify(canonical)!==JSON.stringify(p))throw Error('Noncanonical development seal.');
  return canonical;
}
export async function verifyDevelopmentLedger({head,seals},certificate){
  if(!Array.isArray(seals))throw Error('Invalid development ledger.');
  const cert=await verifyQdnaCertificate(certificate);
  if(!cert.valid)throw Error('Development identity certificate is invalid.');
  const fingerprint=cert.manifest.qdnaFingerprint;
  let previous=await rootHash(certificate),revision=-1;
  const seen=new Set(),events=[];
  if(!head&&!seals.length)return {hash:previous,count:0,seen:[],events:[],baseline:false};
  if(head?.id!==developmentHeadId(fingerprint)||head.fingerprint!==fingerprint||head.count!==seals.length||!seals.length)throw Error('Invalid development ledger head.');
  const key=await crypto.subtle.importKey('jwk',cert.manifest.keys.classical,P256,false,['verify']);
  const pq=decodeBytes(cert.manifest.keys.postQuantum,1952);
  const ordered=[...seals].sort((a,b)=>a.payload?.sequence-b.payload?.sequence);
  for(const [index,seal] of ordered.entries()){
    const p=checkedPayload(seal.payload);
    if(seal.id!==recordId(fingerprint,index+1)||seal.fingerprint!==fingerprint||p.fingerprint!==fingerprint||p.mindlingId!==cert.manifest.mindlingId||p.sequence!==index+1||p.previous!==previous||p.gameplayRevision<=revision)throw Error('Broken development seal chain.');
    const expected=planDevelopment(p.before,p.after,seen);
    if(JSON.stringify(expected)!==JSON.stringify(p.milestones)||index>0&&!expected.length)throw Error('Invalid or repeated milestone.');
    const data=bytes(p),sig=seal.signatures;
    if(!await crypto.subtle.verify(ECDSA_SHA256,key,decodeBytes(sig?.classical,64),data)||!verifyPostQuantum(decodeBytes(sig?.postQuantum,3309),data,pq)||await recordHash(seal)!==seal.hash)throw Error('Development seal verification failed.');
    // Baseline observations are not historical achievement events.
    for(const id of milestoneKeys(p.before))seen.add(id);
    for(const id of expected){seen.add(id);events.push({...milestonePresentation(id),at:p.signedAt,label:milestonePresentation(id).label+' · Hybrid signed',key:id});}
    previous=seal.hash;revision=p.gameplayRevision;
  }
  if(head.hash!==previous)throw Error('Development ledger head mismatch.');
  return {hash:previous,count:ordered.length,seen:[...seen],events,baseline:true,revision};
}
export async function prepareDevelopmentSeal({identity,record,head,seals,before,after,gameplayRevision,assertAuthorized}){
  const ledger=await verifyDevelopmentLedger({head,seals},record.certificate);
  const milestones=planDevelopment(before,after,ledger.seen);
  if(ledger.baseline&&!milestones.length)return null;
  if(ledger.revision>=gameplayRevision)throw Error('Development revision did not advance.');
  const cert=await verifyQdnaCertificate(record.certificate);
  if(!cert.valid||cert.manifest.mindlingId!==identity.mindlingId||cert.manifest.qdnaFingerprint!==record.fingerprint||!identity.privateKey)throw Error('Development identity unavailable.');
  const payload=checkedPayload({version:1,kind:'development-seal',fingerprint:record.fingerprint,mindlingId:identity.mindlingId,sequence:ledger.count+1,previous:ledger.hash,signedAt:Date.now(),gameplayRevision,before,after,milestones});
  await assertAuthorized();
  const key=await crypto.subtle.importKey('jwk',identity.privateKey,P256,false,['sign']),data=bytes(payload);
  const classical=base64url(new Uint8Array(await crypto.subtle.sign(ECDSA_SHA256,key,data)));
  await assertAuthorized();
  const postQuantum=base64url(await signSealedPostQuantum(data,record.envelope,cert.manifest,assertAuthorized));
  const seal={id:recordId(record.fingerprint,payload.sequence),fingerprint:record.fingerprint,payload,signatures:{classical,postQuantum}};
  seal.hash=await recordHash(seal);
  await verifyDevelopmentLedger({head:{id:developmentHeadId(record.fingerprint),fingerprint:record.fingerprint,count:payload.sequence,hash:seal.hash},seals:[...seals,seal]},record.certificate);
  await assertAuthorized();return seal;
}
export function inspectDevelopmentSeal(db,id){
  return lifecycleLock(async()=>{
    const {record,marker}=await db.readQdna(id);
    if(!record||marker?.fingerprint!==record.fingerprint)throw Error('Development identity unavailable.');
    return verifyDevelopmentLedger(await db.readDevelopmentSealLedger(record.fingerprint),record.certificate);
  });
}
export function readDevelopmentJourney(db,anchor){
  return lifecycleLock(async()=> (await verifyDevelopmentLedger(await db.readDevelopmentSealLedger(anchor.fingerprint),anchor.certificate)).events);
}
