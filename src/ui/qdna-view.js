import { QuantumHelix } from './quantum-helix.js';
import { bindCertificateVerifier, signatureLabel } from './certificate-verifier.js';

export class QdnaView {
  constructor(root, onCheck, signal) {
    this.root = root;
    this.find = selector => root.querySelector(selector);
    this.helix = new QuantumHelix(this.find('[data-qdna-helix]'), signal);
    this.fingerprint = this.find('#qdna-fingerprint');
    this.feedback = this.find('[data-qdna-feedback]');
    this.importer = bindCertificateVerifier(this.find('[data-certificate-verifier]'), {
      beginVerification: () => {
        this.showingCertificate = true;
        this.helix.setState('loading');
      },
      setState: (state, result) => {
        if (this.showingCertificate) this.helix.setState(state, result);
      },
      verificationStep: step => {
        if (this.showingCertificate) this.helix.verificationStep(step);
      },
      setTrustedMatch: (matched, result) => {
        if (matched && !this.showingCertificate) {
          this.showingCertificate = true;
          this.helix.setState('verified', result);
        }
        if (this.showingCertificate) this.helix.setTrustedMatch(matched);
      }
    }, signal);
    this.find('[data-qdna-check]').addEventListener('click', () => {
      this.showingCertificate = false;
      this.helix.setTrustedMatch(false);
      onCheck();
    }, { signal });
    this.find('[data-qdna-copy]').addEventListener('click', async () => {
      const fingerprint = this.fingerprint.textContent;
      try {
        await navigator.clipboard.writeText(fingerprint);
        if (this.fingerprint.textContent === fingerprint) this.feedback.textContent = 'Fingerprint copied.';
      } catch {
        if (this.fingerprint.textContent !== fingerprint) return;
        const range = document.createRange();
        range.selectNodeContents(this.fingerprint);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        this.feedback.textContent = 'Fingerprint selected. Use your device’s copy command.';
      }
    }, { signal });
    this.find('[data-qdna-export]').addEventListener('click', () => this.download(), { signal });
    signal.addEventListener('abort', () => this.setVisible(false), { once: true });
  }

  setVisible(visible) {
    this.root.hidden = !visible;
    this.helix.setVisible(visible);
  }

  progress(step) {
    if (step.valid !== undefined) {
      if (step.phase === 'classical') this.find('[data-qdna-classical]').textContent = signatureLabel(step.valid);
      if (step.phase === 'postQuantum') this.find('[data-qdna-pq]').textContent = signatureLabel(step.valid);
    }
    if (!this.showingCertificate) this.helix.verificationStep(step);
  }

  update({ state, message, result, certificate }, mindlingId) {
    if (this.mindlingId !== mindlingId) {
      this.mindlingId = mindlingId;
      this.showingCertificate = false;
      this.importer.reset();
    }
    const active = state === 'verified' && result?.valid;
    this.find('[data-qdna-mindling]').textContent = mindlingId;
    this.certificate = active ? certificate : null;
    this.exportId = active ? result.manifest.mindlingId : null;
    this.find('[data-qdna-status]').textContent = active ? 'Hybrid identity verified' : message || 'Verifying Q-DNA…';
    this.find('[data-qdna-status]').dataset.state = active ? 'verified' : state;
    this.find('[data-qdna-classical]').textContent = signatureLabel(result?.classical);
    this.find('[data-qdna-pq]').textContent = signatureLabel(result?.postQuantum);
    this.find('[data-qdna-check]').disabled = state === 'loading';
    this.find('[data-qdna-export]').disabled = !this.certificate;
    this.fingerprint.textContent = result?.valid ? result.manifest.qdnaFingerprint : '';
    this.find('[data-qdna-fingerprint]').hidden = !this.fingerprint.textContent;
    const activation = this.find('[data-qdna-activation]');
    activation.hidden = !result?.valid;
    activation.textContent = result?.valid ?
      `${result.manifest.activation === 'genesis' ? 'Genesis' : 'Migration'} · ${new Date(result.manifest.activatedAt).toLocaleDateString()} · Certificate v${result.manifest.version}` : '';
    this.feedback.textContent = '';
    if (!this.showingCertificate) this.helix.setState(active ? 'verified' : state, result);
  }

  download() {
    if (!this.certificate) return;
    const url = URL.createObjectURL(new Blob([this.certificate, '\n'], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${this.exportId}-qdna-v1.json`;
    link.click();
    this.feedback.textContent = 'Certificate download started.';
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
