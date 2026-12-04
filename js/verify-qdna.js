import { QuantumHelix } from '../src/ui/quantum-helix.js';
import { bindCertificateVerifier } from '../src/ui/certificate-verifier.js';
import { bindProofVerifier, bindSignatureVerifier } from '../src/ui/qdna-artifact-tools.js';

const lifecycle = new AbortController();
const helix = new QuantumHelix(document.querySelector('[data-qdna-helix]'), lifecycle.signal);
const views = new Map([...document.querySelectorAll('[data-verify-mode]')].map(button => [
  button.dataset.verifyMode, { button, panel: document.getElementById(button.getAttribute('aria-controls')), state: 'idle' }
]));
let active = 'certificate';
function redraw() {
  const { state, result, trusted } = views.get(active);
  helix.setState(state, result);
  helix.setTrustedMatch(Boolean(trusted));
}
function visualFor(name) {
  const view = views.get(name);
  return {
    setState(state, result) {
      Object.assign(view, { state, result, trusted: false });
      if (active === name) redraw();
    },
    verificationStep: step => { if (active === name) helix.verificationStep(step); },
    setTrustedMatch(trusted) { view.trusted = trusted; if (active === name) helix.setTrustedMatch(trusted); }
  };
}
const certificate = visualFor('certificate');
bindCertificateVerifier(document.querySelector('[data-certificate-verifier]'), {
  ...certificate, beginVerification: () => certificate.setState('loading')
}, lifecycle.signal);
bindProofVerifier(views.get('proof').panel, visualFor('proof'), lifecycle.signal);
bindSignatureVerifier(views.get('signature').panel, visualFor('signature'), lifecycle.signal);
for (const [mode, { button }] of views) button.addEventListener('click', () => {
  active = mode;
  for (const [name, view] of views) {
    view.panel.hidden = name !== active;
    view.button.setAttribute('aria-pressed', String(name === active));
  }
  redraw();
}, { signal: lifecycle.signal });
helix.setVisible(true);
window.addEventListener('pagehide', event => {
  helix.setVisible(false);
  if (!event.persisted) lifecycle.abort();
});
window.addEventListener('pageshow', () => helix.setVisible(true));
