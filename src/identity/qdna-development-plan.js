// Only persisted gameplay transitions qualify; no preview or reconstructed history.
export const MEMORY_MILESTONES=Object.freeze([1,10,25,50,100,250,500,1000]);
export const NEURAL_MILESTONES=Object.freeze([10,25,50,100,250,500,1000]);
const ids=items=>new Set((Array.isArray(items)?items:[]).filter(x=>typeof x?.id==='string'&&x.id).map(x=>x.id)).size;
export function developmentSnapshot(mind,specializations=[]){
  if(!mind||!Number.isInteger(mind.stage)||mind.stage<1||mind.stage>7)throw Error('Invalid saved development stage.');
  return {stage:mind.stage,neurons:ids(mind.nodes),memories:ids(mind.memories),specializations:[...new Set(specializations)].sort()};
}
export function milestoneKeys(snapshot){
  return [...Array.from({length:Math.max(0,snapshot.stage-1)},(_,i)=>'stage:'+(i+2)),
    ...NEURAL_MILESTONES.filter(n=>snapshot.neurons>=n).map(n=>'neurons:'+n),
    ...MEMORY_MILESTONES.filter(n=>snapshot.memories>=n).map(n=>'memories:'+n),
    ...snapshot.specializations.map(id=>'specialization:'+id)].sort();
}
export function planDevelopment(before,after,seen=[]){
  const excluded=new Set([...milestoneKeys(before),...seen]);
  return milestoneKeys(after).filter(key=>!excluded.has(key));
}
export function milestonePresentation(key){
  const cut=key.indexOf(':'),kind=key.slice(0,cut),value=key.slice(cut+1);
  if(kind==='stage')return {title:'Neural Evolution',label:'Stage '+value+' reached'};
  if(kind==='neurons')return {title:'Neural Expansion',label:value+' saved neurons'};
  if(kind==='memories')return {title:value==='1'?'First Canonical Memory':'Knowledge Milestone',label:value+' canonical '+(value==='1'?'memory':'memories')};
  if(kind==='specialization')return {title:'Specialization Achieved',label:'Evidence-based specialization'};
  throw Error('Unknown development milestone.');
}
