// V3.5: encrypted active-identity snapshot. No deletion, transfer authority or anti-clone claim.
import {base64url,decodeBytes,utf8,sha384,ECDSA_SHA256,P256,verifyPostQuantum,signPostQuantum,sealPostQuantumKey,withMigrationPostQuantumKey} from './qdna-crypto.js';
import {ml_dsa65} from './vendor/ml-dsa65.js';
import {verifyQdnaCertificate} from './qdna-certificate.js';
import {classicalPublicKey} from './identity.js';
import {lifecycleLock,timelineHeadId} from './qdna-lifecycle.js';
import {verifyTimeline} from './qdna-timeline.js';
import {verifyMemoryLedger,memorySnapshot,memoryHeadId} from './qdna-memory-seal.js';
import {verifyDevelopmentLedger,developmentHeadId} from './qdna-development-seal.js';
import {compareArchivedMemories} from './qdna-legacy-plan.js';
import {advanceGameplay} from '../app/gameplay-state.js';
import {energyAt,energyCapacityForStage} from '../economy/energy.js';

const FORMAT='mindling-encrypted-migration',VERSION=1,ITERATIONS=600000,MAX_PLAIN=32*1024*1024;
export const MAX_MIGRATION_BYTES=46*1024*1024;
const hash=/^[a-f0-9]{96}$/;
const time=n=>Number.isSafeInteger(n)&&n>=0&&n<=8640000000000000;
const fail=message=>{throw Error(message);};
const assert=(condition,message)=>{if(!condition)fail(message);};
const trusted=event=>assert(event instanceof Event&&event.type==='click'&&event.isTrusted,'Explicit approval is required.');
const same=(a,b)=>a?.id===b?.id&&a?.fingerprint===b?.fingerprint;
const safeJSON=text=>JSON.parse(text,(key,value)=>{if(['__proto__','prototype','constructor'].includes(key))fail('Unsupported migration field.');return value;});
function encodeLarge(bytes){let text='';for(let i=0;i<bytes.length;i+=24576)text+=String.fromCharCode(...bytes.subarray(i,i+24576));return btoa(text).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');}
function decodeLarge(text){
  assert(typeof text==='string'&&text.length<=Math.ceil((MAX_PLAIN+16)*4/3)&&/^[A-Za-z0-9_-]+$/.test(text),'Invalid encrypted package.');
  const bytes=Uint8Array.from(atob(text.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
  assert(bytes.length>16&&bytes.length<=MAX_PLAIN+16&&encodeLarge(bytes)===text,'Invalid encrypted package.');
  return bytes;
}
export function checkMigrationPassword(password){
  assert(typeof password==='string'&&password.length>=14&&password.length<=256,'Use a password of 14–256 characters.');
}
async function derive(password,salt){
  checkMigrationPassword(password);
  const bytes=utf8(password);
  try{const material=await crypto.subtle.importKey('raw',bytes,'PBKDF2',false,['deriveKey']);return await crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:ITERATIONS},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);}
  finally{bytes.fill(0);}
}
const aad=(salt,iv)=>utf8(JSON.stringify([FORMAT,VERSION,'PBKDF2-SHA256',ITERATIONS,'AES-256-GCM',salt,iv]));
export async function encryptMigrationText(text,password){
  const bytes=utf8(text);assert(bytes.length>0&&bytes.length<=MAX_PLAIN,'Migration exceeds 32 MiB.');
  try{
    const salt=crypto.getRandomValues(new Uint8Array(32)),iv=crypto.getRandomValues(new Uint8Array(12)),s=base64url(salt),v=base64url(iv),key=await derive(password,salt);
    const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(s,v),tagLength:128},key,bytes);
    return JSON.stringify({format:FORMAT,version:VERSION,kdf:'PBKDF2-SHA256',iterations:ITERATIONS,cipher:'AES-256-GCM',salt:s,iv:v,ciphertext:encodeLarge(new Uint8Array(encrypted))});
  }finally{bytes.fill(0);}
}
export async function decryptMigrationText(text,password){
  assert(typeof text==='string'&&text.length<=MAX_MIGRATION_BYTES,'Migration file is too large.');
  const e=safeJSON(text);
  assert(e?.format===FORMAT&&e.version===VERSION&&e.kdf==='PBKDF2-SHA256'&&e.iterations===ITERATIONS&&e.cipher==='AES-256-GCM','Unsupported migration package.');
  const salt=decodeBytes(e.salt,32),iv=decodeBytes(e.iv,12),ciphertext=decodeLarge(e.ciphertext),key=await derive(password,salt);
  let bytes;
  try{bytes=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:aad(e.salt,e.iv),tagLength:128},key,ciphertext));return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
  catch{fail('Wrong password or damaged migration package.');}
  finally{bytes?.fill(0);}
}
function records(items,label,max=100000){
  assert(Array.isArray(items)&&items.length<=max,label+' records are invalid.');
  const ids=new Set();
  for(const item of items){assert(typeof item?.id==='string'&&item.id.length>0&&item.id.length<=512&&!ids.has(item.id),label+' record ID is invalid or duplicated.');ids.add(item.id);}
}
export function validateMigrationState(state,id,now=Date.now()){
  const m=state?.mind;
  assert(state?.version===1&&Number.isSafeInteger(state.revision)&&state.revision>=0&&time(state.now)&&time(state.origin)&&state.player&&Array.isArray(state.tombstones),'Invalid gameplay state.');
  assert(m?.id===id&&(!m.mindlingId||m.mindlingId===id)&&typeof m.name==='string'&&m.name.trim()&&m.name.length<=40&&Number.isInteger(m.stage)&&m.stage>=1&&m.stage<=7,'Invalid Mindling identity.');
  assert(time(m.createdAt)&&time(m.enteredAt)&&Number.isFinite(m.stageXP)&&m.stageXP>=0&&Number.isFinite(m.lifetimeXP)&&m.lifetimeXP>=0,'Invalid development state.');
  for(const key of ['pathways','milestones','history','processed','areas','activityHistory','stageHistory'])assert(Array.isArray(m[key]),'Missing '+key+' records.');
  records(m.nodes,'Neuron');records(m.synapses,'Synapse');records(m.memories,'Memory',1000);
  for(const memory of m.memories)memorySnapshot(memory);
  assert(m.life?.lifeState==='ALIVE'&&m.life.deathAt==null&&time(m.life.lastAt)&&m.life.care&&typeof m.life.care==='object'&&!state.tombstones.some(t=>t?.id===id),'A deceased identity cannot be restored.');
  for(const key of ['health','nutrition','rest','wellbeing','neuralStability'])assert(Number.isFinite(m.life.attributes?.[key])&&m.life.attributes[key]>=0&&m.life.attributes[key]<=100,'Invalid life state.');
  assert(m.life.attributes.health>0&&m.life.attributes.neuralStability>0&&Number.isFinite(m.life.stimulation),'Invalid living state.');
  assert(!m.paymentPending&&!(m.paymentPendingSessions||[]).length&&!m.energyAuthority,'Resolve outstanding payment sessions before migration.');
  assert(m.energy?.version===2&&m.energy.capacity===energyCapacityForStage(m.stage),'Unsupported saved Energy state.');
  assert(m.energy.bonus===0,'Migration of paid or legacy bonus Energy is not supported in this version.');
  assert(state.now<=now+5*60*1000,'The package clock is ahead of this device. Check both device clocks.');
  energyAt(m.energy,Math.max(state.now,now));
  assert(advanceGameplay(state,now).mind?.life.lifeState==='ALIVE','This saved Mindling is no longer alive at the current time.');
  return m;
}
const messageFor=async data=>utf8('mindling-qdna-private-migration-v1\n'+await sha384(data));
function summary(payload){
  const m=payload.state.mind;
  return {id:m.id,name:m.name,stage:m.stage,memories:m.memories.length,neurons:m.nodes.length,exportedAt:payload.exportedAt,fingerprint:payload.fingerprint};
}
async function verifyPayload(payload,secret){
  assert(payload?.version===1&&time(payload.exportedAt)&&typeof payload.fingerprint==='string'&&hash.test(payload.fingerprint),'Invalid migration snapshot.');
  const cert=await verifyQdnaCertificate(payload.certificate),manifest=cert.manifest;
  assert(cert.valid&&manifest.qdnaFingerprint===payload.fingerprint,'Migration certificate is invalid.');
  const m=validateMigrationState(payload.state,manifest.mindlingId);
  const identity=payload.identity;
  assert(identity?.mindlingId===m.id&&identity.publicKey&&identity.privateKey&&JSON.stringify(classicalPublicKey(identity.publicKey))===JSON.stringify(manifest.keys.classical)&&JSON.stringify(classicalPublicKey(identity.privateKey))===JSON.stringify(manifest.keys.classical),'Classical identity does not match.');
  decodeBytes(identity.privateKey.d,32);
  assert(base64url(ml_dsa65.getPublicKey(secret))===manifest.keys.postQuantum,'Post-quantum key does not match.');
  const check=crypto.getRandomValues(new Uint8Array(32)),privateKey=await crypto.subtle.importKey('jwk',identity.privateKey,P256,false,['sign']),publicKey=await crypto.subtle.importKey('jwk',manifest.keys.classical,P256,false,['verify']);
  assert(await crypto.subtle.verify(ECDSA_SHA256,publicKey,await crypto.subtle.sign(ECDSA_SHA256,privateKey,check),check),'Classical private key does not match.');
  const salt=payload.originSalt===null?null:decodeBytes(payload.originSalt,32);
  assert((salt===null)===(manifest.originDNA.source==='unavailable'),'Origin DNA metadata is invalid.');
  const timeline=payload.timeline,memory=payload.memory,development=payload.development;
  records(timeline?.events,'Timeline');records(memory?.seals,'Memory seal');records(development?.seals,'Development seal');
  const t=await verifyTimeline(timeline);
  assert(t?.anchor.mindlingId===m.id&&t.anchor.certificate===payload.certificate&&t.head.id===timelineHeadId(payload.fingerprint)&&!t.observations.some(e=>e.kind==='neural-legacy'),'Timeline identity mismatch.');
  const verified=await verifyMemoryLedger(memory,payload.certificate),comparison=compareArchivedMemories(m.memories,verified.seals,memorySnapshot);
  assert(!comparison.issues,'Memory integrity issues must be resolved before migration.');
  const d=await verifyDevelopmentLedger(development,payload.certificate);
  assert(!d.baseline||d.revision<=payload.state.revision,'Development history is newer than gameplay.');
  records(payload.journal,'Energy journal');
  assert(payload.journal.every(entry=>entry.mindlingId===m.id),'Unrelated energy records are not allowed.');
  return {manifest,salt,publicKey,summary:summary(payload)};
}
export async function inspectMigration(db,context){
  return lifecycleLock(async()=>{
    await db.assertQdnaLive(context.id,context.fingerprint);
    const state=(await db.get('gameplay','primary'))?.state,m=validateMigrationState(state,context.id);
    return {id:m.id,name:m.name,stage:m.stage,memories:m.memories.length,neurons:m.nodes.length,fingerprint:context.fingerprint};
  },true);
}
export async function exportMigration(db,context,password,event,isCurrent){
  trusted(event);checkMigrationPassword(password);
  const authorize=async()=>{assert(isCurrent()&&context.id&&hash.test(context.fingerprint),'Migration approval changed.');await db.assertQdnaLive(context.id,context.fingerprint);assert(isCurrent(),'Migration approval changed.');};
  return lifecycleLock(async()=>{
    await authorize();
    const {record,marker,identity}=await db.readQdna(context.id);
    const cert=await verifyQdnaCertificate(record?.certificate);
    assert(cert.valid&&cert.manifest.mindlingId===context.id&&record.fingerprint===context.fingerprint&&marker?.fingerprint===context.fingerprint,'Verified local identity required.');
    const state=(await db.get('gameplay','primary'))?.state;
    validateMigrationState(state,context.id);
    const [timeline,memory,development,journal]=await Promise.all([db.readQdnaTimeline(context.fingerprint),db.readMemorySealLedger(context.fingerprint),db.readDevelopmentSealLedger(context.fingerprint),db.getAll('energyJournal')]);
    await authorize();
    return withMigrationPostQuantumKey(record.envelope,cert.manifest,authorize,async secret=>{
      const publicKey=classicalPublicKey(identity.publicKey),privateKey={...classicalPublicKey(identity.privateKey),d:identity.privateKey.d};
      const payload={version:1,exportedAt:Date.now(),fingerprint:context.fingerprint,certificate:record.certificate,identity:{id:'local-identity',mindlingId:context.id,publicKey,privateKey,algorithm:{name:'ECDSA',namedCurve:'P-256',hash:'SHA-256',format:'JWK'},createdAt:identity.createdAt},originSalt:record.originSalt===null?null:base64url(record.originSalt),postQuantumSecret:base64url(secret),state,timeline:{head:timeline.head??null,events:timeline.events},memory:{head:memory.head??null,seals:memory.seals},development:{head:development.head??null,seals:development.seals},journal:journal.filter(e=>e.mindlingId===context.id)};
      const data=JSON.stringify(payload);assert(utf8(data).length<MAX_PLAIN-16000,'Migration exceeds 32 MiB.');
      await verifyPayload(safeJSON(data),secret);await authorize();
      const bytes=await messageFor(data),key=await crypto.subtle.importKey('jwk',privateKey,P256,false,['sign']);
      const classical=base64url(new Uint8Array(await crypto.subtle.sign(ECDSA_SHA256,key,bytes))),postQuantum=base64url(signPostQuantum(bytes,secret));
      assert(await crypto.subtle.verify(ECDSA_SHA256,await crypto.subtle.importKey('jwk',publicKey,P256,false,['verify']),decodeBytes(classical,64),bytes)&&verifyPostQuantum(decodeBytes(postQuantum,3309),bytes,decodeBytes(cert.manifest.keys.postQuantum,1952)),'Migration signature self-check failed.');
      const encrypted=await encryptMigrationText(JSON.stringify({version:1,data,signatures:{classical,postQuantum}}),password);
      await authorize();return {text:encrypted,summary:summary(payload)};
    });
  },true);
}
export async function openMigration(text,password){
  const inner=safeJSON(await decryptMigrationText(text,password));
  assert(inner?.version===1&&typeof inner.data==='string'&&inner.data.length<=MAX_PLAIN,'Invalid migration contents.');
  const p=safeJSON(inner.data),secret=decodeBytes(p.postQuantumSecret,ml_dsa65.lengths.secretKey);
  try{
    const checked=await verifyPayload(p,secret),message=await messageFor(inner.data);
    assert(await crypto.subtle.verify(ECDSA_SHA256,checked.publicKey,decodeBytes(inner.signatures?.classical,64),message)&&verifyPostQuantum(decodeBytes(inner.signatures?.postQuantum,3309),message,decodeBytes(checked.manifest.keys.postQuantum,1952)),'Migration signatures are invalid.');
    const envelope=await sealPostQuantumKey(secret,checked.manifest);
    const publicKey=classicalPublicKey(checked.manifest.keys.classical),identity={id:'local-identity',mindlingId:p.identity.mindlingId,publicKey,privateKey:{...publicKey,d:p.identity.privateKey.d},algorithm:{name:'ECDSA',namedCurve:'P-256',hash:'SHA-256',format:'JWK'},createdAt:p.identity.createdAt};
    return {summary:checked.summary,restore:{state:p.state,identity,record:{id:p.identity.mindlingId,version:1,fingerprint:p.fingerprint,certificate:p.certificate,originSalt:checked.salt,envelope},timeline:p.timeline,memory:p.memory,development:p.development,journal:p.journal}};
  }finally{secret.fill(0);delete p.postQuantumSecret;}
}
export async function importMigration(db,opened,event,isCurrent){
  trusted(event);
  return lifecycleLock(async()=>{
    assert(isCurrent()&&opened?.restore,'Migration review expired.');
    validateMigrationState(opened.restore.state,opened.summary.id);
    return db.restoreMigration(opened.restore,()=>assert(isCurrent(),'Migration review expired.'));
  },true);
}
