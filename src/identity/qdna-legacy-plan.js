// Compare archived bytes against the latest verified seal, not a prior revision.
export function compareArchivedMemories(memories,seals,snapshot){
  if(!Array.isArray(memories)||!Array.isArray(seals))throw Error('Archive is unavailable.');
  const latest=new Map(),records=new Map();
  for(const memory of memories){
    if(typeof memory?.id!=='string'||!memory.id||records.has(memory.id))throw Error('Invalid archived memory records.');
    records.set(memory.id,memory);
  }
  for(const seal of seals){
    const id=seal.payload.memoryId;
    if(!latest.has(id)||latest.get(id).payload.sequence<seal.payload.sequence)latest.set(id,seal);
  }
  let verified=0,unsealed=0,changed=0,missing=0;
  for(const [id,memory] of records){
    const seal=latest.get(id);
    if(!seal){unsealed++;continue;}
    try{if(snapshot(memory)===seal.snapshot)verified++;else changed++;}catch{changed++;}
  }
  for(const id of latest.keys())if(!records.has(id))missing++;
  return {count:records.size,verified,unsealed,changed,missing,issues:changed+missing};
}
export function legacyOutcome({identity,memory,development,timeline,anchorMismatch=false}){
  if(identity==='failed'||memory?.state==='failed'||memory?.issues||development?.state==='failed'||timeline==='failed'||anchorMismatch)return 'failed';
  if(identity!=='verified'||memory?.state!=='verified'||memory.unsealed||development?.state!=='verified'||timeline!=='verified')return 'partial';
  return 'verified';
}
