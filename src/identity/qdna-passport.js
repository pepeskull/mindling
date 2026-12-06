// Public, explicitly approved snapshot. The existing Quantum Signature signs its exact bytes.
import {verifyQdnaCertificate} from './qdna-certificate.js';
import {utf8} from './qdna-crypto.js';
import {lifecycleLock} from './qdna-lifecycle.js';
import {verifyMemoryLedger,memorySnapshot} from './qdna-memory-seal.js';
import {verifyDevelopmentLedger} from './qdna-development-seal.js';
import {compareArchivedMemories} from './qdna-legacy-plan.js';
import {developmentData} from '../development/development-data.js';
import {observeDevelopment} from './qdna-development-seal.js';
import {eligibleMemoryProofs,MAX_PORTABLE_MEMORIES,MAX_PORTABLE_BYTES} from './qdna-portable-memory.js';
export {MAX_PORTABLE_MEMORIES} from './qdna-portable-memory.js';
import {canonicalPassportProfile} from './qdna-passport-format.js';
export {canonicalPassportProfile,passportProfileBytes,canonicalPassport,verifyPassport,parsePassport,MAX_PASSPORT_BYTES,PASSPORT_PURPOSE} from './qdna-passport-format.js';
export async function listPassportMemories(db,context){
  return lifecycleLock(async()=>{
    await db.assertQdnaLive(context.id,context.fingerprint);
    const {record,marker}=await db.readQdna(context.id);
    const cert=await verifyQdnaCertificate(record?.certificate);
    if(!cert.valid||cert.manifest.mindlingId!==context.id||cert.manifest.qdnaFingerprint!==context.fingerprint||record.fingerprint!==context.fingerprint||marker?.fingerprint!==context.fingerprint)throw Error('Verified identity required.');
    const mind=(await db.get('gameplay','primary'))?.state?.mind;
    if(mind?.id!==context.id||mind.life.lifeState!=='ALIVE')throw Error('Living identity required.');
    const ledger=await verifyMemoryLedger(await db.readMemorySealLedger(context.fingerprint),record.certificate);
    const options=eligibleMemoryProofs(mind.memories,ledger).map(({id,hash,title,legacy,seal})=>({id,hash,title,legacy,bytes:utf8(seal.snapshot).length}));
    await db.assertQdnaLive(context.id,context.fingerprint);
    return options.filter(option=>option.bytes<=MAX_PORTABLE_BYTES);
  },true);
}
export async function collectPassportProfile(db,context,selection){
  return lifecycleLock(async()=>{
    await db.assertQdnaLive(context.id,context.fingerprint);
    const {record,marker}=await db.readQdna(context.id);
    const cert=await verifyQdnaCertificate(record?.certificate);
    if(!cert.valid||cert.manifest.mindlingId!==context.id||cert.manifest.qdnaFingerprint!==context.fingerprint||record.fingerprint!==context.fingerprint||marker?.fingerprint!==context.fingerprint)throw Error('Verified identity required.');
    const mind=(await db.get('gameplay','primary'))?.state?.mind;
    if(mind?.id!==context.id||mind.life.lifeState!=='ALIVE')throw Error('A living identity is required.');
    const profile={version:1,species:'Mindling',mindlingId:context.id,fingerprint:context.fingerprint,name:mind.name,issuedAt:Date.now(),stage:mind.stage};
    if(selection.personality)profile.personality=Object.entries(mind.traits||{}).sort(([a],[b])=>a.localeCompare(b)).map(([key,value])=>[key,Math.round(value*100)]);
    if(selection.pathways)profile.pathways=[...new Set(mind.pathways||[])];
    if(selection.knowledge){
      const development=developmentData(mind),observation=observeDevelopment(mind);
      let verifiedMemories=0,integrityIssues=0,memoryStatus='unavailable',developmentStatus='unavailable',milestones=0;
      try{
        const ledger=await verifyMemoryLedger(await db.readMemorySealLedger(context.fingerprint),record.certificate);
        const summary=compareArchivedMemories(mind.memories,ledger.seals,memorySnapshot);
        verifiedMemories=summary.verified;integrityIssues=summary.issues;
        memoryStatus=summary.issues?'partial':summary.unsealed||!summary.count?'partial':'verified';
      }catch{memoryStatus='failed';}
      try{
        const ledger=await verifyDevelopmentLedger(await db.readDevelopmentSealLedger(context.fingerprint),record.certificate);
        if(ledger.baseline){developmentStatus='verified';milestones=ledger.events.length;}
      }catch{developmentStatus='failed';}
      profile.knowledge={neurons:development.neuronCount,synapses:development.synapseCount,memories:mind.memories.length,areas:development.areaCount,specializations:observation.specializations.length,verifiedMemories,integrityIssues,memoryStatus,developmentStatus,milestones};
    }
    if(selection.memoryProofs){
      const picks=selection.memoryProofs;
      if(!Array.isArray(picks)||!picks.length||picks.length>MAX_PORTABLE_MEMORIES||new Set(picks.map(p=>p.id)).size!==picks.length)throw Error('Choose individual verified memories.');
      const ledger=await verifyMemoryLedger(await db.readMemorySealLedger(context.fingerprint),record.certificate);
      const eligible=new Map(eligibleMemoryProofs(mind.memories,ledger).map(item=>[item.id,item]));
      profile.memoryProofs=picks.map(p=>{const item=eligible.get(p.id);if(!item||item.hash!==p.hash)throw Error('A selected memory changed. Refresh your selection.');return item.seal;});
    }
    await db.assertQdnaLive(context.id,context.fingerprint);
    return canonicalPassportProfile(profile);
  },true);
}
