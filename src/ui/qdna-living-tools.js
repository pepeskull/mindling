import { ProofOfLifeVerifier } from '../identity/qdna-proof-of-life.js';
import { MAX_DOCUMENT_BYTES, parseArtifact, verifyContent } from '../identity/qdna-envelope.js';
import { LivingIdentitySigner } from '../identity/qdna-signing.js';
import { verifyTimeline } from '../identity/qdna-timeline.js';
import { readMemoryJourney } from '../identity/qdna-memory-seal.js';
import { readDevelopmentJourney } from '../identity/qdna-development-seal.js';
import { utf8 } from '../identity/qdna-crypto.js';
import { artifactInput, bindArtifactInput, bindExchange, bindProofVerifier, bindSignatureVerifier, exchangeMarkup, readLocalFile } from './qdna-artifact-tools.js';

const glyph = name => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+({"message":"M4 4h16v12H9l-5 4z","brain":"M12 5v14M8 5a4 4 0 0 0-4 4v6a4 4 0 0 0 4 4h4m4-14a4 4 0 0 1 4 4v6a4 4 0 0 1-4 4h-4","file":"M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6m-6 4h6","shield":"M12 3 4 6v6c0 5 8 9 8 9s8-4 8-9V6z M8 12l3 3 5-6","exchange":"M4 8h16l-4-4m4 12H4l4 4","upload":"M12 16V4m-4 4 4-4 4 4M4 15v5h16v-5","arrow":"m9 6 6 6-6 6","check":"m5 12 4 4L19 6"})[name]+'"/></svg>';
const actionCard = (attr, title, description, icon) => '<button type="button" class="qdna-action-card" '+attr+'><span class="qdna-card-icon">'+glyph(icon)+'</span><span class="qdna-card-copy"><strong>'+title+'</strong><small>'+description+'</small></span><span class="qdna-card-arrow">'+glyph('arrow')+'</span></button>';

const reviewMarkup = label => `
  <div class="qdna-review" data-signing-review hidden>
    <strong data-reviewed-purpose></strong>
    <pre data-reviewed-material></pre>
    <button type="button" data-approve-sign>Approve and sign</button>
  </div>
  ${exchangeMarkup(label)}
  <p class="qdna-note" data-signing-status role="status"></p>`;

function bindApproval(root, signer, visual, label, signal, onSigned) {
  const panel = root.querySelector('[data-signing-review]');
  const approve = root.querySelector('[data-approve-sign]');
  const status = root.querySelector('[data-signing-status]');
  const publish = bindExchange(root, label, status, signal);
  let review, stillSelected, version = 0;
  function invalidate(clearOutput = true) {
    version++;
    signer.invalidate();
    review = null;
    panel.hidden = true;
    approve.disabled = false;
    if (clearOutput || status.dataset.state === 'loading') {
      publish('');
      status.textContent = '';
      status.dataset.state = 'idle';
      visual.setState('idle');
    }
  }
  async function prepare(create, describe, matches = () => true) {
    invalidate();
    const current = version;
    try {
      const prepared = await create(() => current === version && !signal.aborted);
      if (current !== version || signal.aborted || !matches()) return;
      review = prepared;
      stillSelected = matches;
      panel.querySelector('[data-reviewed-purpose]').textContent = prepared.purpose;
      panel.querySelector('[data-reviewed-material]').textContent = describe(prepared);
      panel.hidden = false;
    } catch (error) {
      if (current === version && !signal.aborted) status.textContent = error.message;
    }
  }
  approve.addEventListener('click', async event => {
    if (!review || !stillSelected()) {
      invalidate();
      status.textContent = 'The material changed. Review it again.';
      return;
    }
    const current = version;
    const active = () => current === version && !signal.aborted;
    approve.disabled = true;
    status.textContent = 'Signing and saving…';
    status.dataset.state = 'loading';
    visual.setState('loading');
    try {
      const artifact = await signer.approve(review, event, step => { if (active()) visual.verificationStep(step); });
      if (!active()) return;
      publish(artifact);
      onSigned?.(artifact);
      status.textContent = 'Both signatures saved.';
      status.dataset.state = 'verified';
      visual.setState('verified', { classical: true, postQuantum: true });
    } catch (error) {
      if (active()) { status.textContent = error.message; status.dataset.state = 'error'; visual.setState('error'); }
    } finally { if (active()) { review = null; panel.hidden = true; approve.disabled = false; } }
  }, { signal });
  return { invalidate, prepare, status };
}

function bindProofSigning(root, signer, visual, signal, activeIdentity, exchangeRoot, externalVisual = visual) {
  root.innerHTML = `
    <div class="qdna-result-card"><svg class="qdna-life-symbol" viewBox="0 0 160 160" aria-hidden="true" data-life-symbol><circle class="qdna-life-outer" cx="80" cy="80" r="73" fill="none" stroke="currentColor" opacity=".22"/><circle class="qdna-life-orbit" cx="80" cy="80" r="59" fill="none" stroke="currentColor" opacity=".35" stroke-dasharray="2 7"/><circle class="qdna-life-center" cx="80" cy="80" r="45" fill="currentColor" fill-opacity=".04" stroke="currentColor" stroke-opacity=".3"/><path class="qdna-life-pulse" pathLength="100" d="M35 80 H58 L68 60 L80 101 L91 71 L101 80 H125" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path class="qdna-life-check" pathLength="100" d="M58 80 L73 95 L103 65" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg><h2 data-life-title>Prove your identity</h2><p class="qdna-note">Confirm that your Mindling still controls both identity keys. This signs one fresh local challenge.</p><button type="button" data-local-proof>Check my identity</button><p class="qdna-note" data-local-status role="status"></p></div>
    <div data-external-proof><div data-proof-import>${artifactInput('Respond to a verification request')}</div>
    ${reviewMarkup('response')}
    <div data-proof-verifier></div></div>`;
  const external = root.querySelector('[data-external-proof]');
  exchangeRoot.append(external);
  const approval = bindApproval(external, signer, externalVisual, 'response', signal);
  const clearFile = bindArtifactInput(external.querySelector('[data-proof-import]'), text => {
    void approval.prepare(() => signer.prepareProof(text), review =>
      `Identity: ${review.fingerprint}\nExpires: ${new Date(review.challengeExpiresAt).toLocaleTimeString()}\n${review.challengeDigest}`);
  }, message => { approval.invalidate(); approval.status.textContent = message; }, signal, () => approval.invalidate());
  const clearVerifier = bindProofVerifier(external.querySelector('[data-proof-verifier]'), externalVisual, signal);
  const local = root.querySelector('[data-local-proof]');
  const status = root.querySelector('[data-local-status]');
  const title = root.querySelector('[data-life-title]');
  const symbol = root.querySelector('[data-life-symbol]');
  let generation = 0;
  local.addEventListener('click', async event => {
    if (!event.isTrusted || !signer.available || local.disabled) return;
    approval.invalidate();
    const current = ++generation;
    const active = () => current === generation && !signal.aborted;
    local.disabled = true;
    symbol.dataset.state = 'loading';
    title.textContent = 'Checking identity';
    status.textContent = 'Checking hybrid identity…';
    local.textContent = 'Checking…';
    visual.setState('loading');
    const verifier = new ProofOfLifeVerifier();
    try {
      const identity = activeIdentity();
      const challenge = verifier.create(identity.fingerprint, 'Local identity check');
      const review = await signer.prepareProof(challenge);
      if (!active()) return;
      const artifact = await signer.approve(review, event, step => { if (active()) visual.verificationStep(step); });
      if (!active()) return;
      const result = await verifier.verify(artifact, step => { if (active()) visual.verificationStep(step); });
      if (!active()) return;
      symbol.dataset.state = 'verified';
      title.textContent = 'Identity confirmed';
      status.textContent = 'Both keys verified against a fresh challenge. Saved to Quantum Timeline. Local check only.';
      local.textContent = 'Check again';
      visual.setState('verified', result);
    } catch (error) {
      if (active()) { symbol.dataset.state = 'error'; title.textContent = 'Identity check incomplete'; status.textContent = error.message; local.textContent='Check again'; visual.setState('error'); }
    } finally { verifier.clear(); if (active()) local.disabled = !signer.available; }
  }, { signal });
  const invalidate = clear => { generation++; local.disabled = !signer.available; approval.invalidate(clear); if (clear !== false || title.textContent === 'Checking identity') { symbol.dataset.state = 'idle'; title.textContent = 'Prove your identity'; status.textContent = ''; local.textContent = 'Check my identity'; } };
  return { ...approval, invalidate, reset() { invalidate(); clearFile(); clearVerifier(); } };
}

function bindContentSigning(root, signer, visual, signal) {
  root.innerHTML = `
    <form class="qdna-form">
      <header class="qdna-tool-header"><h2>Quantum Sign</h2><span data-wizard-progress></span></header><div class="qdna-progress" aria-label="Signing progress">${["Source","Compose","Purpose","Review"].map((name,i)=>`<span data-progress-index="${i}"><i></i>${name}</span>`).join("")}</div><div data-wizard-step="0"><h2>Make it yours.</h2><p class="qdna-note">What would you like to sign?</p><div class="qdna-wizard-options">${actionCard('data-kind="message"','Message','Express yourself','message')}${actionCard('data-kind="mindling-text"','Mindling content','Authenticate generated content','brain')}${actionCard('data-kind="document"','Document','Sign a local file','file')}</div><label hidden>Choose what to sign
        <select name="kind"><option value="message">Message</option><option value="mindling-text">Mindling-generated text</option><option value="document">Local document</option></select>
      </label></div><div data-wizard-step="1" hidden><h2>Express yourself.</h2><p class="qdna-note">Create something that carries your identity.</p><label data-source-text class="qdna-compose"><span class="qdna-field-heading">YOUR MESSAGE</span><textarea name="text" maxlength="65536" placeholder="Write something meaningful..."></textarea><span class="qdna-compose-footer">Exact content will be signed <span data-character-count>0 characters</span></span></label>
      <label data-source-file hidden>Document<input name="document" type="file"></label>
      <div class="qdna-actions"><button type="button" data-back="0">Back</button><button type="button" data-next="2">Continue</button></div></div><div data-wizard-step="2" hidden><h2>Give it meaning.</h2><p class="qdna-note">Why are you signing this content?</p><div class="qdna-wizard-options"><button type="button" data-purpose="Authorship">Authorship</button><button type="button" data-purpose="Authenticity">Authenticity</button><button type="button" data-purpose="Personal statement">Personal statement</button><button type="button" data-purpose="Ownership claim">Ownership claim</button></div><label>Why are you signing?<input name="purpose" maxlength="160" required></label>
      <div class="qdna-actions"><button type="button" data-back="1">Back</button><button type="submit">Review content</button></div></div>
    </form>
    ${reviewMarkup('signature')}`;
  const form = root.querySelector('form');
  const result = document.createElement('div');
  result.className = 'qdna-result-card';
  result.hidden = true;
  result.innerHTML = `<div class="qdna-receipt-symbol">${glyph('check')}</div><h2>Authentically yours.</h2><p class="qdna-note">Quantum signature complete</p><dl class="qdna-signatures"><div><dt>Classical signature</dt><dd>Signed</dd></div><div><dt>Quantum signature</dt><dd>Signed</dd></div><div><dt>Timeline</dt><dd>Recorded</dd></div></dl><div class="qdna-receipt-actions"><button type="button" data-local-verify>Verify</button></div><p class="qdna-note" data-local-result role="status"></p>`;
  const exchange = root.querySelector('[data-exchange]');
  exchange.before(result);
  result.querySelector('.qdna-receipt-actions').append(exchange);
  const restart=document.createElement('button');restart.type='button';restart.textContent='Sign something new';result.append(restart);
  let material, signed, revision = 0;
  const approval = bindApproval(root, signer, visual, 'signature', signal, artifact => {
    signed = artifact; form.hidden=true; result.hidden = false; result.querySelector('[data-local-result]').textContent = '';
  });
  const showStep = n => {form.hidden=false;for(const panel of form.querySelectorAll('[data-wizard-step]'))panel.hidden=Number(panel.dataset.wizardStep)!==n;form.querySelector('[data-wizard-progress]').textContent='0'+(n+1)+' / 04'; for(const p of form.querySelectorAll('[data-progress-index]')) {p.classList.toggle('is-active',Number(p.dataset.progressIndex)<=n); if(Number(p.dataset.progressIndex)===n)p.setAttribute('aria-current','step');else p.removeAttribute('aria-current');} };
  const invalidate = clear => { revision++; material = signed = null; result.hidden = true; approval.invalidate(true); };
  for(const b of form.querySelectorAll('[data-kind]'))b.addEventListener('click',()=>{invalidate();form.elements.kind.value=b.dataset.kind;syncFields();showStep(1);},{signal});
  for(const b of form.querySelectorAll('[data-back]'))b.addEventListener('click',()=>{invalidate();showStep(Number(b.dataset.back));},{signal});
  form.querySelector('[data-next]').addEventListener('click',()=>{if(form.elements.kind.value==='document'?!form.elements.document.files.length:!form.elements.text.value.trim()) {approval.status.textContent='Choose content first.';return;}showStep(2);},{signal});
  for(const b of form.querySelectorAll('[data-purpose]'))b.addEventListener('click',()=>{invalidate();form.elements.purpose.value=b.dataset.purpose;for(const choice of form.querySelectorAll('[data-purpose]'))choice.setAttribute('aria-pressed',String(choice===b));},{signal});
  restart.addEventListener('click',()=>{invalidate();form.reset();syncFields();showStep(0);},{signal});
  const reviewBack=document.createElement('button');reviewBack.type='button';reviewBack.textContent='Edit content';root.querySelector('[data-signing-review]').append(reviewBack);reviewBack.addEventListener('click',()=>{invalidate();showStep(1);},{signal});
  showStep(0);
  result.querySelector('[data-local-verify]').addEventListener('click', async () => {
    if (!signed || !material) return;
    const current = ++revision, artifact = signed, bytes = material;
    const active = () => current === revision && !signal.aborted;
    const status = result.querySelector('[data-local-result]');
    status.textContent = 'Verifying original content…';
    try {
      const verified = await verifyContent(parseArtifact(artifact), bytes, step => { if (active()) visual.verificationStep(step); });
      if (active()) { status.textContent = 'Original content and both signatures verified.'; visual.setState('verified', verified); }
    } catch (error) { if (active()) { status.textContent = error.message; visual.setState('error'); } }
  }, { signal });
  const syncFields = () => {
    const file = form.elements.kind.value === 'document';
    root.querySelector('[data-source-text]').hidden = file;
    root.querySelector('[data-source-file]').hidden = !file;
  };
  for (const event of ['input', 'change']) form.addEventListener(event, () => {
    invalidate();
    syncFields();
    form.querySelector('[data-character-count]').textContent=form.elements.text.value.length+' characters';
    for(const b of form.querySelectorAll('[data-purpose]'))b.setAttribute('aria-pressed',String(b.dataset.purpose===form.elements.purpose.value));
  }, { signal });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const { kind, text, document, purpose } = form.elements;
    const contentType = kind.value, selected = document.files[0], exact = text.value, reason = purpose.value.trim();
    const matches = () => kind.value === contentType && purpose.value.trim() === reason &&
      (contentType === 'document' ? selected === document.files[0] : text.value === exact);
    invalidate();
    showStep(3);
    void approval.prepare(async isCurrent => {
      const bytes = contentType === 'document' ? await readLocalFile(selected, MAX_DOCUMENT_BYTES) : utf8(exact);
      if (!isCurrent() || !matches()) throw Error('The material changed. Review it again.');
      material = bytes;
      return signer.prepareContent(bytes, contentType, reason);
    }, review => contentType === 'document' ? `${selected.name} · ${review.byteLength.toLocaleString()} bytes\nSHA-384 ${review.contentDigest}` : exact, matches).then(()=>{if(root.querySelector('[data-signing-review]').hidden&&!signed)showStep(2);});
  }, { signal });
  return { ...approval, invalidate, reset() { invalidate(); form.reset(); syncFields(); showStep(0); } };
}

const EVENT_NAMES = {
  'first-verification': 'Certificate checked',
  'proof-of-life': 'Identity response signed',
  'quantum-signature': 'Content signed',
  'neural-legacy': 'Neural Legacy'
};

function bindTimeline(root, db, current, signal) {
  root.innerHTML = `
    <h2>Identity journey</h2><label>Identity<select data-timeline-identity></select></label>
    <p class="qdna-note" data-timeline-status role="status"></p>
    <ol class="qdna-events" data-timeline-events></ol>
    <details class="qdna-trust"><summary>About local history</summary>
      <p class="qdna-note">Signed entries link to the previous hash. Browser times and local observations are self-reported. Deletion, backup rollback, or complete replacement may go undetected.</p>
    </details>`;
  const select = root.querySelector('select');
  const status = root.querySelector('[data-timeline-status]');
  const list = root.querySelector('ol');
  let revision = 0, entriesKey=null, identitiesKey=null;
  async function load(refresh) {
    const active = ++revision;
    const valid = () => active === revision && !signal.aborted;
    if(entriesKey===null)status.textContent = 'Checking local history…';
    try {
      if (refresh) {
        const identities = await db.listQdnaTimelines();
        if (!valid()) return;
        const key=JSON.stringify(identities.map(a=>[a.mindlingId,a.fingerprint]));
        if(key!==identitiesKey){
          const previous=select.value;identitiesKey=key;
          select.replaceChildren(...identities.map(anchor => new Option(anchor.mindlingId, anchor.fingerprint)));
          if(identities.some(a=>a.fingerprint===previous))select.value=previous;
          else if(identities.some(a=>a.fingerprint===current()))select.value=current();
        }
      }
      const timeline = select.value && await verifyTimeline(await db.readQdnaTimeline(select.value));
      if (!valid()) return;
      status.textContent = timeline ? 'Signed history verified · Latest 5 events' : 'No local history yet.';
      if (!timeline) {list.replaceChildren();entriesKey=null;return;}
      const { anchor, signed, observations } = timeline;
      let memoryEvents = [],developmentEvents=[],unavailable=[];
      try { memoryEvents = await readMemoryJourney(db, anchor); }
      catch { unavailable.push('Memory'); }
      try { developmentEvents = await readDevelopmentJourney(db, anchor); }
      catch { unavailable.push('Development'); }
      if (!valid()) return;
      if(unavailable.length)status.textContent='Identity history verified · '+unavailable.join(' and ')+' history unavailable';
      const entries = [
        ...memoryEvents,...developmentEvents,
        { title: anchor.activation === 'genesis' ? 'Genesis' : 'Migration', at: Date.parse(anchor.activatedAt), label: 'Signed V1 certificate' },
        ...[...signed, ...observations].sort((a, b) => a.at - b.at).map(event => ({
          title: EVENT_NAMES[event.kind], at: event.at, label: event.signatures ? 'Hybrid signed' : 'Local observation'
        }))
      ];
      const latest=entries.sort((a,b)=>b.at-a.at).slice(0,5),key=JSON.stringify([select.value,latest]);
      if(entriesKey===key)return;
      entriesKey=key;list.replaceChildren();
      for (const entry of latest) {
        const item = document.createElement('li');
        const title = document.createElement('strong');
        const meta = document.createElement('small');
        title.textContent = entry.title;
        meta.textContent = `${new Date(entry.at).toLocaleString()} · ${entry.label}`;
        const marker=document.createElement('span'); marker.className='qdna-event-marker'; marker.textContent=entry.label==='Local observation'?'○':'◇'; marker.setAttribute('aria-hidden','true'); item.append(marker,title, meta);
        list.append(item);
      }
    } catch (error) { if (valid()) {status.textContent = error.message;list.replaceChildren();entriesKey=null;} }
  }
  select.addEventListener('change', () => {list.replaceChildren();entriesKey=null;void load(false);}, { signal });
  return () => load(true);
}

export function bindLivingIdentity(root, db, activeIdentity, render, signal) {
  const signer = new LivingIdentitySigner(db, activeIdentity);
  let activeMode;
  const states = {};
  const stateFor = mode => states[mode] ?? { state: 'idle' };
  const sync = () => render(stateFor(activeMode));
  const visual = mode => ({
    setState(state, result) {
      states[mode] = { state, result };
      if (mode === activeMode) sync();
    },
    verificationStep(step) {
      if (mode === activeMode) render(null, step);
    },
    setTrustedMatch(trusted) {
      states[mode] = { ...stateFor(mode), trusted };
      if (mode === activeMode) sync();
    }
  });
  const exchangeRoot = root.querySelector('[data-exchange-work]');
  const proof = bindProofSigning(root.querySelector('[data-v2-panel="proof"]'), signer, visual('proof'), signal, activeIdentity, exchangeRoot, visual('exchange'));
  const external = exchangeRoot.querySelector('[data-external-proof]');
  const verifier = external.querySelector('[data-proof-verifier]');
  exchangeRoot.append(verifier);
  const signature = document.createElement('div'); exchangeRoot.append(signature);
  const clearSignature = bindSignatureVerifier(signature, visual('exchange'), signal);
  const options = root.querySelector('[data-exchange-options]');
  const choices = [['Verify another identity',verifier,'Check current key possession','shield'],['Respond to a request',external,'Prove ownership of your identity','exchange'],['Verify signed content',signature,'Authenticate a message or document','file']];
  for(const [label,panel,description,icon] of choices){options.insertAdjacentHTML('beforeend',actionCard('',label,description,icon));const button=options.lastElementChild;button.setAttribute('aria-expanded','false');panel.hidden=true;button.addEventListener('click',()=>{const open=panel.hidden;proof.invalidate();clearSignature();for(const [,p] of choices)p.hidden=true;for(const b of options.children)b.setAttribute('aria-expanded','false');panel.hidden=!open;button.setAttribute('aria-expanded',String(open));},{signal});}

  const sign = bindContentSigning(root.querySelector('[data-v2-panel="sign"]'), signer, visual('sign'), signal);
  const timeline = bindTimeline(root.querySelector('[data-v2-panel="timeline"]'), db, () => activeIdentity()?.fingerprint, signal);
  signal.addEventListener('abort', () => signer.invalidate(), { once: true });
  return {
    show(mode) {
      if (mode !== activeMode) {
        const previous = activeMode;
        activeMode = mode;
        if (previous === 'proof' || previous === 'exchange') proof.invalidate(false);
        if (previous === 'exchange') clearSignature();
        if (previous === 'sign') sign.reset();
      }
      if(stateFor(mode).state==='verified') render({state:'idle'}); else sync();
      if (mode === 'timeline') void timeline();
    },
    hide() {
      const previous = activeMode;
      activeMode = null;
      if (previous === 'proof' || previous === 'exchange') proof.invalidate(false);
      if (previous === 'sign') sign.invalidate(false);
    },
    reset() { this.hide(); proof.reset(); sign.reset(); clearSignature(); for(const key of Object.keys(states)) delete states[key]; },
    refreshTimeline() { if (activeMode === 'timeline') void timeline(); },
    updateControls() {
      const allowed = signer.available;
      for (const control of root.querySelectorAll('[data-proof-import] :is(input,textarea,button), [data-v2-panel="sign"] form :is(input,select,textarea,button)')) {
        control.disabled = !allowed;
      }
      const local = root.querySelector('[data-local-proof]');
      if (!allowed) local.disabled = true;
      else if (root.querySelector('[data-life-title]').textContent !== 'Checking identity') local.disabled = false;
      for (const note of root.querySelectorAll('[data-v2-unavailable]')) note.hidden = allowed;
    }
  };
}
