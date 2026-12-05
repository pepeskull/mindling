// Plan only transitions from authoritative, previously verified snapshots.
export function planMemorySeals(before, after, seals, snapshot, legacyLimit=8) {
  const prior=new Map(before.map(m=>[m.id,m]));
  const latest=new Map();
  for(const seal of seals) {
    const id=seal.payload.memoryId;
    if(!latest.has(id)||latest.get(id).payload.sequence<seal.payload.sequence)latest.set(id,seal);
  }
  const seen=new Set(), planned=[];
  let legacy=0;
  for(const memory of after) {
    if(!memory||typeof memory.id!=='string'||seen.has(memory.id))throw Error('Invalid or duplicate canonical memory ID.');
    seen.add(memory.id);
    let current,previous;
    try{current=snapshot(memory);previous=prior.has(memory.id)?snapshot(prior.get(memory.id)):null;}catch{continue;}
    const seal=latest.get(memory.id);
    if(seal) {
      // Only a reducer transition from the exact last signed bytes is a revision.
      if(previous===seal.snapshot&&current!==previous)planned.push({memory,classification:'revised'});
    }else if(previous===null)planned.push({memory,classification:'created'});
    else if(legacy<legacyLimit){planned.push({memory,classification:'legacy'});legacy++;}
  }
  return planned;
}
