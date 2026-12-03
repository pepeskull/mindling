function signatureLabel(result) { return result == null ? '—' : result ? 'Valid' : 'Invalid'; }

export class QdnaPanel {
  constructor(onCheck, signal) {
    this.trigger = document.querySelector('[data-qdna-open]');
    this.dialog = document.querySelector('[data-qdna-panel]');
    this.find = selector => this.dialog.querySelector(selector);
    this.fingerprint = this.find('#qdna-fingerprint');
    this.feedback = this.find('[data-qdna-feedback]');
    this.trigger.addEventListener('click', () => {
      if (!this.dialog.open) this.dialog.showModal();
    }, { signal });
    this.find('[data-qdna-close]').addEventListener('click', () => this.dialog.close(), { signal });
    this.find('[data-qdna-check]').addEventListener('click', onCheck, { signal });
    this.find('[data-qdna-copy]').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(this.fingerprint.value);
        this.feedback.textContent = 'Fingerprint copied.';
      } catch {
        this.fingerprint.focus();
        this.fingerprint.select();
        this.feedback.textContent = 'Fingerprint selected. Use your device’s copy command.';
      }
    }, { signal });
    this.find('[data-qdna-export]').addEventListener('click', () => this.download(), { signal });
    signal.addEventListener('abort', () => this.hide(), { once: true });
  }

  update({ state, message, result, certificate }) {
    const active = state === 'verified' && result?.valid;
    this.trigger.hidden = false;
    this.certificate = active ? certificate : null;
    this.exportId = active ? result.manifest.mindlingId : null;
    this.find('[data-qdna-status]').textContent = active ? 'Hybrid identity · Certificate verified' :
      message || 'Checking local Q-DNA…';
    this.find('[data-qdna-status]').dataset.state = active ? 'verified' : state;
    this.find('[data-qdna-classical]').textContent = signatureLabel(result?.classical);
    this.find('[data-qdna-pq]').textContent = signatureLabel(result?.postQuantum);
    this.find('[data-qdna-check]').disabled = state === 'loading';
    this.find('[data-qdna-export]').disabled = !this.certificate;
    this.fingerprint.value = result?.valid ? result.manifest.qdnaFingerprint : '';
    this.find('[data-qdna-fingerprint]').hidden = !this.fingerprint.value;
    const activation = this.find('[data-qdna-activation]');
    activation.hidden = !result?.valid;
    activation.textContent = result?.valid ?
      `Version 1 · ${result.manifest.activation === 'genesis' ? 'Genesis' : 'Migration'} · ${new Date(result.manifest.activatedAt).toLocaleDateString()}` : '';
    this.feedback.textContent = '';
  }

  download() {
    if (!this.certificate) return;
    const url = URL.createObjectURL(new Blob([this.certificate, '\n'], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${this.exportId}-qdna-v1.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  hide() {
    this.dialog.close();
    this.trigger.hidden = true;
    this.certificate = null;
    this.exportId = null;
  }
}
