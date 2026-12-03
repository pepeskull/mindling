import { MAX_CERTIFICATE_BYTES, QDNA_FINGERPRINT, verifyQdnaCertificate } from '../src/identity/qdna-certificate.js';

const find = selector => document.querySelector(selector);
const input = find('#qdna-file');
const trusted = find('#trusted-fingerprint');
const status = find('[data-verify-status]');
const drop = find('[data-drop]');
let selection = 0, current = null;

function compareFingerprint() {
  const expected = trusted.value.trim().toLowerCase();
  const message = find('[data-comparison]');
  if (!expected || !current?.valid) message.textContent = '';
  else if (!QDNA_FINGERPRINT.test(expected)) message.textContent = 'Enter all 96 hexadecimal characters of the trusted fingerprint.';
  else message.textContent = expected === current.manifest.qdnaFingerprint ?
    'Matches the trusted fingerprint you entered.' : 'Does not match the trusted fingerprint you entered.';
}

async function check(files) {
  if (!files.length) return;
  const selected = ++selection;
  current = null;
  compareFingerprint();
  status.dataset.state = 'loading';
  status.textContent = 'Verifying locally…';
  find('[data-classical]').textContent = '—';
  find('[data-post-quantum]').textContent = '—';
  find('[data-certificate-details]').hidden = true;
  try {
    if (files.length !== 1) throw Error('Choose a single Q-DNA certificate.');
    const [file] = files;
    if (file.size > MAX_CERTIFICATE_BYTES) throw Error('Certificate exceeds the 16 KiB limit.');
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
    const result = await verifyQdnaCertificate(text);
    if (selected !== selection) return;
    current = result;
    status.dataset.state = result.valid ? 'verified' : 'error';
    status.textContent = result.valid ? 'Both signatures valid · Self-signed certificate' : 'Invalid certificate. A signature or identity binding failed.';
    find('[data-classical]').textContent = result.classical ? 'Valid' : 'Invalid';
    find('[data-post-quantum]').textContent = result.postQuantum ? 'Valid' : 'Invalid';
    if (result.valid) {
      find('[data-certificate-details]').hidden = false;
      find('[data-mindling-id]').textContent = result.manifest.mindlingId;
      find('[data-version]').textContent = String(result.manifest.version);
      find('[data-fingerprint]').textContent = result.manifest.qdnaFingerprint;
    }
    compareFingerprint();
  } catch (error) {
    if (selected !== selection) return;
    status.dataset.state = 'error';
    status.textContent = error instanceof TypeError ? 'The file could not be decoded or verified.' : error.message;
  }
}

input.addEventListener('change', () => {
  void check(Array.from(input.files));
  input.value = '';
});
trusted.addEventListener('input', compareFingerprint);
drop.addEventListener('dragover', event => { event.preventDefault(); drop.dataset.dragging = ''; });
drop.addEventListener('dragleave', event => { if (!drop.contains(event.relatedTarget)) delete drop.dataset.dragging; });
drop.addEventListener('drop', event => {
  event.preventDefault();
  delete drop.dataset.dragging;
  void check(Array.from(event.dataTransfer.files));
});
