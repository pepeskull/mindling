import { MAX_CERTIFICATE_BYTES, QDNA_FINGERPRINT, verifyQdnaCertificate } from '../src/identity/qdna-certificate.js';
import { QuantumHelix } from '../src/ui/quantum-helix.js';
import { signatureLabel } from '../src/ui/qdna-view.js';

const find = selector => document.querySelector(selector);
const input = find('#qdna-file');
const trusted = find('#trusted-fingerprint');
const status = find('[data-verify-status]');
const drop = find('[data-drop]');
const lifecycle = new AbortController();
const helix = new QuantumHelix(find('[data-qdna-helix]'), lifecycle.signal);
helix.setVisible(true);
window.addEventListener('pagehide', event => {
  helix.setVisible(false);
  if (!event.persisted) lifecycle.abort();
});
window.addEventListener('pageshow', () => helix.setVisible(true));
let selection = 0, current = null, pending = null, checking = false;

function compareFingerprint() {
  const expected = trusted.value.trim().toLowerCase();
  const message = find('[data-comparison]');
  if (!expected || !current?.valid) message.textContent = '';
  else if (!QDNA_FINGERPRINT.test(expected)) message.textContent = 'Enter all 96 hexadecimal characters of the trusted fingerprint.';
  else message.textContent = expected === current.manifest.qdnaFingerprint ?
    'Matches the trusted fingerprint you entered.' : 'Does not match the trusted fingerprint you entered.';
}

function select(files) {
  if (!files.length) return;
  pending = { files, selected: ++selection };
  current = null;
  compareFingerprint();
  status.dataset.state = 'loading';
  status.textContent = 'Verifying locally…';
  find('[data-classical]').textContent = '—';
  find('[data-post-quantum]').textContent = '—';
  find('[data-certificate-details]').hidden = true;
  find('[data-cert-signatures]').hidden = false;
  helix.setState('loading');
  if (!checking) void verifySelection();
}

async function verifySelection() {
  checking = true;
  while (pending) {
    const job = pending;
    pending = null;
    await check(job);
  }
  checking = false;
}

async function check({ files, selected }) {
  try {
    if (files.length !== 1) throw Error('Choose a single Q-DNA certificate.');
    const [file] = files;
    if (file.size > MAX_CERTIFICATE_BYTES) throw Error('Certificate exceeds the 16 KiB limit.');
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
    if (selected !== selection) return;
    if (!globalThis.crypto?.subtle) {
      status.dataset.state = 'unavailable';
      status.textContent = 'Verification unavailable. Web Crypto requires a secure browser context.';
      helix.setState('unavailable');
      return;
    }
    const result = await verifyQdnaCertificate(text, step => {
      if (selected !== selection) return;
      if (step.valid !== undefined) {
        if (step.phase === 'classical') find('[data-classical]').textContent = signatureLabel(step.valid);
        if (step.phase === 'postQuantum') find('[data-post-quantum]').textContent = signatureLabel(step.valid);
      }
      helix.verificationStep(step);
    });
    if (selected !== selection) return;
    current = result;
    status.dataset.state = result.valid ? 'verified' : 'error';
    status.textContent = result.valid ? 'Valid self-signed certificate' : 'Invalid certificate';
    find('[data-classical]').textContent = signatureLabel(result.classical);
    find('[data-post-quantum]').textContent = signatureLabel(result.postQuantum);
    if (result.valid) {
      find('[data-certificate-details]').hidden = false;
      find('[data-mindling-id]').textContent = result.manifest.mindlingId;
      find('[data-version]').textContent = String(result.manifest.version);
      find('[data-fingerprint]').textContent = result.manifest.qdnaFingerprint;
    }
    compareFingerprint();
    helix.setState(result.valid ? 'verified' : 'error', result);
  } catch (error) {
    if (selected !== selection) return;
    status.dataset.state = 'error';
    status.textContent = error instanceof TypeError ? 'Invalid certificate. The file could not be decoded.' : `Invalid certificate. ${error.message}`;
    helix.setState('error');
  }
}

input.addEventListener('change', () => {
  select(Array.from(input.files));
  input.value = '';
});
trusted.addEventListener('input', compareFingerprint);
drop.addEventListener('dragover', event => { event.preventDefault(); drop.dataset.dragging = ''; });
drop.addEventListener('dragleave', event => { if (!drop.contains(event.relatedTarget)) delete drop.dataset.dragging; });
drop.addEventListener('drop', event => {
  event.preventDefault();
  delete drop.dataset.dragging;
  select(Array.from(event.dataTransfer.files));
});
