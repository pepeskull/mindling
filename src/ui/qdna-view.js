import { QuantumHelix } from './quantum-helix.js';
import { bindCertificateVerifier, signatureLabel } from './certificate-verifier.js';
import { bindLivingIdentity } from './qdna-living-tools.js';
import { inspectMemoryIntegrity } from '../identity/qdna-memory-seal.js';
import { renderSealDetail, sealLabel } from './memory-seal-detail.js';
import {bindPassport} from './qdna-passport-view.js';
import {bindMigrationExport} from './qdna-migration-view.js';

export class QdnaView {
  constructor(root, onCheck, signal, { db, activeMindling, activeName = () => '', activeStage = () => null }) {
    this.root = root;
    this.memorySealDb = db; this.memorySealMindling = activeMindling;
    this.selectedSealId = null;
    this.find = selector => root.querySelector(selector);
    this.helix = new QuantumHelix(this.find('[data-qdna-helix]'), signal);
    this.focus = this.find('[data-core-focus]');
    this.focus.addEventListener('click', () => this.setFocus(this.focus.getAttribute('aria-pressed') !== 'true'), { signal });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') this.setFocus(false); }, { signal });
    for (const button of root.querySelectorAll('[data-camera]')) button.addEventListener('click', async () => {
      const status = this.find('[data-camera-status]');
      try { await this.helix.ready; if (signal.aborted || root.hidden) return; const action = button.dataset.camera; this.helix.cameraAction(action); status.textContent = ''; } catch (error) { status.textContent = error.message; }
    }, { signal });
    this.fingerprint = this.find('#qdna-fingerprint');
    this.feedback = this.find('[data-qdna-feedback]');
    this.copy = this.find('[data-qdna-copy]');
    this.mode = 'identity';
    this.localVisual = { state: 'unavailable' };
    this.importedVisual = { state: 'idle' };
    this.importedButton = this.find('[data-qdna-mode="certificate"]');
    this.v2Panels = new Map([
      ['proof', this.find('#qdna-proof')], ['sign', this.find('#qdna-sign')], ['timeline', this.find('#qdna-timeline')], ['exchange', this.find('#qdna-exchange-panel')]
    ]);
    this.living = bindLivingIdentity(root, db, () => {
      const id = activeMindling();
      const fingerprint = this.localVisual.result?.manifest.qdnaFingerprint;
      return id && id === this.mindlingId && this.localVisual.state === 'verified' && fingerprint ? { id, fingerprint } : null;
    }, (visual, step) => {
      if (step) this.helix.verificationStep(step);
      else { this.helix.setState(visual.state, visual.result); this.helix.setTrustedMatch(Boolean(visual.trusted)); }
    }, signal);
    this.activeName=activeName;this.activeStage=activeStage;
    this.passport=bindPassport(this.find('#qdna-passport-panel'),db,()=>{
      const id=activeMindling(),fingerprint=this.localVisual.result?.manifest.qdnaFingerprint;
      return !root.hidden&&this.mode==='passport'&&id&&id===this.mindlingId&&this.localVisual.state==='verified'&&fingerprint?{id,fingerprint}:null;
    },signal);
    this.migration=bindMigrationExport(this.find('#qdna-migration-panel'),db,()=>{
      const id=activeMindling(),fingerprint=this.localVisual.result?.manifest.qdnaFingerprint;
      return !root.hidden&&this.mode==='migration'&&id&&id===this.mindlingId&&this.localVisual.state==='verified'&&fingerprint?{id,fingerprint}:null;
    },signal);
    this.importer = bindCertificateVerifier(this.find('[data-certificate-verifier]'), {
      beginVerification: () => {
        this.importedVisual = { state: 'loading' };
        this.importedButton.hidden = false;
        this.setMode('certificate');
      },
      setState: (state, result) => {
        this.importedVisual = { state, result };
        if (this.mode === 'certificate') this.syncHelix();
      },
      verificationStep: step => {
        if (this.mode === 'certificate') this.helix.verificationStep(step);
      },
      setTrustedMatch: matched => {
        this.importedTrusted = matched;
        if (this.mode === 'certificate') this.helix.setTrustedMatch(matched);
      }
    }, signal, { compact: true });
    const exchange = this.find('#qdna-exchange-panel');
    const certificate = this.find('.qdna-toolbar');
    const importDetails = certificate.querySelector('details');
    exchange.querySelector('[data-exchange-work]').prepend(certificate);
    certificate.hidden = false;
    importDetails.open = false;
    importDetails.querySelector('summary').textContent = 'Import identity certificate';
    for (const button of root.querySelectorAll('[data-qdna-mode]')) {
      button.addEventListener('click', () => this.setMode(button.dataset.qdnaMode), { signal });
    }
    this.find('[data-seal-memory]').addEventListener('change',event=>{this.selectedSealId=event.target.value;this.renderSelectedSeal();},{signal});
    this.find('[data-qdna-check]').addEventListener('click', event => { this.explicitCheck = true; onCheck(event); }, { signal });
    this.copy.addEventListener('click', async () => {
      const fingerprint = this.fingerprint.textContent;
      try {
        await navigator.clipboard.writeText(fingerprint);
        if (this.fingerprint.textContent !== fingerprint || signal.aborted) return;
        this.feedback.textContent = 'Fingerprint copied.';
        this.copy.textContent = 'Copied';
        clearTimeout(this.copyTimer);
        this.copyTimer = setTimeout(() => { this.copy.textContent = 'Copy'; }, 1500);
      } catch {
        if (this.fingerprint.textContent !== fingerprint || signal.aborted) return;
        this.find('[data-qdna-details]').open = true;
        const range = document.createRange();
        range.selectNodeContents(this.fingerprint);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        this.feedback.textContent = 'Fingerprint selected. Use your device’s copy command.';
      }
    }, { signal });
    this.find('[data-qdna-export]').addEventListener('click', () => this.download(), { signal });
    signal.addEventListener('abort', () => {
      clearTimeout(this.copyTimer);
      this.setVisible(false);
    }, { once: true });
  }

  setFocus(value) {
    this.root.classList.toggle('qdna-focus', value);
    this.focus.setAttribute('aria-pressed', String(value));
    this.focus.textContent = value ? 'Exit focus' : 'Focus';
  }

  drawImprint(fingerprint) {
    if(this.imprintFingerprint===fingerprint)return;
    this.imprintFingerprint=fingerprint;
    const svg = this.find('[data-imprint]'),passportSvg=this.find('[data-passport-imprint]'); svg.replaceChildren();passportSvg.replaceChildren();
    if (!/^[a-f0-9]{96}$/i.test(fingerprint)) return;
    for (let i=0;i<16;i++) { const n=parseInt(fingerprint.slice(i*6,i*6+6),16); const c=document.createElementNS('http://www.w3.org/2000/svg','circle'); for(const [k,val] of Object.entries({cx:60,cy:60,r:8+i*3,fill:'none',stroke:'currentColor','stroke-width':1+n%2,'stroke-opacity':.3+(n%50)/100,'stroke-dasharray':(2+n%17)+' '+(3+(n>>5)%13),transform:'rotate('+(n%360)+' 60 60)'})) c.setAttribute(k,val); svg.append(c);passportSvg.append(c.cloneNode(true)); }
  }

  setMode(mode) {
    this.helix.setState('idle');
    this.explicitCheck = false;
    if(this.mode==='passport'&&mode!=='passport')this.passport.reset();
    if(this.mode==='migration'&&mode!=='migration')this.migration.reset();
    this.mode = mode;
    this.root.dataset.coreMode = mode;
    this.find('[data-core-title]').textContent = ({identity:'Living identity',proof:'Authenticate identity',sign:'Make it yours',timeline:'Identity journey',certificate:'External identity',exchange:'Quantum Exchange',seal:'Quantum Memory Seal',passport:'Quantum Agent Passport',migration:'Quantum Agent Migration'})[mode];
    this.find('#qdna-identity-panel').hidden = mode !== 'identity';
    this.find('#qdna-certificate-panel').hidden = mode !== 'certificate';
    this.find('#qdna-seal-panel').hidden = mode !== 'seal';
    this.find('#qdna-passport-panel').hidden=mode!=='passport';
    if(mode==='passport')this.updatePassport();
    this.find('#qdna-migration-panel').hidden=mode!=='migration';
    if(mode==='migration')this.migration.update();
    this.memorySealToken = null;
    if (mode === 'seal') this.refreshMemorySeal();
    for (const [name, panel] of this.v2Panels) panel.hidden = name !== mode;
    for (const button of this.root.querySelectorAll('[data-qdna-mode]')) {
      button.setAttribute('aria-pressed', String(mode === button.dataset.qdnaMode));
    }
    if (this.v2Panels.has(mode)) {
      this.living.updateControls();
      this.living.show(mode);
    } else {
      this.living.hide();
      this.syncHelix();
    }
  }

  syncHelix() {
    const imported = this.mode === 'certificate';
    const { state, result } = imported ? this.importedVisual : this.localVisual;
    this.helix.setState(!imported && state === 'verified' && !this.explicitCheck ? 'idle' : state, result);
    this.helix.setTrustedMatch(Boolean(imported && this.importedTrusted));
  }

  openMemorySeal(memoryId = null) {
    this.selectedSealId = memoryId; this.setMode('seal');
  }

  renderSelectedSeal() {
    const host=this.find('[data-seal-detail]');
    const finding=this.sealFindings?.find(item=>item.memoryId===this.selectedSealId);
    renderSealDetail(host,finding);host.hidden=!finding;
  }

  updatePassport(){
    this.passport.updateCard({name:this.activeName(),id:this.mindlingId,stage:this.activeStage(),verified:this.localVisual.state==='verified'&&Boolean(this.localVisual.result?.valid)});
    this.passport.update();
  }

  refreshMemorySeal() {
    if (this.root.hidden) return;
    if(this.mode==='passport'){this.updatePassport();return;}
    if(this.mode==='migration'){this.migration.update();return;}
    if (this.mode === 'timeline') { this.living.refreshTimeline(); return; }
    if (this.mode !== 'seal') return;
    const panel = this.find('#qdna-seal-panel'), id = this.memorySealMindling();
    const status = panel.querySelector('[data-seal-status]'), stats = panel.querySelector('[data-seal-stats]');
    const token = this.memorySealToken = {};
    const select=panel.querySelector('[data-seal-memory]'), detail=panel.querySelector('[data-seal-detail]');
    if(this.sealViewIdentity!==id || !this.sealFindings){
      this.sealViewIdentity=id;this.sealFindings=null;this.sealStatsKey=null;this.sealOptionsKey=null;
      stats.replaceChildren();select.replaceChildren(new Option('Select a memory',''));select.disabled=true;detail.replaceChildren();detail.hidden=true;
      status.textContent='Verifying memory seals…';
    }
    if (!id) { status.textContent = 'A living identity is required.'; return; }
    inspectMemoryIntegrity(this.memorySealDb, id).then(result => {
      if (this.memorySealToken !== token || this.memorySealMindling() !== id || this.root.hidden || this.mode !== 'seal') return;
      status.textContent = result.issues ? 'Integrity issues detected. Previously sealed data has not been re-approved.' :
        result.count === result.sealed && result.count ? 'All canonical memories verified.' : 'Unsealed memories are not verified.';
      const counts = [['Quantum sealed',result.findings.filter(m => m.status === 'quantum-sealed').length],
        ['Legacy sealed',result.findings.filter(m => m.status === 'legacy-sealed').length],
        ['Unsealed',result.findings.filter(m => m.status === 'unsealed').length],['Integrity issues',result.issues]];
      const statsKey=JSON.stringify(counts);
      if(statsKey!==this.sealStatsKey){
        this.sealStatsKey=statsKey;stats.replaceChildren();
        for (const [label,value] of counts) {
          const card = document.createElement('div'), title = document.createElement('span'), number = document.createElement('strong');
          title.textContent = label; number.textContent = String(value); card.append(title, number); stats.append(card);
        }
      }
      this.sealFindings=[...result.findings,...(result.missingFindings||[])];
      const optionsKey=JSON.stringify(this.sealFindings.map(item=>[item.memoryId,item.title,item.status]));
      if(optionsKey!==this.sealOptionsKey){
        this.sealOptionsKey=optionsKey;
        select.replaceChildren(new Option('Select a memory',''),...this.sealFindings.map(item=>new Option(item.title+' · '+sealLabel(item.status),item.memoryId)));
      }
      if(!this.sealFindings.some(item=>item.memoryId===this.selectedSealId))this.selectedSealId=null;
      select.value=this.selectedSealId||'';select.disabled=!this.sealFindings.length;this.renderSelectedSeal();
    }).catch(() => {
      if (this.memorySealToken === token && this.mode === 'seal') {
        this.sealFindings=null;this.sealStatsKey=null;this.sealOptionsKey=null;stats.replaceChildren();
        select.replaceChildren(new Option('Select a memory',''));select.disabled=true;detail.replaceChildren();detail.hidden=true;
        status.textContent = 'Memory ledger could not be verified. No verified status is shown.';
      }
    });
  }

  setVisible(visible) {
    if(this.root.hidden===!visible)return;
    if (!visible) { this.living.hide(); this.setFocus(false); this.passport.reset();this.migration.reset(); }
    this.root.hidden = !visible;
    this.helix.setVisible(visible);
    if (visible && this.v2Panels.has(this.mode)) this.living.show(this.mode);
    if (visible) {this.refreshMemorySeal();} else this.memorySealToken = null;
  }

  progress(step) {
    if (step.valid !== undefined) {
      if (step.phase === 'classical') this.find('[data-qdna-classical]').textContent = signatureLabel(step.valid);
      if (step.phase === 'postQuantum') this.find('[data-qdna-pq]').textContent = signatureLabel(step.valid);
    }
    if (this.mode === 'identity') this.helix.verificationStep(step);
  }

  update({ state, message, result, certificate }, mindlingId) {
    const active = state === 'verified' && result?.valid;
    this.localVisual = { state: active ? 'verified' : state, result };
    if (this.mindlingId !== mindlingId) {
      this.explicitCheck = false;
      this.selectedSealId = null; this.sealFindings = null;
      this.mindlingId = mindlingId;
      this.living.reset();
      this.passport.reset();this.migration.reset();
      this.importedVisual = { state: 'idle' };
      this.importer.reset();
      this.importedButton.hidden = true;
      clearTimeout(this.copyTimer);
      this.copy.textContent = 'Copy';
      this.find('[data-qdna-details]').open = false;
      this.find('[data-qdna-import-details]').open = false;
      this.setMode(this.mode==='passport'&&mindlingId?'passport':'identity');
    }
    this.find('[data-qdna-mindling]').textContent = mindlingId;
    this.certificate = active ? certificate : null;
    this.exportId = active ? result.manifest.mindlingId : null;
    this.find('[data-qdna-status]').textContent = active ? 'Hybrid identity verified' : message || 'Verifying Q-DNA…';
    this.find('[data-qdna-status]').dataset.state = active ? 'verified' : state;
    this.find('[data-qdna-classical]').textContent = signatureLabel(result?.classical);
    this.find('[data-qdna-pq]').textContent = signatureLabel(result?.postQuantum);
    const retry = this.find('[data-qdna-check]');
    const canRetry = Boolean(mindlingId) && (state === 'error' || state === 'unavailable' || state === 'verified' && !active);
    // Keep an explicitly requested retry visible while it is running.
    const retrying = state === 'loading' && this.explicitCheck && !retry.hidden;
    retry.hidden = !(canRetry || retrying);
    retry.disabled = !canRetry;
    retry.textContent = retrying ? 'Verifying…' : 'Retry verification';
    this.find('[data-qdna-export]').disabled = !this.certificate;
    const fingerprint = result?.valid ? result.manifest.qdnaFingerprint : '';
    this.fingerprint.textContent = fingerprint;
    this.drawImprint(fingerprint);
    this.find('[data-qdna-short]').textContent = fingerprint ? `${fingerprint.slice(0, 12)}…${fingerprint.slice(-8)}` : '';
    this.find('[data-qdna-fingerprint]').hidden = this.find('[data-qdna-full]').hidden = !fingerprint;
    const activation = this.find('[data-qdna-activation]');
    activation.hidden = !result?.valid;
    activation.textContent = result?.valid ?
      `${result.manifest.activation === 'genesis' ? 'Genesis' : 'Migration'} · ${new Date(result.manifest.activatedAt).toLocaleDateString()} · Certificate v${result.manifest.version}` : '';
    this.feedback.textContent = '';
    this.living.updateControls();
    this.updatePassport();this.migration.update();
    if (this.mode === 'identity') this.syncHelix();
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
