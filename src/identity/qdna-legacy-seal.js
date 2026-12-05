// Read-only Legacy verification. No signing or key-unsealing functions are invoked.
import {verifyQdnaCertificate} from './qdna-certificate.js';
import {verifyMemoryLedger,memorySnapshot} from './qdna-memory-seal.js';
import {verifyDevelopmentLedger} from './qdna-development-seal.js';
import {verifyTimeline} from './qdna-timeline.js';
import {lifecycleLock} from './qdna-lifecycle.js';
import {compareArchivedMemories,legacyOutcome} from './qdna-legacy-plan.js';
const headMatches=(expected,actual)=>expected===null?!actual:!!actual&&expected.hash===actual.hash&&expected.count===actual.count&&expected.fingerprint===actual.fingerprint;
export function inspectLegacySeal(db,id){
  return lifecycleLock(async()=>{
    const archived=await db.readLegacyPublicRecord(id);
    if(!archived||archived.life?.lifeState!=='DECEASED')throw Error('No deceased archive is available.');
    const {certificate,fingerprint,marker,memories,archiveHeads}=archived;
    const result={identity:'unavailable',memory:{state:'unavailable',count:Array.isArray(memories)?memories.length:null},development:{state:'unavailable'},timeline:'unavailable',anchorMismatch:false};
    if(!certificate&&!marker&&!fingerprint)return {...result,outcome:'partial'};
    try{
      const cert=await verifyQdnaCertificate(certificate);
      if(!cert.valid||cert.manifest.mindlingId!==id||cert.manifest.qdnaFingerprint!==fingerprint||marker!==fingerprint)throw Error('Identity mismatch.');
      result.identity='verified';
    }catch{return {...result,identity:'failed',outcome:'failed'};}
    const checkHead=(key,head)=>{if(archiveHeads&&Object.prototype.hasOwnProperty.call(archiveHeads,key)&&!headMatches(archiveHeads[key],head))result.anchorMismatch=true;};
    try{
      const ledger=await db.readMemorySealLedger(fingerprint);checkHead('memory',ledger.head);
      const verified=await verifyMemoryLedger(ledger,certificate);
      result.memory={state:'verified',...compareArchivedMemories(memories,verified.seals,memorySnapshot)};
    }catch{result.memory.state='failed';}
    try{
      const ledger=await db.readDevelopmentSealLedger(fingerprint);checkHead('development',ledger.head);
      const verified=await verifyDevelopmentLedger(ledger,certificate);
      result.development={state:verified.baseline?'verified':'unavailable',count:verified.events.length};
    }catch{result.development.state='failed';}
    try{
      const ledger=await db.readQdnaTimeline(fingerprint);checkHead('timeline',ledger.head);
      const verified=await verifyTimeline(ledger);
      if(verified&&(verified.anchor.certificate!==certificate||verified.anchor.mindlingId!==id))throw Error('Timeline identity mismatch.');
      result.timeline=verified?'verified':'unavailable';
    }catch{result.timeline='failed';}
    return {...result,outcome:legacyOutcome(result)};
  });
}
