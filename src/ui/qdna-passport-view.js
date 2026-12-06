import {LivingIdentitySigner} from '../identity/qdna-signing.js';
import {collectPassportProfile,passportProfileBytes,canonicalPassport,verifyPassport,MAX_PASSPORT_BYTES,PASSPORT_PURPOSE} from '../identity/qdna-passport.js';
import {readLocalFile} from './qdna-artifact-tools.js';
import {STAGES} from '../preview/evolution-model.js';

const stageName=stage=>STAGES.find(s=>s.number===stage)?.name||(Number.isInteger(stage)?'Stage '+stage:'—');
const label=value=>String(value).replace(/[_-]/g,' ').replace(/([a-z])([A-Z])/g,'$1 $2').replace(/\b\w/g,c=>c.toUpperCase());
const node=(tag,value,className)=>{const n=document.createElement(tag);if(value!==undefined)n.textContent=String(value);if(className)n.className=className;return n;};
export function bindPassport(panel,db,active,signal){
  const find=s=>panel.querySelector(s),signer=new LivingIdentitySigner(db,active);
  const status=find('[data-passport-status]'),preview=find('[data-passport-preview]'),approve=find('[data-passport-approve]'),reviewButton=find('[data-passport-review]'),importStatus=find('[data-passport-import-status]'),importResult=find('[data-passport-import-result]'),download=find('[data-passport-download]'),back=find('[data-passport-back]');
  const fields=[...panel.querySelectorAll('[data-passport-field]')];
  let revision=0,importRevision=0,review=null,profile=null,busy=false,phase='customize',receipt=null,expiryTimer=null;
  const same=context=>!!context&&active()?.id===context.id&&active()?.fingerprint===context.fingerprint;
  const show=(next,animate=true)=>{
    if(next===phase&&animate)return;
    phase=next;panel.dataset.passportPhase=next;
    for(const step of panel.querySelectorAll('[data-passport-step]')){
      step.hidden=step.dataset.passportStep!==next;
      if(!step.hidden&&animate&&!matchMedia('(prefers-reduced-motion: reduce)').matches&&typeof step.animate==='function'){
        step.animate([{opacity:0,transform:'translateY(7px)'},{opacity:1,transform:'translateY(0)'}],{duration:220,easing:'cubic-bezier(.2,.7,.2,1)'});
      }
    }
  };
  const group=(title,rows,kind='facts')=>{
    const section=node('section',undefined,'passport-data-group'),heading=node('h4',title);section.append(heading);
    const list=node('dl',undefined,kind==='stats'?'passport-stat-grid':'passport-facts');
    for(const [key,value] of rows){const row=node('div');row.append(node('dt',key),node('dd',value));list.append(row);}
    section.append(list);return section;
  };
  const display=(host,p)=>{
    const groups=[group('Core identity',[['Name',p.name],['Species',p.species],['Mindling ID',p.mindlingId],['Neural stage',stageName(p.stage)],['Snapshot',new Date(p.issuedAt).toLocaleString()]])];
    if(p.personality)groups.push(group('Personality',p.personality.length?p.personality.map(([key,value])=>[label(key),value+'%']):[['Traits','None']]));
    if(p.pathways){const section=node('section',undefined,'passport-data-group'),chips=node('div',undefined,'passport-chips');for(const pathway of p.pathways)chips.append(node('span',pathway));if(!p.pathways.length)chips.append(node('span','None'));section.append(node('h4','Pathways'),chips);groups.push(section);}
    if(p.knowledge){
      const k=p.knowledge;
      groups.push(group('Knowledge',[['Neurons',k.neurons],['Synapses',k.synapses],['Canonical memories',k.memories],['Knowledge areas',k.areas],['Specializations',k.specializations]],'stats'));
      groups.push(group('Development & integrity',[['Memory status',label(k.memoryStatus)],['Verified memories',k.verifiedMemories+' of '+k.memories],['Integrity issues',k.integrityIssues],['Development status',label(k.developmentStatus)],['Verified milestones',k.milestones]]));
    }
    host.replaceChildren(...groups);
  };
  const selected=()=>Object.fromEntries(fields.map(field=>[field.dataset.passportField,field.getAttribute('aria-pressed')==='true']));
  const updateCount=()=>{find('[data-passport-count]').textContent=(1+Object.values(selected()).filter(Boolean).length)+' of 4 information groups included';};
  const controls=()=>{
    reviewButton.disabled=busy||!signer.available;
    approve.disabled=busy||!review||!signer.available;
    download.disabled=busy||!receipt||!same(receipt.context);
    back.disabled=busy;
    fields.forEach(field=>field.disabled=busy);
    find('[data-passport-open-verify]').disabled=busy;
  };
  const selectionStatus=()=>{status.dataset.state='idle';status.textContent=signer.available?'':'A verified living identity and browser locks are required.';};
  const cancelReview=()=>{revision++;signer.invalidate();clearTimeout(expiryTimer);expiryTimer=null;review=null;profile=null;preview.replaceChildren();};
  const clearImport=()=>{importRevision++;importStatus.textContent='';importStatus.dataset.state='idle';importResult.replaceChildren();importResult.hidden=true;find('[data-passport-file]').value='';};
  const reset=()=>{
    cancelReview();clearImport();receipt=null;find('[data-passport-receipt-profile]').replaceChildren();find('[data-passport-receipt-date]').textContent='';
    for(const field of fields)field.setAttribute('aria-pressed','false');
    updateCount();show('customize',false);selectionStatus();controls();
  };
  for(const field of fields)field.addEventListener('click',()=>{
    if(busy||phase!=='customize')return;
    field.setAttribute('aria-pressed',String(field.getAttribute('aria-pressed')!=='true'));
    cancelReview();updateCount();selectionStatus();controls();
  },{signal});
  const edit=()=>{
    if(busy)return;cancelReview();receipt=null;find('[data-passport-receipt-profile]').replaceChildren();show('customize');selectionStatus();controls();reviewButton.focus({preventScroll:true});
  };
  back.addEventListener('click',edit,{signal});find('[data-passport-new]').addEventListener('click',edit,{signal});
  reviewButton.addEventListener('click',async()=>{
    if(busy||phase!=='customize')return;
    cancelReview();const context=active(),token=revision,selection=selected();if(!context)return;
    busy=true;controls();status.dataset.state='idle';status.textContent='Checking saved records…';
    try{
      const data=await collectPassportProfile(db,context,selection);
      if(token!==revision||signal.aborted||!same(context))return;
      const prepared=await signer.prepareContent(passportProfileBytes(data),'document',PASSPORT_PURPOSE);
      if(token!==revision||signal.aborted||!same(context)){signer.invalidate();return;}
      profile=data;review=prepared;display(preview,data);show('review');
      status.textContent='Review and approve within 90 seconds.';
      expiryTimer=setTimeout(()=>{if(revision===token&&review){cancelReview();show('customize');status.dataset.state='warning';status.textContent='Review expired. Create a fresh review.';controls();}},Math.max(0,prepared.expiresAt-Date.now()));
    }catch{if(token===revision){status.dataset.state='warning';status.textContent='Passport review unavailable. Check your identity and try again.';}}
    finally{busy=false;controls();}
  },{signal});
  approve.addEventListener('click',async event=>{
    if(!review||!profile||busy||phase!=='review')return;
    const token=revision,data=profile,prepared=review,context=active();
    review=null;clearTimeout(expiryTimer);busy=true;controls();status.textContent='Signing passport…';
    try{
      const signature=JSON.parse(await signer.approve(prepared,event));
      const text=JSON.stringify(canonicalPassport({format:'mindling-agent-passport',version:1,profile:data,signature}));
      const verified=await verifyPassport(text);
      if(token!==revision||signal.aborted||!same(context))return;
      receipt={text,context,name:data.name};
      display(find('[data-passport-receipt-profile]'),data);
      find('[data-passport-receipt-date]').textContent=new Date(verified.signedAt).toLocaleString();
      preview.replaceChildren();profile=null;status.textContent='';show('receipt');
    }catch{if(token===revision){cancelReview();show('customize');status.dataset.state='warning';status.textContent='Passport was not exported. Review again.';}}
    finally{busy=false;controls();}
  },{signal});
  download.addEventListener('click',()=>{
    if(phase!=='receipt'||!receipt||!same(receipt.context))return;
    const url=URL.createObjectURL(new Blob([receipt.text+'\n'],{type:'application/json'})),link=document.createElement('a');
    link.href=url;link.download=(receipt.name.replace(/[^\p{L}\p{N}_ -]/gu,'').trim().slice(0,64)||'Mindling')+'-passport.json';
    link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  },{signal});
  find('[data-passport-open-verify]').addEventListener('click',()=>{if(busy)return;cancelReview();clearImport();status.textContent='';show('verify');},{signal});
  find('[data-passport-close-verify]').addEventListener('click',()=>{clearImport();show('customize');selectionStatus();controls();},{signal});
  find('[data-passport-file]').addEventListener('change',async event=>{
    const file=event.target.files[0];clearImport();if(!file||phase!=='verify')return;
    const token=importRevision;importStatus.textContent='Verifying passport locally…';
    try{
      const result=await verifyPassport(new TextDecoder('utf-8',{fatal:true}).decode(await readLocalFile(file,MAX_PASSPORT_BYTES)));
      if(token!==importRevision||signal.aborted||phase!=='verify')return;
      display(importResult,result.profile);importResult.hidden=false;importStatus.dataset.state='verified';
      importStatus.textContent='Both signatures valid. Signed profile claims, not live status or independently verified memory records.';
    }catch{if(token===importRevision){importStatus.dataset.state='warning';importStatus.textContent='Passport verification failed.';}}
  },{signal});
  signal.addEventListener('abort',reset,{once:true});
  reset();
  return {reset,update(){controls();if(phase==='customize'&&!busy&&status.dataset.state==='idle')selectionStatus();},updateCard({name,id,stage,verified}){find('[data-passport-name]').textContent=name||'Agent Passport';find('[data-passport-id]').textContent=id||'—';find('[data-passport-stage]').textContent=stageName(stage);find('[data-passport-protection]').textContent=verified?'Quantum Hybrid':'Not verified';find('[data-passport-protection]').dataset.state=verified?'verified':'idle';}};
}
