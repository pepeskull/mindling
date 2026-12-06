import { QuantumHelix } from '../src/ui/quantum-helix.js';
import { bindCertificateVerifier } from '../src/ui/certificate-verifier.js';
import { bindProofVerifier, bindSignatureVerifier,readLocalFile } from '../src/ui/qdna-artifact-tools.js';
import {verifyPassport,MAX_PASSPORT_BYTES} from '../src/identity/qdna-passport-format.js';

const lifecycle = new AbortController();
const helix = new QuantumHelix(document.querySelector('[data-qdna-helix]'), lifecycle.signal);
const views = new Map([...document.querySelectorAll('[data-verify-mode]')].map(button => [
  button.dataset.verifyMode, { button, panel: document.getElementById(button.getAttribute('aria-controls')), state: 'idle' }
]));
let active = 'certificate';
function redraw() {
  const { state, result, trusted } = views.get(active);
  helix.setState(state, result);
  helix.setTrustedMatch(Boolean(trusted));
}
function visualFor(name) {
  const view = views.get(name);
  return {
    setState(state, result) {
      Object.assign(view, { state, result, trusted: false });
      if (active === name) redraw();
    },
    verificationStep: step => { if (active === name) helix.verificationStep(step); },
    setTrustedMatch(trusted) { view.trusted = trusted; if (active === name) helix.setTrustedMatch(trusted); }
  };
}
const certificate = visualFor('certificate');
bindCertificateVerifier(document.querySelector('[data-certificate-verifier]'), {
  ...certificate, beginVerification: () => certificate.setState('loading')
}, lifecycle.signal);
bindProofVerifier(views.get('proof').panel, visualFor('proof'), lifecycle.signal);
bindSignatureVerifier(views.get('signature').panel, visualFor('signature'), lifecycle.signal);
const passportPanel=views.get('passport').panel,passportFile=passportPanel.querySelector('input'),passportStatus=passportPanel.querySelector('[data-portable-status]'),passportFacts=passportPanel.querySelector('[data-portable-facts]'),passportMemories=passportPanel.querySelector('[data-portable-memories]');
let passportRevision=0;
passportFile.addEventListener('change',async()=>{
  const file=passportFile.files[0];passportFile.value='';const token=++passportRevision;
  passportFacts.replaceChildren();passportMemories.replaceChildren();passportFacts.hidden=passportMemories.hidden=true;
  const visual=visualFor('passport');
  if(!file){visual.setState('idle');passportStatus.textContent='Awaiting passport';return;}
  visual.setState('loading');passportStatus.textContent='Verifying passport and memory proofs…';
  try{
    const result=await verifyPassport(new TextDecoder('utf-8',{fatal:true}).decode(await readLocalFile(file,MAX_PASSPORT_BYTES)));
    if(token!==passportRevision||lifecycle.signal.aborted)return;
    const p=result.profile;
    for(const [key,value] of [['Name',p.name],['Mindling ID',p.mindlingId],['Neural stage',p.stage],['Memory proofs',result.memoryProofCount]]){
      const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=key;dd.textContent=String(value);passportFacts.append(dt,dd);
    }
    for(const proof of p.memoryProofs||[]){
      const memory=JSON.parse(proof.snapshot)[2],row=document.createElement('div');row.className='passport-memory-proof-row';
      const title=document.createElement('strong'),meta=document.createElement('small');title.textContent=String(memory.topic||memory.concept||memory.category||'Canonical memory').slice(0,160);meta.textContent='Both memory seal signatures valid';row.append(title,meta);passportMemories.append(row);
    }
    passportFacts.hidden=false;passportMemories.hidden=!result.memoryProofCount;passportStatus.textContent='Passport verified · '+result.memoryProofCount+' individual memory proofs';visual.setState('verified',{classical:true,postQuantum:true});
  }catch{if(token===passportRevision&&!lifecycle.signal.aborted){passportStatus.textContent='Passport verification failed';visual.setState('error');}}
},{signal:lifecycle.signal});
for (const [mode, { button }] of views) button.addEventListener('click', () => {
  active = mode;
  for (const [name, view] of views) {
    view.panel.hidden = name !== active;
    view.button.setAttribute('aria-pressed', String(name === active));
  }
  redraw();
}, { signal: lifecycle.signal });
helix.setVisible(true);
window.addEventListener('pagehide', event => {
  helix.setVisible(false);
  if (!event.persisted) lifecycle.abort();
});
window.addEventListener('pageshow', () => helix.setVisible(true));
