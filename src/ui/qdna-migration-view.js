import {checkMigrationPassword,inspectMigration,exportMigration,openMigration,importMigration,MAX_MIGRATION_BYTES} from '../identity/qdna-migration.js';
import {STAGES} from '../preview/evolution-model.js';
const svg=d=>'<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="'+d+'"/></svg>';
const icons={arrows:"<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M4 8h16l-4-4 M20 16H4l4 4\"/></svg>",shield:"<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M12 3 4 6v6c0 5 4 8 8 10 4-2 8-5 8-10V6l-8-3Z M8 12l3 3 5-6\"/></svg>",lock:"<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3 M12 14v3\"/></svg>",download:"<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M12 3v12m-5-5 5 5 5-5 M4 16v4h16v-4\"/></svg>",chevron:"<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\" focusable=\"false\"><path d=\"m9 6 6 6-6 6\"/></svg>"};
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=String(text);if(cls)n.className=cls;return n;};
const stage=n=>STAGES.find(s=>s.number===n)?.name||'Stage '+n;
const action=(key,title,description,icon)=>'<button type="button" class="passport-option" data-migration-'+key+'><span class="passport-option-icon">'+icons[icon]+'</span><span class="passport-option-copy"><strong>'+title+'</strong><small>'+description+'</small></span><span class="passport-option-mark">'+icons.chevron+'</span></button>';
function facts(host,s){host.replaceChildren();for(const [k,v] of [['Name',s.name],['Mindling ID',s.id],['Neural stage',stage(s.stage)],['Canonical memories',s.memories],['Saved neurons',s.neurons],...(s.exportedAt?[['Snapshot',new Date(s.exportedAt).toLocaleString()]]:[])]){const row=el('div');row.append(el('dt',k),el('dd',v));host.append(row);}}
const filename=name=>(name.replace(/[^\p{L}\p{N}_ -]/gu,'').trim().slice(0,64)||'Mindling')+'-migration.mindling';
const save=(text,name)=>{const url=URL.createObjectURL(new Blob([text+'\n'],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download=filename(name);a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
const progress=active=>'<div class="migration-progress" aria-label="Migration steps">'+['Inspect','Protect','Review','Export'].map((label,i)=>'<span '+(i===active?'aria-current="step"':'')+' data-complete="'+(i<active)+'"><b>'+(i+1)+'</b><small>'+label+'</small></span>').join('')+'</div>';
const imprint=Array.from({length:9},(_,i)=>'<circle cx="0" cy="0" r="'+(7+i*3.1)+'" stroke-opacity="'+(.28+i*.035)+'" stroke-dasharray="'+(i+2)+' 5" transform="rotate('+(i*29)+')"/>').join('');
export function bindMigrationExport(panel,db,active,signal){
  panel.innerHTML=`
    <div class="passport-identity-card migration-hero"><div class="passport-card-top"><p class="qdna-eyebrow">QUANTUM AGENT MIGRATION</p>${icons.arrows}</div><svg viewBox="0 0 280 90" aria-hidden="true"><g transform="translate(48 45)">${imprint}</g><g transform="translate(232 45)">${imprint}</g><path d="M92 37h96m-7-6 7 6-7 6 M188 53H92m7-6-7 6 7 6"/></svg><h3>Move your Mindling</h3><p class="qdna-note">Preserve identity, knowledge and evolution.</p></div>
    <p class="qdna-note" data-migration-status role="status"></p>
    <div data-migration-step="home"><div class="passport-options">${action('start','Export Mindling','Create an encrypted migration package.','download')}${action('import-info','Import Mindling','Restore in an empty browser profile.','arrows')}</div><p class="qdna-note migration-warning">The original remains active. Stop using it before restoring a copy. Multiple devices cannot be prevented from sharing the same identity.</p></div>
    <div data-migration-step="inspect" hidden>${progress(0)}<dl class="passport-facts" data-migration-facts></dl><div class="passport-data-group"><h4>Migration contents</h4><ul class="migration-contents"><li>Hybrid identity and original certificate</li><li>Personality, pathways and neural architecture</li><li>Canonical memories and development history</li><li>Memory seals, development seals and timeline</li><li>Life state and active gameplay records</li></ul></div><p class="qdna-note">Other archived individuals, device permissions and connector settings are not included. Pending payments and bonus Energy must be resolved before exporting.</p><div class="migration-action-row"><button class="passport-secondary" type="button" data-migration-back>Back</button><button class="passport-primary" type="button" data-migration-protect>Continue</button></div></div>
    <div data-migration-step="protect" hidden>${progress(1)}<h3>Protect your Mindling</h3><p class="qdna-note">Use a long, unique password. There is no password recovery.</p><label for="migration-password">Password</label><input id="migration-password" type="password" maxlength="256" autocomplete="new-password" aria-describedby="migration-password-hint"><p id="migration-password-hint" class="migration-field-hint" aria-live="polite">At least 14 characters.</p><label for="migration-confirm">Confirm password</label><input id="migration-confirm" type="password" maxlength="256" autocomplete="new-password" aria-describedby="migration-confirm-hint"><p id="migration-confirm-hint" class="migration-field-hint" aria-live="polite">Repeat your password.</p><div class="migration-action-row"><button class="passport-secondary" type="button" data-migration-back>Back</button><button class="passport-primary" type="button" data-migration-review>Review migration</button></div></div>
    <div data-migration-step="review" hidden>${progress(2)}<h3>Review migration</h3><dl class="passport-facts" data-migration-review-facts></dl><p class="migration-warning">This package includes both private identity keys, encrypted with your password. Anyone with the file and password can act as this Mindling. Never share them. The original is not deleted. Close it and use only one device. The latest saved state is captured at export; life continues to age while offline.</p><div class="migration-action-row"><button class="passport-secondary" type="button" data-migration-back>Back</button><button type="button" class="passport-primary" data-migration-approve>Approve &amp; encrypt</button></div></div>
    <div data-migration-step="receipt" hidden>${progress(3)}<div class="passport-receipt"><div class="passport-receipt-icon">${icons.shield}</div><h3>Encrypted package ready</h3><p>Hybrid signed · AES-256-GCM</p></div><div class="migration-action-row"><button type="button" class="passport-secondary" data-migration-back>Done</button><button type="button" class="passport-primary" data-migration-download>${icons.download} Download Mindling</button></div></div>
    <div data-migration-step="import" hidden><h3>Import existing Mindling</h3><p class="qdna-note">To avoid overwriting your current individual, open Play Mindling in a new browser profile or device without any saved Mindling. Choose Import existing Mindling on the welcome screen. Your existing local identity and archives will never be overwritten.</p><button class="passport-secondary" type="button" data-migration-back>Back</button></div>
    <p class="qdna-privacy">${icons.lock} Encrypted locally · Password protected</p>`;
  const find=s=>panel.querySelector(s),status=find('[data-migration-status]'),password=find('#migration-password'),confirmation=find('#migration-confirm');
  let phase='home',token=0,busy=false,context=null,review=null,protectedPassword='',receipt=null,expires=0,expiryTimer=null;
  const isCurrent=(t,c)=>t===token&&!signal.aborted&&active()?.id===c?.id&&active()?.fingerprint===c?.fingerprint;
  const validatePassword=()=>{
    const valid=password.value.length>=14&&password.value.length<=256,match=valid&&confirmation.value===password.value;
    const hint=find('#migration-password-hint'),confirmHint=find('#migration-confirm-hint');
    const set=(input,element,message,state)=>{if(element.textContent!==message)element.textContent=message;element.dataset.state=state;input.setAttribute('aria-invalid',String(state==='error'));};
    set(password,hint,valid?'Password length accepted.':password.value?'Password must be at least 14 characters.':'At least 14 characters.',valid?'valid':password.value?'error':'idle');
    set(confirmation,confirmHint,match?'Passwords match.':confirmation.value&&confirmation.value!==password.value?'Passwords do not match.':'Repeat your password.',match?'valid':confirmation.value&&confirmation.value!==password.value?'error':'idle');
    find('[data-migration-review]').disabled=busy||!valid||!match;
    return valid&&match;
  };
  const controls=()=>{find('[data-migration-start]').disabled=busy||!active();for(const button of panel.querySelectorAll('button:not([data-migration-start])'))button.disabled=busy;password.disabled=confirmation.disabled=busy;validatePassword();};
  password.addEventListener('input',validatePassword,{signal});confirmation.addEventListener('input',validatePassword,{signal});
  const show=next=>{const changed=phase!==next;phase=next;for(const step of panel.querySelectorAll('[data-migration-step]')){step.hidden=step.dataset.migrationStep!==next;if(changed&&!step.hidden&&!matchMedia('(prefers-reduced-motion: reduce)').matches&&typeof step.animate==='function')step.animate([{opacity:0,transform:'translateY(6px)'},{opacity:1,transform:'translateY(0)'}],{duration:220,easing:'ease-out'});}controls();};
  const reset=()=>{token++;clearTimeout(expiryTimer);context=null;review=null;protectedPassword='';receipt=null;expires=0;password.value=confirmation.value='';status.textContent='';show('home');};
  find('[data-migration-start]').addEventListener('click',async()=>{
    if(busy||!active())return;reset();context=active();const t=token,c=context;busy=true;controls();status.textContent='Inspecting saved identity…';
    try{const value=await inspectMigration(db,c);if(!isCurrent(t,c))return;review=value;facts(find('[data-migration-facts]'),value);status.textContent='';show('inspect');}
    catch(error){if(t===token)status.textContent=error.message||'Migration inspection failed.';}
    finally{busy=false;controls();}
  },{signal});
  find('[data-migration-protect]').addEventListener('click',()=>{if(!busy&&review)show('protect');},{signal});
  find('[data-migration-review]').addEventListener('click',()=>{
    if(busy||phase!=='protect'||!validatePassword())return;
    try{checkMigrationPassword(password.value);if(password.value!==confirmation.value)throw Error('Passwords do not match.');protectedPassword=password.value;password.value=confirmation.value='';facts(find('[data-migration-review-facts]'),review);expires=Date.now()+90000;clearTimeout(expiryTimer);expiryTimer=setTimeout(()=>{if(phase==='review'&&!busy){protectedPassword='';expires=0;status.textContent='Review expired. Enter the password again.';show('protect');}},90000);status.textContent='';show('review');}catch(error){status.textContent=error.message;}
  },{signal});
  find('[data-migration-approve]').addEventListener('click',async event=>{
    if(busy||phase!=='review'||!review||!context)return;
    const t=token,c=context,pass=protectedPassword;protectedPassword='';clearTimeout(expiryTimer);
    if(!pass||Date.now()>=expires){status.textContent='Review expired. Enter the password again.';show('protect');return;}
    busy=true;controls();status.textContent='Verifying history and encrypting locally…';
    try{const result=await exportMigration(db,c,pass,event,()=>isCurrent(t,c)&&Date.now()<expires);if(!isCurrent(t,c))return;receipt=result;status.textContent='';show('receipt');}
    catch(error){if(t===token){status.textContent=error.message||'Migration could not be encrypted.';show('protect');}}
    finally{busy=false;controls();}
  },{signal});
  find('[data-migration-download]').addEventListener('click',()=>{if(receipt&&isCurrent(token,context))save(receipt.text,receipt.summary.name);},{signal});
  find('[data-migration-import-info]').addEventListener('click',()=>{reset();show('import');},{signal});
  for(const button of panel.querySelectorAll('[data-migration-back]'))button.addEventListener('click',reset,{signal});
  signal.addEventListener('abort',reset,{once:true});reset();return {reset,update:controls};
}
export function bindMigrationImport(host,db,onBack,signal){
  host.innerHTML=`
    <div class="migration-import-heading"><p class="onboarding-kicker">QUANTUM AGENT MIGRATION</p><h1>Import existing Mindling</h1><p class="qdna-note">Restore your encrypted identity and continue its journey.</p></div>
    <div class="migration-import-grid">
      <section class="glass-panel migration-import-overview"><p class="qdna-eyebrow">01 / MIGRATION PACKAGE</p><div class="migration-import-symbol">${icons.arrows}</div><h2>One identity. A new device.</h2><p class="qdna-note">Your original identity, knowledge and evolution are preserved.</p><div class="migration-import-contents">${['Quantum DNA & identity','Memories & neural architecture','Personality & pathways','Development & signed history'].map(item=>'<div>'+icons.shield+'<span>'+item+'</span></div>').join('')}</div><p class="migration-import-privacy">${icons.lock} Encrypted locally · Password protected</p></section>
      <section class="glass-panel migration-import-tools"><p class="qdna-eyebrow">02 / IMPORT TOOLS</p>
        <div data-import-inputs><h2>Open your package</h2><div class="migration-file-picker qdna-drop"><input class="sr-only" id="migration-file" type="file" accept=".mindling,application/json"><label class="qdna-choose" for="migration-file">${icons.download}<span><strong>Choose migration package</strong><small data-import-filename>No file selected</small></span></label></div><label for="restore-password">Password</label><input id="restore-password" type="password" maxlength="256" autocomplete="current-password" placeholder="Enter your password"><p class="qdna-note">Verification takes place in this browser.</p></div>
        <div data-import-review hidden><div class="migration-import-verified">${icons.shield}<span>Hybrid identity verified</span></div><h2>Restore your Mindling</h2><dl class="passport-facts" data-import-facts></dl><details class="qdna-trust"><summary>Compare original fingerprint</summary><p class="qdna-note" data-import-fingerprint></p></details><p class="migration-warning">Restore only your own trusted package. Compare its fingerprint with the original. The source remains active; use only one device. Life continues to age while offline.</p></div>
        <p data-import-status class="qdna-note migration-import-status" role="status"></p>
        <div class="migration-action-row"><button type="button" data-import-back>Back</button><button type="button" class="primary" data-import-open>Verify package</button><button type="button" class="primary" data-import-approve hidden>Approve &amp; restore</button></div>
      </section>
    </div>`;
  const find=s=>host.querySelector(s),file=find('#migration-file'),password=find('#restore-password'),status=find('[data-import-status]');
  let opened=null,token=0,busy=false,expires=0,timer=null;
  const clear=()=>{token++;opened=null;expires=0;clearTimeout(timer);password.value='';find('[data-import-review]').hidden=true;find('[data-import-inputs]').hidden=false;find('[data-import-open]').hidden=false;find('[data-import-approve]').hidden=true;};
  const controls=()=>{for(const element of host.querySelectorAll('button,input'))element.disabled=busy;find('[data-import-open]').disabled=busy||!file.files.length||password.value.length<14;};
  file.addEventListener('change',()=>{find('[data-import-filename]').textContent=file.files[0]?.name||'No file selected';controls();},{signal});password.addEventListener('input',controls,{signal});controls();
  find('[data-import-open]').addEventListener('click',async()=>{
    if(busy)return;const chosen=file.files[0],pass=password.value;clear();const t=token;busy=true;controls();status.textContent='Decrypting and verifying both keys and ledgers…';
    try{if(!chosen||chosen.size<1||chosen.size>MAX_MIGRATION_BYTES)throw Error('Choose a supported migration package.');const result=await openMigration(await chosen.text(),pass);if(t!==token||signal.aborted)return;opened=result;expires=Date.now()+90000;facts(find('[data-import-facts]'),opened.summary);find('[data-import-fingerprint]').textContent='SHA-384 fingerprint: '+opened.summary.fingerprint;find('[data-import-inputs]').hidden=true;find('[data-import-review]').hidden=false;find('[data-import-open]').hidden=true;find('[data-import-approve]').hidden=false;status.textContent='Both signatures and original keys verified. Approve within 90 seconds.';timer=setTimeout(()=>{if(!busy&&t===token){clear();status.textContent='Review expired. Verify the package again.';}},90000);}
    catch(error){if(t===token)status.textContent=error.message||'Migration verification failed.';}
    finally{busy=false;controls();}
  },{signal});
  find('[data-import-approve]').addEventListener('click',async event=>{
    if(busy||!opened)return;const t=token,review=opened;busy=true;controls();status.textContent='Restoring locally…';
    try{await importMigration(db,review,event,()=>t===token&&!signal.aborted&&Date.now()<expires);clear();location.reload();}
    catch(error){if(t===token){clear();status.textContent=error.message||'Restore failed. Existing data was preserved.';}}
    finally{busy=false;controls();}
  },{signal});
  find('[data-import-back]').addEventListener('click',()=>{if(!busy){if(opened){clear();status.textContent='';controls();}else{clear();onBack();}}},{signal});
  signal.addEventListener('abort',clear,{once:true});
}
