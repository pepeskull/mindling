import { MAX_DOCUMENT_BYTES } from '../identity/qdna-envelope.js';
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

function bindApproval(root, signer, visual, label, signal) {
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
      status.textContent = 'Both signatures saved. Ready to export.';
      status.dataset.state = 'verified';
      visual.setState('verified', { classical: true, postQuantum: true });
    } catch (error) {
      if (active()) { status.textContent = error.message; status.dataset.state = 'error'; visual.setState('error'); }
    } finally { if (active()) { review = null; panel.hidden = true; approve.disabled = false; } }
  }, { signal });
  return { invalidate, prepare, status };
}

function bindProofSigning(root, signer, visual, signal) {
  root.innerHTML = `
    <p class="qdna-note">A fresh challenge demonstrates current possession of both Q-DNA keys only.</p>
    <div data-proof-import>${artifactInput('Import challenge to sign')}</div>
    ${reviewMarkup('response')}
    <details class="qdna-trust"><summary>Create or verify a challenge</summary><div data-proof-verifier></div></details>`;
  const approval = bindApproval(root, signer, visual, 'response', signal);
  const clearFile = bindArtifactInput(root.querySelector('[data-proof-import]'), text => {
    void approval.prepare(() => signer.prepareProof(text), review =>
      `Identity: ${review.fingerprint}\nExpires: ${new Date(review.challengeExpiresAt).toLocaleTimeString()}\n${review.challengeDigest}`);
  }, message => { approval.invalidate(); approval.status.textContent = message; }, signal, () => approval.invalidate());
  const clearVerifier = bindProofVerifier(root.querySelector('[data-proof-verifier]'), visual, signal);
  return { ...approval, reset() { approval.invalidate(); clearFile(); clearVerifier(); } };
}

function bindContentSigning(root, signer, visual, signal) {
  root.innerHTML = `
    <form class="qdna-form">
      <label>What are you signing?
        <select name="kind"><option value="message">Message</option><option value="mindling-text">Mindling-generated text</option><option value="document">Local document</option></select>
      </label>
      <label data-source-text>Exact text<textarea name="text" maxlength="65536"></textarea></label>
      <label data-source-file hidden>Document<input name="document" type="file"></label>
      <label>Signing purpose<input name="purpose" maxlength="160" required></label>
      <button type="submit">Review</button>
    </form>
    ${reviewMarkup('signature')}`;
  const form = root.querySelector('form');
  const approval = bindApproval(root, signer, visual, 'signature', signal);
  const syncFields = () => {
    const file = form.elements.kind.value === 'document';
    root.querySelector('[data-source-text]').hidden = file;
    root.querySelector('[data-source-file]').hidden = !file;
  };
  for (const event of ['input', 'change']) form.addEventListener(event, () => {
    approval.invalidate();
    syncFields();
  }, { signal });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const { kind, text, document, purpose } = form.elements;
    const contentType = kind.value, selected = document.files[0], exact = text.value, reason = purpose.value.trim();
    const matches = () => kind.value === contentType && purpose.value.trim() === reason &&
      (contentType === 'document' ? selected === document.files[0] : text.value === exact);
    void approval.prepare(async isCurrent => {
      const bytes = contentType === 'document' ? await readLocalFile(selected, MAX_DOCUMENT_BYTES) : utf8(exact);
      if (!isCurrent() || !matches()) throw Error('The material changed. Review it again.');
      return signer.prepareContent(bytes, contentType, reason);
    }, review => contentType === 'document' ? `${selected.name} · ${review.byteLength.toLocaleString()} bytes\nSHA-384 ${review.contentDigest}` : exact, matches);
  }, { signal });
  return { ...approval, reset() { approval.invalidate(); form.reset(); syncFields(); } };
}

const EVENT_NAMES = {
  'first-verification': 'First observed certificate verification',
  'proof-of-life': 'Proof of Life response signed',
  'quantum-signature': 'Quantum Signature created',
  'neural-legacy': 'Neural Legacy'
};

function bindTimeline(root, db, current, signal) {
  root.innerHTML = `
    <label>Identity<select data-timeline-identity></select></label>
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
      status.textContent = timeline ? 'Signed history verified' : 'No local history yet.';
      if (!timeline) return;
      const { anchor, signed, observations } = timeline;
      const entries = [
        { title: anchor.activation === 'genesis' ? 'Genesis' : 'Migration', at: Date.parse(anchor.activatedAt), label: 'Signed V1 certificate' },
        ...[...signed, ...observations].sort((a, b) => a.at - b.at).map(event => ({
          title: EVENT_NAMES[event.kind], at: event.at, label: event.signatures ? 'Hybrid signed' : 'Local observation'
        }))
      ];
      for (const entry of entries) {
        const item = document.createElement('li');
        const title = document.createElement('strong');
        const meta = document.createElement('small');
        title.textContent = entry.title;
        meta.textContent = `${new Date(entry.at).toLocaleString()} · ${entry.label}`;
        item.append(title, meta);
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
  const proof = bindProofSigning(root.querySelector('[data-v2-panel="proof"]'), signer, visual('proof'), signal);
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
    reset() { this.hide(); proof.reset(); sign.reset(); },
    updateControls() {
      const allowed = signer.available;
      for (const control of root.querySelectorAll('[data-proof-import] :is(input,textarea,button), [data-v2-panel="sign"] form :is(input,select,textarea,button)')) {
        control.disabled = !allowed;
      }
      for (const note of root.querySelectorAll('[data-v2-unavailable]')) note.hidden = allowed;
    }
  };
}
