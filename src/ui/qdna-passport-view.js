import {LivingIdentitySigner} from '../identity/qdna-signing.js';
import {collectPassportProfile,passportProfileBytes,canonicalPassport,verifyPassport,MAX_PASSPORT_BYTES,PASSPORT_PURPOSE,listPassportMemories,MAX_PORTABLE_MEMORIES} from '../identity/qdna-passport.js';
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
  let memoryRevision=0,memoryLoading=false,memoryOptions=[],memoryPicks=new Map();
  const picker=find('[data-passport-memory-picker]'),memoryList=find('[data-passport-memory-list]'),memoryStatus=find('[data-passport-memory-status]'),consent=find('[data-passport-memory-consent]'),ack=find('[data-passport-memory-ack]');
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
    if(p.memoryProofs?.length){
      const section=node('section',undefined,'passport-data-group');section.append(node('h4','Verified Memories ('+p.memoryProofs.length+')'));
      for(const proof of p.memoryProofs){
        const m=JSON.parse(proof.snapshot)[2],title=[m.topic,m.concept,m.category].find(v=>typeof v==='string'&&v.trim())||'Canonical memory';
        const row=node('div',undefined,'passport-memory-proof-row');row.append(node('strong',title.slice(0,160)),node('small','Both seal signatures valid · '+(proof.payload.classification==='legacy'?'Legacy seal':proof.payload.classification==='revised'?'Signed revision':'Created seal')));section.append(row);
      }
      section.append(node('p','Selected snapshots only. No proof of factual accuracy, complete history or current revision.','qdna-note'));groups.push(section);
    }
    host.replaceChildren(...groups);
  };
  const selected=()=>Object.fromEntries(fields.map(field=>[field.dataset.passportField,field.getAttribute('aria-pressed')==='true']));
  const updateCount=()=>{const s=selected();find('[data-passport-count]').textContent=(1+Object.entries(s).filter(([key,v])=>v&&(key!=='memoryProofs'||memoryPicks.size)).length)+' of 5 information groups included';};
  const clearMemories=()=>{memoryRevision++;memoryLoading=false;memoryPicks.clear();memoryOptions=[];memoryList.replaceChildren();memoryStatus.textContent='';picker.hidden=true;};
  const renderMemories=()=>{
    memoryList.replaceChildren(...memoryOptions.map(item=>{
      const button=node('button',undefined,'passport-option passport-memory-choice');button.type='button';button.setAttribute('aria-pressed',String(memoryPicks.has(item.id)));
      button.dataset.seal=item.legacy?'legacy':'quantum';
      const copy=node('span',undefined,'passport-option-copy'),seal=node('small');
      seal.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3 4 6v6c0 5 4 8 8 10 4-2 8-5 8-10V6l-8-3Z M8 12l3 3 5-6"/></svg>';
      seal.append(document.createTextNode(item.legacy?'Legacy sealed':'Quantum sealed'));copy.append(node('strong',item.title),seal);
      const mark=node('span',undefined,'passport-option-mark');mark.innerHTML='<span class="passport-unchecked"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18"/></svg></span><span class="passport-checked"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12l4 4L19 6"/></svg></span>';
      button.append(copy,mark);button.addEventListener('click',()=>{if(busy||memoryLoading)return;if(memoryPicks.has(item.id))memoryPicks.delete(item.id);else if(memoryPicks.size<MAX_PORTABLE_MEMORIES)memoryPicks.set(item.id,{id:item.id,hash:item.hash});else return;button.setAttribute('aria-pressed',String(memoryPicks.has(item.id)));cancelReview();memoryStatus.textContent=memoryPicks.size+' selected · Up to '+MAX_PORTABLE_MEMORIES;updateCount();controls();},{signal});return button;
    }));
    memoryStatus.textContent=memoryOptions.length?memoryPicks.size+' selected · Up to '+MAX_PORTABLE_MEMORIES:'No currently verified memories available.';
  };
  const loadMemories=async()=>{
    clearMemories();picker.hidden=false;const context=active(),token=memoryRevision;memoryLoading=true;memoryStatus.textContent='Checking memory seals…';updateCount();controls();
    try{if(!context)throw Error();const options=await listPassportMemories(db,context);if(token!==memoryRevision||!same(context)||signal.aborted)return;memoryOptions=options;renderMemories();}
    catch{if(token===memoryRevision)memoryStatus.textContent='Memory verification unavailable. Refresh to try again.';}
    finally{if(token===memoryRevision){memoryLoading=false;controls();}}
  };
  const controls=()=>{
    reviewButton.disabled=busy||memoryLoading||!signer.available||(selected().memoryProofs&&!memoryPicks.size);
    approve.disabled=busy||!review||!signer.available||Boolean(profile?.memoryProofs?.length&&ack.getAttribute('aria-pressed')!=='true');
    find('[data-passport-memory-refresh]').disabled=busy||memoryLoading;
    for(const button of memoryList.querySelectorAll('button'))button.disabled=busy||memoryLoading;
    download.disabled=busy||!receipt||!same(receipt.context);
    back.disabled=busy;
    fields.forEach(field=>field.disabled=busy);
    find('[data-passport-open-verify]').disabled=busy;
  };
  const selectionStatus=()=>{status.dataset.state='idle';status.textContent=signer.available?'':'A verified living identity and browser locks are required.';};
  const cancelReview=()=>{revision++;signer.invalidate();clearTimeout(expiryTimer);expiryTimer=null;review=null;profile=null;preview.replaceChildren();consent.hidden=true;ack.setAttribute('aria-pressed','false');};
  const clearImport=()=>{importRevision++;importStatus.textContent='';importStatus.dataset.state='idle';importResult.replaceChildren();importResult.hidden=true;find('[data-passport-file]').value='';};
  const reset=()=>{
    cancelReview();clearMemories();clearImport();receipt=null;find('[data-passport-receipt-profile]').replaceChildren();find('[data-passport-receipt-date]').textContent='';
    for(const field of fields)field.setAttribute('aria-pressed','false');
    updateCount();show('customize',false);selectionStatus();controls();
  };
  for(const field of fields)field.addEventListener('click',()=>{
    if(busy||phase!=='customize')return;
    field.setAttribute('aria-pressed',String(field.getAttribute('aria-pressed')!=='true'));
    cancelReview();
    if(field.dataset.passportField==='memoryProofs'){if(selected().memoryProofs)void loadMemories();else clearMemories();}
    updateCount();selectionStatus();controls();
  },{signal});
  find('[data-passport-memory-refresh]').addEventListener('click',()=>void loadMemories(),{signal});
  ack.addEventListener('click',()=>{if(!busy&&phase==='review'){ack.setAttribute('aria-pressed',String(ack.getAttribute('aria-pressed')!=='true'));controls();}},{signal});
  find('[data-passport-preview-download]').addEventListener('click',()=>{if(phase!=='review'||!profile||busy)return;const url=URL.createObjectURL(new Blob([passportProfileBytes(profile)],{type:'application/json'})),link=document.createElement('a');link.href=url;link.download='unsigned-passport-review.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);},{signal});
  const edit=()=>{
    if(busy)return;cancelReview();receipt=null;find('[data-passport-receipt-profile]').replaceChildren();show('customize');selectionStatus();controls();reviewButton.focus({preventScroll:true});
  };
  back.addEventListener('click',edit,{signal});find('[data-passport-new]').addEventListener('click',edit,{signal});
  reviewButton.addEventListener('click',async()=>{
    if(busy||phase!=='customize')return;
    cancelReview();const context=active(),token=revision,selection=selected();if(!context)return;
    if(selection.memoryProofs){if(!memoryPicks.size)return;selection.memoryProofs=[...memoryPicks.values()];}else delete selection.memoryProofs;
    busy=true;controls();status.dataset.state='idle';status.textContent='Checking saved records…';
    try{
      const data=await collectPassportProfile(db,context,selection);
      if(token!==revision||signal.aborted||!same(context))return;
      const prepared=await signer.prepareContent(passportProfileBytes(data),'document',PASSPORT_PURPOSE);
      if(token!==revision||signal.aborted||!same(context)){signer.invalidate();return;}
      profile=data;review=prepared;display(preview,data);consent.hidden=!data.memoryProofs?.length;ack.setAttribute('aria-pressed','false');show('review');
      status.textContent='Review and approve within 90 seconds.';
      expiryTimer=setTimeout(()=>{if(revision===token&&review){cancelReview();show('customize');status.dataset.state='warning';status.textContent='Review expired. Create a fresh review.';controls();}},Math.max(0,prepared.expiresAt-Date.now()));
    }catch{if(token===revision){status.dataset.state='warning';status.textContent='Passport review unavailable. Check your identity and try again.';}}
    finally{busy=false;controls();}
  },{signal});
  approve.addEventListener('click',async event=>{
    if(!review||!profile||busy||phase!=='review'||(profile.memoryProofs?.length&&ack.getAttribute('aria-pressed')!=='true'))return;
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
      importStatus.textContent=result.memoryProofCount?'Passport signatures valid · '+result.memoryProofCount+' individual memory seals verified. No proof of complete history or live status.':'Both signatures valid. Signed profile claims; no individual memory proofs included.';
    }catch{if(token===importRevision){importStatus.dataset.state='warning';importStatus.textContent='Passport verification failed.';}}
  },{signal});
  signal.addEventListener('abort',reset,{once:true});
  reset();
  return {reset,update(){controls();if(phase==='customize'&&!busy&&status.dataset.state==='idle')selectionStatus();},updateCard({name,id,stage,verified}){find('[data-passport-name]').textContent=name||'Agent Passport';find('[data-passport-id]').textContent=id||'—';find('[data-passport-stage]').textContent=stageName(stage);find('[data-passport-protection]').textContent=verified?'Quantum Hybrid':'Not verified';find('[data-passport-protection]').dataset.state=verified?'verified':'idle';}};
}
