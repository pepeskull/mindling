import {LivingIdentitySigner} from '../identity/qdna-signing.js';
import {collectPassportProfile,passportProfileBytes,canonicalPassport,verifyPassport,MAX_PASSPORT_BYTES,PASSPORT_PURPOSE} from '../identity/qdna-passport.js';
import {readLocalFile} from './qdna-artifact-tools.js';
import {STAGES} from '../preview/evolution-model.js';

export function bindPassport(panel,db,active,signal){
  const find=s=>panel.querySelector(s),signer=new LivingIdentitySigner(db,active);
  const status=find('[data-passport-status]'),preview=find('[data-passport-preview]'),approve=find('[data-passport-approve]'),reviewButton=find('[data-passport-review]'),importStatus=find('[data-passport-import-status]'),importResult=find('[data-passport-import-result]');
  const fields=[...panel.querySelectorAll('[data-passport-field]')];
  let revision=0,importRevision=0,review=null,profile=null,busy=false;
  const display=(host,p)=>{
    const rows=[['Name',p.name],['Species',p.species],['Mindling ID',p.mindlingId],['Neural stage',STAGES.find(s=>s.number===p.stage)?.name||'Stage '+p.stage],['Snapshot',new Date(p.issuedAt).toLocaleString()]];
    if(p.personality)rows.push(['Personality',p.personality.map(([key,value])=>key+': '+value+'%').join(' · ')||'None']);
    if(p.pathways)rows.push(['Pathways',p.pathways.join(' · ')||'None']);
    if(p.knowledge){const k=p.knowledge;rows.push(['Neurons',k.neurons],['Synapses',k.synapses],['Canonical memories',k.memories],['Knowledge areas',k.areas],['Specializations',k.specializations],['Memory seals',k.memoryStatus==='failed'?'Verification failed':k.verifiedMemories+' of '+k.memories+' verified'],['Memory integrity issues',k.integrityIssues],['Development seals',k.developmentStatus==='verified'?k.milestones+' verified milestones':k.developmentStatus]);}
    host.replaceChildren(...rows.map(([label,value])=>{const row=document.createElement('div'),dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=label;dd.textContent=String(value);row.append(dt,dd);return row;}));
  };
  const controls=()=>{reviewButton.disabled=busy||!signer.available;approve.disabled=busy||!review||!signer.available;fields.forEach(field=>field.disabled=busy);};
  const reset=()=>{revision++;signer.invalidate();review=null;profile=null;preview.replaceChildren();preview.hidden=true;approve.hidden=true;status.textContent=signer.available?'Choose what to share, then review your passport.':'A verified living identity and browser locks are required.';controls();};
  const clearImport=()=>{importRevision++;importStatus.textContent='';importResult.replaceChildren();importResult.hidden=true;find('[data-passport-file]').value='';};
  fields.forEach(field=>field.addEventListener('change',reset,{signal}));
  reviewButton.addEventListener('click',async()=>{
    reset();const context=active(),token=revision;if(!context||busy)return;
    busy=true;controls();status.textContent='Checking saved records…';
    try{
      const data=await collectPassportProfile(db,context,Object.fromEntries(fields.map(field=>[field.dataset.passportField,field.checked])));
      if(token!==revision||signal.aborted||active()?.id!==context.id||active()?.fingerprint!==context.fingerprint)return;
      const prepared=await signer.prepareContent(passportProfileBytes(data),'document',PASSPORT_PURPOSE);
      if(token!==revision||signal.aborted)return;
      profile=data;review=prepared;display(preview,data);preview.hidden=false;approve.hidden=false;
      status.textContent='Review the exact profile and approve within 90 seconds.';
    }catch{if(token===revision)status.textContent='Passport review unavailable. Check your identity and try again.';}
    finally{busy=false;controls();}
  },{signal});
  approve.addEventListener('click',async event=>{
    if(!review||!profile||busy)return;
    const token=revision,data=profile,prepared=review;review=null;busy=true;controls();status.textContent='Signing passport…';
    try{
      const signature=JSON.parse(await signer.approve(prepared,event));
      const text=JSON.stringify(canonicalPassport({format:'mindling-agent-passport',version:1,profile:data,signature}));
      await verifyPassport(text);
      if(token!==revision||signal.aborted||!active())return;
      const url=URL.createObjectURL(new Blob([text+'\n'],{type:'application/json'})),link=document.createElement('a');
      link.href=url;link.download=data.name.replace(/[^\p{L}\p{N}_ -]/gu,'').trim().slice(0,64)||'Mindling';link.download+='-passport.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
      status.textContent='Passport signed with both keys. Download started.';approve.hidden=true;
    }catch{if(token===revision){status.textContent='Passport was not exported. Review again.';approve.hidden=true;}}
    finally{busy=false;controls();}
  },{signal});
  find('[data-passport-file]').addEventListener('change',async event=>{
    const file=event.target.files[0];clearImport();if(!file)return;
    const token=importRevision;importStatus.textContent='Verifying passport locally…';
    try{
      const result=await verifyPassport(new TextDecoder('utf-8',{fatal:true}).decode(await readLocalFile(file,MAX_PASSPORT_BYTES)));
      if(token!==importRevision||signal.aborted)return;
      display(importResult,result.profile);importResult.hidden=false;
      importStatus.textContent='Both signatures valid. Signed profile claims, not live status or independently verified memory records.';
    }catch{if(token===importRevision)importStatus.textContent='Passport verification failed.';}
  },{signal});
  signal.addEventListener('abort',()=>{reset();clearImport();},{once:true});
  return {reset(){reset();clearImport();},update(){controls();if(!review&&!busy&&preview.hidden)status.textContent=signer.available?'Choose what to share, then review your passport.':'A verified living identity and browser locks are required.';}};
}
