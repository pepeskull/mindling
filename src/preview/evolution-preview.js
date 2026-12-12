import {connectAreas} from '../semantic/area-pair-worker.js';
import {connectMemories} from '../semantic/manual-connection.js';
import {graphData} from '../memory/graph-data.js';
import {commitHierarchy} from '../memory/knowledge-hierarchy.js';
import { NeuralInputFeedback } from '../ui/neural-input-feedback.js';
import { ExternalView } from '../network/external-view.js';
import { PreviewTimeline, smooth } from "./evolution-model.js";
import { EvolutionScene } from "./evolution-scene.js";
import { SceneInteraction } from "../renderer/scene-interaction.js";
import { DashboardBrainAppearance } from '../renderer/dashboard-appearance/appearance.js';
import { DashboardBrainControls } from '../ui/dashboard-brain-controls.js';
import { BrainRenderer } from "../renderer/brain-renderer.js";
import { createNeuralSeedState } from "../brain/neural-seed-state.js";

import { Dashboard } from '../ui/dashboard.js';
import { NeuralLegacy } from '../ui/neural-legacy.js';
import { EventBus, EVENTS } from '../app/events.js';
import { readDashboardSnapshot } from './dashboard-snapshot.js';
import { learningEngine, stopLearning } from '../autonomous/learning-engine.js';
import { resumeClarification, cancelClarification } from '../learning/clarification.js';
import { presentationFor, PreviewDashboardPresentation } from './dashboard-presentation.js';
import { AutomaticNetworkCountdown } from './automatic-playback.js';

export class EvolutionPreview {
  timeline = new PreviewTimeline(); interaction = new SceneInteraction();
  frame = null; disposed = false; lastTime = null; elapsed = 0; displayedStage = 1;
  seedWeight = 1; seedFrom = 1; transition = 1;
  motion = matchMedia('(prefers-reduced-motion: reduce)');
  constructor({ forceCanvas = false, snapshotProvider = readDashboardSnapshot, originalFraming = true, interactive = false, autoPlay = true, autoNetwork = true, canonicalBrain = false } = {}) {
    this.canonicalBrain = canonicalBrain; this.forceCanvas = forceCanvas; this.snapshotProvider = snapshotProvider; this.originalFraming = originalFraming;
    this.interactive = interactive; this.autoPlay = autoPlay; this.autoNetwork = autoNetwork;
    this.talkAbort=new AbortController();this.events = new EventBus(); this.dashboardOptions = {};
  }
  countdown = new AutomaticNetworkCountdown();
  async start({ legacyLife = null, legacyPreserved = true, onVerifyLegacy = null } = {}) {
    this.host = document.querySelector('#scene');
    if (!this.host) throw new Error('Dashboard scene container is required');
    this.originalLabel = this.host.getAttribute('aria-label');
    this.neuralLegacy = new NeuralLegacy({ onRaise: this.beginNewMindling?.bind(this), preserved: legacyPreserved, onVerifyLegacy });
    document.querySelector('#app').classList.add('dashboard-preview');
    document.querySelector('#app').classList.toggle('original-preview-framing', this.originalFraming);
    const memoryViewStore=this.db||this.store;
    this.dashboard = new Dashboard(this.events, { readOnly: !this.interactive, ...this.dashboardOptions, onViewChange: this.primaryViewChanged,
      onLearningTask:typeof this.change==='function'?async(action,id,payload)=>{const previous=this.dashboard.interactionToken,result=await learningEngine(this).act(action,id,payload);if(result?.needsClarification)this.dashboard.showClarification(result.talkResponse,previous);return result;}:null,
      onMemoryView:memoryViewStore?.memoryView?(id,value)=>{if(value)this.external?.assertWritable();return memoryViewStore.memoryView(id,value);}:null,
      onConnectAreas:this.interactive&&typeof this.change==='function'?(ids,identity,progress)=>connectAreas(this,ids,identity,progress):null,
      onConnectMemories:this.interactive&&typeof this.change==='function'?(ids,identity)=>connectMemories(this,ids,identity):null,
      onMergeAreas:typeof this.change==='function'?async(proposal,identity)=>{await this.change(s=>{if(s.mind.id!==identity)throw Error('Mindling changed.');return {...s,mind:commitHierarchy(s.mind,graphData(s.mind),proposal)};},{preserveGameplay:true});}:null,
      onResearchAccess:typeof this.change==='function'?(enabled,limit)=>learningEngine(this).setAccess(enabled,limit):null,
      onClarification:typeof this.change==='function'?(token,choice,detail)=>resumeClarification(this,token,choice,detail):null,onCancelClarification:()=>cancelClarification(this) });
    const snapshot = this.snapshotProvider ? await this.snapshotProvider() : null;
    if (this.disposed) return;
    if (snapshot) this.dashboard.showSnapshot(snapshot);
    if (legacyLife || snapshot?.life?.lifeState === 'DECEASED') {
      this.showNeuralLegacy(legacyLife || snapshot.life, { animate: false });
    }
    if (!this.interactive) this.presentation = new PreviewDashboardPresentation(document,this.dashboard.stageChip);
    this.host.setAttribute('aria-label', this.interactive ? 'Interactive Mindling neural network' : 'Development preview of neural evolution; saved gameplay is unchanged');
    this.host.innerHTML = `<div class="preview-layer preview-seed"></div><div class="preview-layer preview-growth"></div>`;
    this.sceneHost = this.host; this.seedHost = this.host.querySelector('.preview-seed'); this.growthHost = this.host.querySelector('.preview-growth');
    this.growthHost.style.opacity = '0';
    this.interaction.connect(this.sceneHost,{onTap:event=>this.external?.tap(event)});
    let three = null;
    if (!this.forceCanvas) { try { three = await import('https://cdn.jsdelivr.net/npm/three@0.180.0/build/three.module.min.js'); } catch { /* Native Canvas fallback. */ } }
    if (this.disposed) return;
    this.view = new EvolutionScene({ three, interaction: this.interaction, reduced: this.motion.matches, fitDashboard: true, originalFraming: this.originalFraming,shareContext:this.canonicalBrain });
    const framing=this.originalFraming?null:{referenceHeight:()=>document.querySelector('#app').clientHeight};
    this.seed = new BrainRenderer(this.seedHost, null, { three, interaction:this.interaction, framing, mode:'dashboard', externallyScheduled:true,stageScene:this.canonicalBrain?this.view:null,seedOnly:!this.canonicalBrain });
    const seedModel = this.seedModel || (this.canonicalBrain ? {nodes:[],synapses:[]} : structuredClone(createNeuralSeedState()));
    try { this.view.mount(this.growthHost); this.seed.mount(this.canonicalBrain?this.growthHost:this.seedHost, seedModel); }
    catch {
      this.view.destroy(); this.seed.destroy?.(); this.seedHost.replaceChildren(); this.growthHost.replaceChildren();
      this.view = new EvolutionScene({ interaction: this.interaction, reduced: this.motion.matches, fitDashboard: true, originalFraming: this.originalFraming,shareContext:this.canonicalBrain }); this.view.mount(this.growthHost);
      this.seed = new BrainRenderer(this.seedHost, null, { interaction:this.interaction, framing, mode:'dashboard', externallyScheduled:true,stageScene:this.canonicalBrain?this.view:null,seedOnly:!this.canonicalBrain }); this.seed.mount(this.canonicalBrain?this.growthHost:this.seedHost, seedModel);
    }
    this.external=new ExternalView(this);
    if(this.canonicalBrain){
      this.brainAppearance=new DashboardBrainAppearance();
      this.seed.view.appearance=this.brainAppearance;
      this.brainControls=new DashboardBrainControls(document,this.brainAppearance,()=>this.schedule());
      this.unsubscribeBrainActivity=this.events.on(EVENTS.BRAIN_ACTIVITY,event=>{
        if(document.hidden||this.external?.locked||this.deceased||(this.primaryView&&this.primaryView!=='dashboard')||
          event.identity!==this.state?.mind?.id)return;
        this.brainAppearance.record(event,performance.now()/1000);
        this.schedule();
      });
    }
    this.inputFeedback=new NeuralInputFeedback(document.querySelector('#app'),document.querySelector('#interaction-form'),()=>this.seed.inputTarget(),()=>this.seed.receiveInput(),this.motion,{neutral:this.canonicalBrain});
    this.unsubscribeInput=this.events.on(EVENTS.NEURAL_INPUT,event=>{
      if(this.external?.locked||document.hidden||this.scenePaused)return;
      this.inputFeedback.handle(event);this.schedule();
    });
    this.host.dataset.backend = this.view.three ? 'three' : 'canvas';
    this.motion.addEventListener('change', this.motionChanged);
    this.observer = new ResizeObserver(this.resize); this.observer.observe(this.sceneHost);
    for (const node of document.querySelectorAll('.topbar, .left-stack, .right-panel, #interaction-form')) this.observer.observe(node);
    window.addEventListener('resize', this.resize);
    document.addEventListener('visibilitychange', this.visibility);
    if(!this.interactive && new URLSearchParams(location.search).get('preview-mode')==='demo'){
      this.modeLink=document.createElement('a');this.modeLink.className='preview-mode-link';this.modeLink.href='?stage-preview=1';this.modeLink.textContent='Open interactive sandbox';document.querySelector('#app').append(this.modeLink);
    }
    if (this.autoPlay) this.timeline.play();
    if (!this.neuralLegacy.visible) { this.resize(); this.refresh(); this.schedule(); }
  }
  resize = () => {
    if (this.disposed || this.neuralLegacy?.visible) return;
    const app = document.querySelector('#app').getBoundingClientRect();
    const bounds = selector => document.querySelector(selector).getBoundingClientRect();
    const header = bounds('.topbar'), input = bounds('#interaction-form');
    const mobile = matchMedia('(max-width: 800px)').matches;
    const left = mobile ? 8 : bounds('.left-stack').right - app.left + 12;
    const right = mobile ? 8 : app.right - bounds('.right-panel').left + 12;
    const top = header.bottom - app.top + 12;
    const bottom = Math.max(16, app.bottom - input.top + 12);
    if(this.external)this.external.notice.style.bottom=`${bottom+4}px`;
    this.host.style.inset = `${top}px ${right}px ${bottom}px ${left}px`;
    const { width, height } = this.host.getBoundingClientRect();
    if (width === this.width && height === this.height) return;
    this.width = width; this.height = height;
    const renderHeight=this.originalFraming?Math.max(1,height-44):height;
    this.view?.resize(width, renderHeight); this.seed?.resize(width, renderHeight);
  };
  motionChanged = () => {
    this.view.reduced = this.motion.matches || Boolean(this.deceased);
    this.seed.setReducedMotion(this.view.reduced);
    if (this.motion.matches) { if(!this.canonicalBrain)this.view.select(this.timeline.stage); this.transition = 1; this.seedWeight = this.timeline.stage === 1 ? 1 : 0; }
    this.refresh();
  };
  syncStage() {
    if (this.displayedStage === this.timeline.stage) return;
    this.displayedStage = this.timeline.stage; this.seedFrom = this.seedWeight; this.transition = this.motion.matches ? 1 : 0;
    if(!this.canonicalBrain)this.view.select(this.timeline.stage);
  }
  refresh() {
    this.host.dataset.stage = String(this.timeline.stage);
    this.refreshNetwork();
  }
  refreshNetwork() {
    if(this.external?.locked){this.external.refresh();return;}
    this.host.dataset.network = this.timeline.network.state;
    this.presentationState = presentationFor(this.timeline, this.view.morph);
    this.presentation.update(this.presentationState);
    this.view.updateLabels(this.presentationState.peers);this.external?.refresh();
  }
  primaryViewChanged = view => {
    this.primaryView = view;this.lastNetworkPaint=0;this.external?.refresh();this.renderDiscovery?.();
    if(view!=='dashboard'){this.clearBrainActivity();this.inputFeedback?.clear();this.talkAbort.abort();this.talkAbort=new AbortController();}
    if (this.scenePaused) { cancelAnimationFrame(this.frame); this.frame = null; }
    else { this.lastTime = null; this.schedule(); }
  };
  get scenePaused() {
    return ['development', 'memories', 'network', 'integration', 'onboarding', 'legacy', 'quantum-dna'].includes(this.primaryView);
  }
  showNeuralLegacy(life, options) {
    if (!this.neuralLegacy.visible) this.dashboard.suspendForLegacy();
    this.neuralLegacy.show(life, options);
  }
  hideNeuralLegacy() {
    if (!this.neuralLegacy.visible) return;
    this.dashboard.hide();
    this.neuralLegacy.hide();
    this.dashboard.resumeFromLegacy();
  }
  clearBrainActivity(){
    this.brainAppearance?.clear();
    this.brainAppearance?.release();
  }
  schedule() { if (!this.disposed && this.view && this.seed && !document.hidden && !this.scenePaused && this.frame === null) this.frame = requestAnimationFrame(this.render); }
  render = now => {
    this.frame = null; if (this.disposed || document.hidden || this.scenePaused) return;
    const frameStart=performance.now(),frameInterval=this.lastTime===null?0:now-this.lastTime;
    const delta = this.lastTime === null ? 0 : Math.max(0, (now - this.lastTime) / 1000); this.lastTime = now; this.elapsed += delta;
    this.external?.tick(delta);
    const ready = this.timeline.stage === 7 && this.transition === 1 && this.view.morph.progress === 1;
    const previous = this.timeline.stage; this.timeline.tick(delta); this.syncStage(); if (previous !== this.timeline.stage) this.refresh();
    if (this.autoNetwork && !this.external?.locked && !this.deceased) this.countdown.update(delta, { stage: this.timeline.stage, transitionComplete: ready, network: this.timeline.network });
    this.interaction.update(delta); this.transition = Math.min(1, this.transition + delta / 1.6);
    if(this.canonicalBrain){
      const visiting=Boolean(this.external?.locked);
      this.seedWeight=0;this.seedHost.style.opacity='0';this.growthHost.style.opacity='1';
      this.view.hideCanonicalCenter=false;
      if(visiting){
        if(this.liveAgentNetwork&&this.brainAppearance){
          this.brainAppearance.clear();this.brainAppearance.prepare(this.seed.view,this.elapsed,this.motion.matches,true);
          this.view.render(this.elapsed,delta,this.timeline.network,this.brainAppearance);
          if(!this.view.three&&this.view.width>0&&this.view.height>0)this.brainAppearance.drawCanvas();
        }else{this.clearBrainActivity();this.view.render(this.elapsed,delta,this.timeline.network);}
      }
      else this.seed.render(now/1000,delta,this.timeline.network);
    }else{
      const target = this.timeline.stage === 1 ? 1 : 0; this.seedWeight = this.seedFrom * (1 - smooth(this.transition)) + target * smooth(this.transition);
      this.seedHost.style.opacity = String(this.seedWeight); this.growthHost.style.opacity = String(1 - this.seedWeight);
      if (this.seedWeight > 0) this.seed.render(now / 1000, delta);
      if (this.seedWeight < 1) this.view.render(this.elapsed, delta, this.timeline.network);
    }
    if(this.external?.locked)this.inputFeedback?.clear();else this.inputFeedback?.render(now);
    this.refreshNetwork();
    if(this.liveAgentNetwork&&this.timeline.network.peers.some(p=>p.id&&p.link===1)&&frameInterval>0){const samples=this.networkFrameSamples||(this.networkFrameSamples=[]);const index=this.networkFrameIndex||0;samples[index%4096]=[frameInterval,performance.now()-frameStart];this.networkFrameIndex=(index+1)%4096;}else if(this.liveAgentNetwork){this.networkFrameSamples=[];this.networkFrameIndex=0;}
    this.schedule();
  };
  visibility = () => { if (document.hidden) { this.clearBrainActivity(); this.inputFeedback?.clear(); if (this.frame !== null) cancelAnimationFrame(this.frame); this.frame = null; } else { this.lastTime = null; this.schedule(); } };
  destroy() {
    if (this.disposed) return; this.disposed = true;
    stopLearning(this);
    cancelClarification(this);
    if (this.frame !== null) cancelAnimationFrame(this.frame); this.frame = null;
    this.observer?.disconnect(); document.removeEventListener('visibilitychange', this.visibility); this.motion.removeEventListener('change', this.motionChanged);
    window.removeEventListener('resize', this.resize);
    this.talkAbort.abort();
    this.unsubscribeInput?.();this.unsubscribeBrainActivity?.();this.brainControls?.destroy();this.inputFeedback?.destroy();
    this.external?.destroy();
    this.modeLink?.remove();this.presentation?.destroy(); this.dashboard?.destroy();
    this.timeline.pause(); this.timeline.network.reset(); this.interaction.disconnect(); this.seed?.destroy(); this.view?.destroy();
    this.neuralLegacy?.destroy();
    this.host?.replaceChildren(); this.host?.removeAttribute('style');
    if (this.host) { this.host.setAttribute('aria-label', this.originalLabel); delete this.host.dataset.stage; delete this.host.dataset.backend; delete this.host.dataset.network; }
    document.querySelector('#app')?.classList.remove('dashboard-preview', 'original-preview-framing');
  }
}
