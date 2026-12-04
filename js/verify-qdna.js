import { QuantumHelix } from '../src/ui/quantum-helix.js';
import { bindCertificateVerifier } from '../src/ui/certificate-verifier.js';

const lifecycle = new AbortController();
const helix = new QuantumHelix(document.querySelector('[data-qdna-helix]'), lifecycle.signal);
bindCertificateVerifier(document.querySelector('[data-certificate-verifier]'), {
  beginVerification: () => helix.setState('loading'),
  setState: (state, result) => helix.setState(state, result),
  verificationStep: step => helix.verificationStep(step),
  setTrustedMatch: matched => helix.setTrustedMatch(matched)
}, lifecycle.signal);
helix.setVisible(true);
window.addEventListener('pagehide', event => {
  helix.setVisible(false);
  if (!event.persisted) lifecycle.abort();
});
window.addEventListener('pageshow', () => helix.setVisible(true));
