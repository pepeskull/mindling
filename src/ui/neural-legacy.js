import { neuralCycles } from '../life/life-system.js';

const FADE_OUT_MS = 220;
const plural = (amount, unit) => `${amount} ${unit}${amount === 1 ? '' : 's'}`;

function lifeSpan(elapsed) {
  const minutes = Math.floor(elapsed / 60_000);
  if (minutes >= 1440) return plural(Math.floor(minutes / 1440), 'day');
  if (minutes >= 60) return plural(Math.floor(minutes / 60), 'hour');
  return minutes ? plural(minutes, 'minute') : 'Less than a minute';
}

function dateLabel(timestamp) {
  const date = new Date(timestamp);
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

export class NeuralLegacy {
  #root = document.querySelector('[data-memorial]');
  #app = this.#root.parentElement;
  #button = this.#root.querySelector('[data-new-mindling]');
  #motion = matchMedia('(prefers-reduced-motion: reduce)');
  #listeners = new AbortController();
  #madeInert = [];
  #timer;
  visible = false;

  constructor({ onRaise, preserved, onVerifyLegacy = null }) {
    this.sealPanel=this.#root.querySelector('[data-legacy-seal]');
    this.verifyButton=this.sealPanel?.querySelector('[data-verify-legacy]');
    this.onVerifyLegacy=preserved?onVerifyLegacy:null;
    if(this.sealPanel)this.sealPanel.hidden=!this.onVerifyLegacy;
    this.verifyButton?.addEventListener('click',()=>void this.verifyLegacy(),{signal:this.#listeners.signal});
    this.#button.hidden = !onRaise;
    this.#button.disabled = true;
    if (!preserved) {
      this.#root.querySelector('[data-legacy-description]').textContent = "Your test Mindling's journey has come to an end. The isolated preview keeps its current record until you create a new test Mindling.";
      this.#root.querySelector('[data-legacy-preserved]').hidden = true;
    }
    this.#button.addEventListener('click', async () => {
      const error = this.#root.querySelector('[data-legacy-error]');
      error.hidden = true;
      this.#button.disabled = true;
      try { await onRaise?.(); }
      catch {
        error.textContent = 'Could not begin a new Mindling. You can try again.';
        error.hidden = false;
      } finally { this.#button.disabled = false; }
    }, { signal: this.#listeners.signal });
    this.#motion.addEventListener('change', () => {
      if (this.#motion.matches && this.visible && this.#root.hidden) this.#reveal(false);
    }, { signal: this.#listeners.signal });
  }

  enableRaise() { this.#button.disabled = false; }

  resetLegacySeal(){
    this.sealToken=null;
    if(!this.sealPanel)return;
    this.verifyButton.disabled=false;this.sealPanel.dataset.state='idle';
    this.sealPanel.querySelector('[data-legacy-seal-status]').textContent='Ready to verify';
    for(const node of this.sealPanel.querySelectorAll('[data-legacy-seal-value]'))node.textContent='—';
  }
  async verifyLegacy(){
    if(!this.visible||!this.onVerifyLegacy||!this.verifyButton||this.verifyButton.disabled)return;
    const token=this.sealToken={};
    const active=()=>this.visible&&this.sealToken===token&&!this.#listeners.signal.aborted;
    const panel=this.sealPanel,status=panel.querySelector('[data-legacy-seal-status]');
    const set=(key,value)=>{panel.querySelector('[data-legacy-seal-value="'+key+'"]').textContent=value;};
    this.resetLegacySeal();this.sealToken=token;this.verifyButton.disabled=true;panel.dataset.state='checking';status.textContent='Verifying preserved records…';
    try{
      const result=await this.onVerifyLegacy();
      if(!active())return;
      const label=state=>state==='verified'?'Verified':state==='failed'?'Verification failed':'Not available';
      set('identity',label(result.identity));
      set('memories',result.memory.count==null?'Not available':result.memory.count+' preserved');
      set('memorySeals',result.memory.state==='verified'?result.memory.verified+' of '+result.memory.count+' verified'+(result.memory.issues?' · '+result.memory.issues+' integrity issue(s)':''):label(result.memory.state));
      set('development',result.development.state==='verified'?result.development.count+' verified':label(result.development.state));
      panel.dataset.state=result.outcome;
      status.textContent=result.outcome==='verified'?'Identity & preserved seals verified':result.outcome==='failed'?'Integrity issue detected':'Some records are not sealed or available';
      if(result.anchorMismatch)status.textContent='Archived seal history has changed';
    }catch{if(active()){panel.dataset.state='failed';status.textContent='Legacy verification unavailable';}}
    finally{if(active())this.verifyButton.disabled=false;}
  }

  show(life, { animate = true } = {}) {
    const birth = Date.parse(life.birthTimestamp), death = Date.parse(life.deathTimestamp);
    const valid = Number.isFinite(birth) && Number.isFinite(death) && birth <= death;
    const cycles = valid ? neuralCycles(life.birthTimestamp, death, life.deathTimestamp) : null;
    this.#root.querySelector('[data-memorial-age]').textContent = cycles === null ? 'Unavailable' : `NC ${String(cycles).padStart(4, '0')}`;
    this.#root.querySelector('[data-memorial-span]').textContent = valid ? lifeSpan(death - birth) : 'Unavailable';
    const dates = this.#root.querySelectorAll('[data-memorial-dates] time');
    [birth, death].forEach((value, index) => {
      const date = Number.isFinite(value) ? dateLabel(value) : '';
      dates[index].dateTime = date;
      dates[index].textContent = date || 'Unknown';
    });
    if (this.visible) return;
    this.visible = true;
    this.resetLegacySeal();
    this.#root.querySelector('[data-legacy-error]').hidden = true;
    for (const dialog of this.#app.querySelectorAll('dialog[open]')) dialog.close();
    this.#madeInert = [...this.#app.children].filter(element => element !== this.#root && !element.inert);
    for (const element of this.#madeInert) element.inert = true;
    if (animate && !this.#motion.matches) {
      this.#app.classList.add('neural-legacy-entering');
      this.#timer = setTimeout(() => this.#reveal(true), FADE_OUT_MS);
    } else this.#reveal(false);
  }

  #reveal(animate) {
    clearTimeout(this.#timer);
    this.#app.classList.remove('neural-legacy-entering');
    this.#app.classList.add('neural-legacy-active');
    this.#root.classList.toggle('legacy-animate', animate);
    this.#root.hidden = false;
    this.#root.scrollTop = 0;
    this.#root.querySelector('h1').focus({ preventScroll: true });
  }

  hide() {
    if (!this.visible) return;
    this.visible = false;
    this.resetLegacySeal();
    clearTimeout(this.#timer);
    this.#root.hidden = true;
    this.#app.classList.remove('neural-legacy-entering', 'neural-legacy-active');
    for (const element of this.#madeInert) element.inert = false;
    this.#madeInert = [];
  }

  destroy() {
    this.hide();
    this.#listeners.abort();
  }
}
