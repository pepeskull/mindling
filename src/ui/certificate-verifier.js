import { MAX_CERTIFICATE_BYTES, QDNA_FINGERPRINT, verifyQdnaCertificate } from '../identity/qdna-certificate.js';

export function signatureLabel(result) { return result == null ? '—' : result ? 'Valid' : 'Invalid'; }

export function bindCertificateVerifier(root, visual, signal, { compact = false } = {}) {
  const find = selector => root.querySelector(selector);
  const input = find('[data-certificate-file]');
  const trusted = find('[data-trusted-fingerprint]');
  const status = find('[data-verify-status]');
  const comparison = find('[data-comparison]');
  const drop = find('[data-drop]');
  let selection = 0, current = null, pending = null, checking = false;
  const isCurrent = selected => !signal.aborted && selected === selection;

  function compareFingerprint() {
    const expected = trusted.value.trim().toLowerCase();
    const matched = current?.valid === true && expected === current.manifest.qdnaFingerprint;
    comparison.toggleAttribute('data-match', matched);
    if (!expected || !current?.valid) comparison.textContent = '';
    else if (!QDNA_FINGERPRINT.test(expected)) comparison.textContent = 'Enter all 96 hexadecimal characters of the trusted fingerprint.';
    else if (matched) comparison.textContent = compact ? 'Fingerprint matched' : 'Matches the trusted fingerprint you entered.';
    else comparison.textContent = compact ? 'Fingerprint mismatch' : 'Does not match the trusted fingerprint you entered.';
    visual.setTrustedMatch(matched, current);
  }

  function clearResults() {
    current = null;
    find('[data-classical]').textContent = '—';
    find('[data-post-quantum]').textContent = '—';
    find('[data-certificate-details]').hidden = true;
    const identity = find('[data-mindling-id]');
    identity.textContent = '';
    identity.hidden = true;
    find('[data-version]').textContent = '';
    find('[data-fingerprint]').textContent = '';
    compareFingerprint();
  }

  function select(files) {
    if (!files.length) return;
    pending = { files, selected: ++selection };
    clearResults();
    status.hidden = false;
    status.dataset.state = 'loading';
    status.textContent = 'Verifying locally…';
    find('[data-cert-signatures]').hidden = false;
    visual.beginVerification();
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
      if (!isCurrent(selected)) return;
      if (!globalThis.crypto?.subtle) {
        status.dataset.state = 'unavailable';
        status.textContent = 'Verification unavailable. Web Crypto requires a secure browser context.';
        visual.setState('unavailable');
        return;
      }
      const result = await verifyQdnaCertificate(text, step => {
        if (!isCurrent(selected)) return;
        if (step.valid !== undefined) {
          if (step.phase === 'classical') find('[data-classical]').textContent = signatureLabel(step.valid);
          if (step.phase === 'postQuantum') find('[data-post-quantum]').textContent = signatureLabel(step.valid);
        }
        visual.verificationStep(step);
      });
      if (!isCurrent(selected)) return;
      current = result;
      status.dataset.state = result.valid ? 'verified' : 'error';
      status.textContent = result.valid ? 'Valid self-signed certificate' : 'Invalid certificate';
      find('[data-classical]').textContent = signatureLabel(result.classical);
      find('[data-post-quantum]').textContent = signatureLabel(result.postQuantum);
      if (result.valid) {
        find('[data-certificate-details]').hidden = false;
        const identity = find('[data-mindling-id]');
        identity.textContent = result.manifest.mindlingId;
        identity.hidden = false;
        find('[data-version]').textContent = String(result.manifest.version);
        find('[data-fingerprint]').textContent = result.manifest.qdnaFingerprint;
      }
      visual.setState(status.dataset.state, result);
      compareFingerprint();
    } catch (error) {
      if (!isCurrent(selected)) return;
      status.dataset.state = 'error';
      status.textContent = error instanceof TypeError ? 'Invalid certificate. The file could not be decoded.' : `Invalid certificate. ${error.message}`;
      visual.setState('error');
    }
  }

  input.addEventListener('change', () => {
    select(Array.from(input.files));
    input.value = '';
  }, { signal });
  trusted.addEventListener('input', compareFingerprint, { signal });
  drop.addEventListener('dragover', event => { event.preventDefault(); drop.dataset.dragging = ''; }, { signal });
  drop.addEventListener('dragleave', event => { if (!drop.contains(event.relatedTarget)) delete drop.dataset.dragging; }, { signal });
  drop.addEventListener('drop', event => {
    event.preventDefault();
    delete drop.dataset.dragging;
    select(Array.from(event.dataTransfer.files));
  }, { signal });

  return {
    reset() {
      selection++;
      pending = null;
      input.value = '';
      trusted.value = '';
      clearResults();
      status.hidden = true;
      find('[data-cert-signatures]').hidden = true;
    }
  };
}
