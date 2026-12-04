import { FINGERPRINT, MAX_ARTIFACT_BYTES, MAX_DOCUMENT_BYTES, parseArtifact, verifyContent } from '../identity/qdna-envelope.js';
import { utf8 } from '../identity/qdna-crypto.js';
import { ProofOfLifeVerifier } from '../identity/qdna-proof-of-life.js';

const artifactInput = label => `
  <label>${label}<input type="file" data-artifact-file accept=".json,application/json"></label>
  <details class="qdna-trust"><summary>Advanced · Paste JSON</summary>
    <textarea data-artifact-paste maxlength="${MAX_ARTIFACT_BYTES}" aria-label="Artifact JSON"></textarea>
    <button type="button" data-artifact-use>Use pasted JSON</button>
  </details>`;

export async function readLocalFile(file, maximum) {
  if (!file || file.size < 1 || file.size > maximum) throw Error(`Choose a file up to ${maximum / 1024} KiB.`);
  return new Uint8Array(await file.arrayBuffer());
}

export function bindArtifactInput(root, accept, report, signal, onEdit) {
  const file = root.querySelector('[data-artifact-file]');
  const paste = root.querySelector('[data-artifact-paste]');
  let version = 0;
  paste.addEventListener('input', () => { version++; onEdit?.(); }, { signal });
  file.addEventListener('change', async () => {
    const chosen = file.files[0];
    file.value = '';
    if (!chosen) return;
    onEdit?.();
    const current = ++version;
    try {
      const bytes = await readLocalFile(chosen, MAX_ARTIFACT_BYTES);
      if (current === version && !signal.aborted) accept(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
    } catch (error) { if (current === version && !signal.aborted) report(error.message); }
  }, { signal });
  root.querySelector('[data-artifact-use]').addEventListener('click', () => {
    version++;
    accept(paste.value);
  }, { signal });
  return () => { version++; paste.value = ''; file.value = ''; };
}

export function exchangeMarkup(label) {
  return `<div class="qdna-exchange" data-exchange hidden>
    <button type="button" data-exchange-download>Export ${label}</button>
    <details class="qdna-trust"><summary>Advanced</summary><button type="button" data-exchange-copy>Copy JSON</button></details>
    <textarea data-exchange-value class="sr-only" tabindex="-1" readonly aria-label="Export JSON"></textarea>
  </div>`;
}

export function bindExchange(root, label, status, signal) {
  const wrapper = root.querySelector('[data-exchange]');
  const output = wrapper.querySelector('[data-exchange-value]');
  wrapper.querySelector('[data-exchange-download]').addEventListener('click', () => {
    if (!output.value) return;
    const url = URL.createObjectURL(new Blob([output.value, '\n'], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `mindling-${label}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, { signal });
  wrapper.querySelector('[data-exchange-copy]').addEventListener('click', async () => {
    const text = output.value;
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      if (output.value === text && !signal.aborted) status.textContent = 'JSON copied.';
    } catch {
      if (output.value !== text || signal.aborted) return;
      output.classList.remove('sr-only');
      output.focus();
      output.select();
      status.textContent = 'JSON selected for copying.';
    }
  }, { signal });
  return value => {
    output.value = value;
    output.classList.add('sr-only');
    wrapper.hidden = !value;
  };
}

function showResult(status, message, state, visual, result) {
  status.textContent = message;
  status.dataset.state = state;
  visual.setState(state, result);
}

export function bindProofVerifier(root, visual, signal) {
  root.innerHTML = `
    <form class="qdna-form">
      <label>Previously trusted fingerprint<input name="fingerprint" required spellcheck="false" maxlength="96"></label>
      <label>Challenge purpose<input name="purpose" required maxlength="160" placeholder="Confirm current key possession"></label>
      <button type="submit">Create challenge</button>
    </form>
    ${exchangeMarkup('challenge')}
    <div data-proof-response>${artifactInput('Import signed response')}</div>
    <p class="qdna-note" data-state="idle" role="status">Challenges expire after five minutes and belong to this tab.</p>`;
  const verifier = new ProofOfLifeVerifier();
  const form = root.querySelector('form');
  const status = root.querySelector('[role="status"]');
  const publish = bindExchange(root, 'challenge', status, signal);
  let revision = 0, checking = false;
  form.addEventListener('submit', event => {
    event.preventDefault();
    revision++;
    publish('');
    verifier.clear();
    try {
      const { fingerprint, purpose } = form.elements;
      publish(verifier.create(fingerprint.value.trim().toLowerCase(), purpose.value.trim()));
      showResult(status, 'Challenge ready. Share it with the key holder.', 'idle', visual);
    } catch (error) { showResult(status, error.message, 'error', visual); }
  }, { signal });
  const clearInput = bindArtifactInput(root.querySelector('[data-proof-response]'), async text => {
    if (checking) return;
    checking = true;
    const current = ++revision;
    const active = () => current === revision && !signal.aborted;
    showResult(status, 'Checking the original challenge and both signatures…', 'loading', visual);
    try {
      const result = await verifier.verify(text, step => { if (active()) visual.verificationStep(step); });
      if (!active()) return;
      publish('');
      showResult(status, 'Current key possession verified for this challenge.', 'verified', visual, result);
      visual.setTrustedMatch(true);
    } catch (error) { if (active()) showResult(status, error.message, 'error', visual); }
    finally { checking = false; }
  }, message => showResult(status, message, 'error', visual), signal);
  return () => {
    revision++;
    verifier.clear();
    form.reset();
    clearInput();
    publish('');
    status.textContent = 'Challenges expire after five minutes and belong to this tab.';
    status.dataset.state = 'idle';
  };
}

export function bindSignatureVerifier(root, visual, signal) {
  root.innerHTML = `
    <div data-signature-import>${artifactInput('Import Quantum Signature')}</div>
    <form class="qdna-form" hidden>
      <p class="qdna-note" data-signature-purpose></p>
      <label data-document-field hidden>Original document<input name="document" type="file"></label>
      <label data-text-field hidden>Exact original text<textarea name="text" maxlength="65536"></textarea></label>
      <label>Trusted fingerprint (optional)<small>Leave empty unless you already know the full 96-character fingerprint.</small><input name="trusted" spellcheck="false" maxlength="96"></label>
      <button type="submit">Verify signature</button>
    </form>
    <p class="qdna-note" data-state="idle" role="status"></p>`;
  const form = root.querySelector('form');
  const status = root.querySelector('[role="status"]');
  let artifact, revision = 0;
  const clear = () => { revision++; artifact = null; form.reset(); form.hidden = true; };
  const clearInput = bindArtifactInput(root.querySelector('[data-signature-import]'), text => {
    clear();
    try {
      const candidate = parseArtifact(text);
      if (candidate.kind !== 'quantum-signature') throw Error('Choose a Quantum Signature artifact.');
      artifact = candidate;
      const document = artifact.payload.contentType === 'document';
      root.querySelector('[data-document-field]').hidden = !document;
      root.querySelector('[data-text-field]').hidden = document;
      root.querySelector('[data-signature-purpose]').textContent = `Purpose: ${artifact.payload.purpose}`;
      form.hidden = false;
      showResult(status, 'Provide the original content to verify both signatures.', 'idle', visual);
    } catch (error) { showResult(status, error.message, 'error', visual); }
  }, message => { clear(); showResult(status, message, 'error', visual); }, signal);
  form.addEventListener('input', () => {
    revision++;
    showResult(status, '', 'idle', visual);
  }, { signal });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!artifact) return;
    const current = ++revision;
    const active = () => current === revision && !signal.aborted;
    const selected = artifact;
    const expected = form.elements.trusted.value.trim().toLowerCase();
    showResult(status, 'Verifying the content and both signatures…', 'loading', visual);
    try {
      if (expected && !FINGERPRINT.test(expected)) throw Error('Enter the complete trusted fingerprint.');
      const bytes = selected.payload.contentType === 'document' ?
        await readLocalFile(form.elements.document.files[0], MAX_DOCUMENT_BYTES) : utf8(form.elements.text.value);
      const result = await verifyContent(selected, bytes, step => { if (active()) visual.verificationStep(step); });
      if (!active()) return;
      const match = expected && expected === result.manifest.qdnaFingerprint;
      const verdict = !expected ? 'Both signatures valid. Identity is self-signed.' :
        match ? 'Both signatures valid. Trusted fingerprint matched.' : 'Both signatures valid. Trusted fingerprint mismatch.';
      showResult(status, verdict, 'verified', visual, result);
      visual.setTrustedMatch(Boolean(match));
    } catch (error) { if (active()) showResult(status, error.message, 'error', visual); }
  }, { signal });
  return () => { clearInput(); clear(); status.textContent = ''; status.dataset.state = 'idle'; };
}

export { artifactInput };
