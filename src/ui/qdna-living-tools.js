import { ProofOfLifeVerifier } from '../identity/qdna-proof-of-life.js';
import { MAX_DOCUMENT_BYTES, parseArtifact, verifyContent } from '../identity/qdna-envelope.js';
import { LivingIdentitySigner } from '../identity/qdna-signing.js';
import { verifyTimeline } from '../identity/qdna-timeline.js';
import { utf8 } from '../identity/qdna-crypto.js';
import { artifactInput, bindArtifactInput, bindExchange, bindProofVerifier, exchangeMarkup, readLocalFile } from './qdna-artifact-tools.js';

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

function bindProofSigning(root, signer, visual, signal, activeIdentity) {
  root.innerHTML = `
    <div class="qdna-result-card"><svg class="qdna-life-symbol" viewBox="0 0 160 160" aria-hidden="true" data-life-symbol><circle cx="80" cy="80" r="73" fill="none" stroke="currentColor" opacity=".22"/><circle cx="80" cy="80" r="59" fill="none" stroke="currentColor" opacity=".35" stroke-dasharray="2 7"/><circle cx="80" cy="80" r="45" fill="currentColor" fill-opacity=".04" stroke="currentColor" stroke-opacity=".3"/><path class="qdna-life-pulse" d="M35 80 H58 L68 60 L80 101 L91 71 L101 80 H125" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path class="qdna-life-check" d="M58 80 L73 95 L103 65" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg><h2 data-life-title>Prove your identity</h2><p class="qdna-note">Confirm that your Mindling still controls both identity keys. This signs one fresh local challenge.</p><button type="button" data-local-proof>Check my identity</button><p class="qdna-note" data-local-status role="status"></p></div>
    <details class="qdna-trust"><summary>External verification</summary><div data-proof-import>${artifactInput('Respond to a verification request')}</div>
    ${reviewMarkup('response')}
    <details class="qdna-trust"><summary>Verify another identity</summary><div data-proof-verifier></div></details></details>`;
  const approval = bindApproval(root, signer, visual, 'response', signal);
  const clearFile = bindArtifactInput(root.querySelector('[data-proof-import]'), text => {
    void approval.prepare(() => signer.prepareProof(text), review =>
      `Identity: ${review.fingerprint}\nExpires: ${new Date(review.challengeExpiresAt).toLocaleTimeString()}\n${review.challengeDigest}`);
  }, message => { approval.invalidate(); approval.status.textContent = message; }, signal, () => approval.invalidate());
  const clearVerifier = bindProofVerifier(root.querySelector('[data-proof-verifier]'), visual, signal);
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
    status.textContent = 'Creating a fresh challenge…';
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
      if (active()) { symbol.dataset.state = 'error'; title.textContent = 'Identity check incomplete'; status.textContent = error.message; visual.setState('error'); }
    } finally { verifier.clear(); if (active()) local.disabled = !signer.available; }
  }, { signal });
  const invalidate = clear => { generation++; local.disabled = !signer.available; approval.invalidate(clear); if (clear !== false || title.textContent === 'Checking identity') { symbol.dataset.state = 'idle'; title.textContent = 'Prove your identity'; status.textContent = ''; local.textContent = 'Check my identity'; } };
  return { ...approval, invalidate, reset() { invalidate(); clearFile(); clearVerifier(); } };
}

function bindContentSigning(root, signer, visual, signal) {
  root.innerHTML = `
    <form class="qdna-form">
      <h2>Make it yours</h2><p class="qdna-note">Choose content, review the exact material, then approve both signatures.</p><label>Choose what to sign
        <select name="kind"><option value="message">Message</option><option value="mindling-text">Mindling-generated text</option><option value="document">Local document</option></select>
      </label>
      <label data-source-text>Message or content<textarea name="text" maxlength="65536"></textarea></label>
      <label data-source-file hidden>Document<input name="document" type="file"></label>
      <label>Why are you signing?<input name="purpose" maxlength="160" required></label>
      <button type="submit">Review content</button>
    </form>
    ${reviewMarkup('signature')}`;
  const form = root.querySelector('form');
  const result = document.createElement('div');
  result.className = 'qdna-result-card';
  result.hidden = true;
  result.innerHTML = '<h2>Successfully signed</h2><p>Classical signature · Valid<br>Quantum signature · Valid</p><button type="button" data-local-verify>Verify signed content</button><p class="qdna-note" data-local-result role="status"></p><p class="qdna-note">Saved to Quantum Timeline</p>';
  const exchange = root.querySelector('[data-exchange]');
  exchange.before(result);
  const sharing = document.createElement('details');
  sharing.className = 'qdna-trust';
  sharing.innerHTML = '<summary>Share externally</summary>';
  exchange.before(sharing);
  sharing.append(exchange);
  let material, signed, revision = 0;
  const approval = bindApproval(root, signer, visual, 'signature', signal, artifact => {
    signed = artifact; result.hidden = false; result.querySelector('[data-local-result]').textContent = '';
  });
  const invalidate = clear => { revision++; material = signed = null; result.hidden = true; approval.invalidate(true); };
  result.querySelector('button').addEventListener('click', async () => {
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
  }, { signal });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const { kind, text, document, purpose } = form.elements;
    const contentType = kind.value, selected = document.files[0], exact = text.value, reason = purpose.value.trim();
    const matches = () => kind.value === contentType && purpose.value.trim() === reason &&
      (contentType === 'document' ? selected === document.files[0] : text.value === exact);
    invalidate();
    void approval.prepare(async isCurrent => {
      const bytes = contentType === 'document' ? await readLocalFile(selected, MAX_DOCUMENT_BYTES) : utf8(exact);
      if (!isCurrent() || !matches()) throw Error('The material changed. Review it again.');
      material = bytes;
      return signer.prepareContent(bytes, contentType, reason);
    }, review => contentType === 'document' ? `${selected.name} · ${review.byteLength.toLocaleString()} bytes\nSHA-384 ${review.contentDigest}` : exact, matches);
  }, { signal });
  return { ...approval, invalidate, reset() { invalidate(); form.reset(); syncFields(); } };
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
  let revision = 0;
  async function load(refresh) {
    const active = ++revision;
    const valid = () => active === revision && !signal.aborted;
    list.replaceChildren();
    status.textContent = 'Checking local history…';
    try {
      if (refresh) {
        const identities = await db.listQdnaTimelines();
        if (!valid()) return;
        select.replaceChildren(...identities.map(anchor => new Option(anchor.mindlingId, anchor.fingerprint)));
        if (identities.some(anchor => anchor.fingerprint === current())) select.value = current();
      }
      const timeline = select.value && await verifyTimeline(await db.readQdnaTimeline(select.value));
      if (!valid()) return;
      status.textContent = timeline ? 'Signed history verified · Latest 5 events' : 'No local history yet.';
      if (!timeline) return;
      const { anchor, signed, observations } = timeline;
      const entries = [
        { title: anchor.activation === 'genesis' ? 'Genesis' : 'Migration', at: Date.parse(anchor.activatedAt), label: 'Signed V1 certificate' },
        ...[...signed, ...observations].sort((a, b) => a.at - b.at).map(event => ({
          title: EVENT_NAMES[event.kind], at: event.at, label: event.signatures ? 'Hybrid signed' : 'Local observation'
        }))
      ];
      for (const entry of entries.sort((a, b) => b.at - a.at).slice(0, 5)) {
        const item = document.createElement('li');
        const title = document.createElement('strong');
        const meta = document.createElement('small');
        title.textContent = entry.title;
        meta.textContent = `${new Date(entry.at).toLocaleString()} · ${entry.label}`;
        const marker=document.createElement('span'); marker.className='qdna-event-marker'; marker.textContent=entry.label==='Local observation'?'○':'◇'; marker.setAttribute('aria-hidden','true'); item.append(marker,title, meta);
        list.append(item);
      }
    } catch (error) { if (valid()) status.textContent = error.message; }
  }
  select.addEventListener('change', () => void load(false), { signal });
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
  const proof = bindProofSigning(root.querySelector('[data-v2-panel="proof"]'), signer, visual('proof'), signal, activeIdentity);
  const sign = bindContentSigning(root.querySelector('[data-v2-panel="sign"]'), signer, visual('sign'), signal);
  const timeline = bindTimeline(root.querySelector('[data-v2-panel="timeline"]'), db, () => activeIdentity()?.fingerprint, signal);
  signal.addEventListener('abort', () => signer.invalidate(), { once: true });
  return {
    show(mode) {
      if (mode !== activeMode) {
        const previous = activeMode;
        activeMode = mode;
        if (previous === 'proof') proof.invalidate(false);
        if (previous === 'sign') sign.invalidate(false);
      }
      sync();
      if (mode === 'timeline') void timeline();
    },
    hide() {
      const previous = activeMode;
      activeMode = null;
      if (previous === 'proof') proof.invalidate(false);
      if (previous === 'sign') sign.invalidate(false);
    },
    reset() { this.hide(); proof.reset(); sign.reset(); for(const key of Object.keys(states)) delete states[key]; },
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
