// Read-only projections of cryptographically verified memory seals.
export function projectVerifiedMemoryHistory(seals) {
  const histories=new Map(),events=[],legacy=[];
  const text=(v,fallback='')=>typeof v==='string'&&v.trim()?v.trim():fallback;
  const significant=m=>JSON.stringify([m.content,m.topic,m.concept,m.categoryId,m.category,m.source,
    m.correctsMemoryId,m.supersededBy,m.supersededByIds,m.componentMemoryIds,m.parentMemoryId,
    m.valueHistory,m.contradictions,m.parts,m.atomicParts,m.kind,m.verification,m.intelligence?.current]);
  for(const seal of seals) {
    const {memoryId,classification,signedAt,sequence,contentDigest}=seal.payload;
    const memory=JSON.parse(seal.snapshot)[2];
    const title=text(memory.topic,text(memory.concept,text(memory.category,'Canonical memory'))).slice(0,100);
    const origin=text(memory.source,'Not recorded').slice(0,120);
    const history=histories.get(memoryId)||[];
    const revision={number:history.length+1,classification,signedAt,sequence,contentDigest,origin,title,
      content:memory.content,hash:seal.hash,significant:significant(memory)};
    const prior=history.at(-1);
    history.push(revision);histories.set(memoryId,history);
    if(classification==='legacy')legacy.push(revision);
    else if(classification==='created'||(classification==='revised'&&prior&&prior.significant!==revision.significant))
      events.push({title:classification==='created'?'Memory Sealed':'Memory Evolved',at:signedAt,
        label:title+(classification==='revised'?' · Revision '+String(revision.number).padStart(2,'0'):'')+' · Hybrid signed',
        memoryId,sequence});
  }
  if(legacy.length)events.push({title:'Legacy Memories Sealed',at:legacy.reduce((latest,r)=>Math.max(latest,r.signedAt),0),
    label:legacy.length+' existing '+(legacy.length===1?'memory':'memories')+' · Hybrid signed',sequence:legacy.at(-1).sequence});
  for(const history of histories.values())for(const revision of history)delete revision.significant;
  return {histories,events};
}
