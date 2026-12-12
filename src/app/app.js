import '../identity/qdna-browser-verification.js';
import {quantumImprint} from '../ui/quantum-imprint.js';
import {LiveNetworkBubbles} from '../ui/live-network-bubbles.js';
import { PaymentClient } from '../payment/payment-client.js';
import { TopUp } from '../payment/top-up.js';
import { ENERGY_INTERVAL } from '../economy/energy.js';
import { reconcileSemanticConnections, semanticHydrationStatus } from '../semantic/memory-connections.js';
import { repairCorrectionMetadata } from '../learning/correction-metadata-repair.js';
import { knowledgeTalk } from '../cognition/talk-response.js';
import { interpretInteraction } from '../learning/clarification.js';
import { learningEngine, stopLearning, learningSession, researchPermissions, syncResearchPermissions } from '../autonomous/learning-engine.js';
import { DAILY_RESEARCH_PAUSE } from '../autonomous/research-xp.js';
import { conversationCopy } from '../cognition/conversation-language.js';
import { CognitiveEngine } from '../cognition/cognitive-engine.js';
import { energyCapacityForStage } from '../economy/energy.js';
import { EvolutionPreview } from '../preview/evolution-preview.js';
import { AutomaticNetworkCountdown } from '../preview/automatic-playback.js';
import { STAGES } from '../preview/evolution-model.js';
import { teachMemory } from '../learning/teach-memory.js';
import { talk, eligibility } from '../preview/sandbox/engine.js';
import { carePreview } from '../preview/sandbox/life.js';
import { LIFE_RULES } from '../life/life-system.js';
import { MindlingDatabase } from '../storage/database.js';
import { Onboarding } from '../ui/onboarding.js';
import { createLocalIdentity } from '../identity/identity.js';
import { ensureLocalQdna, prepareLocalQdna } from '../identity/qdna-local.js';
import { adoptTimeline } from '../identity/qdna-timeline.js';
import { inspectMemoryIntegrity } from '../identity/qdna-memory-seal.js';
import { inspectDevelopmentSeal } from '../identity/qdna-development-seal.js';
import { inspectLegacySeal } from '../identity/qdna-legacy-seal.js';
import { QdnaView } from '../ui/qdna-view.js';
import { EVENTS } from './events.js';
import { localNetworkStatus } from '../network/agent-network-runtime.js';
import { AgentDiscovery } from '../network/agent-discovery.js';
import {pilotProfile,populatePilot,pilotToken,savePilotToken,authorizePilot,createPilotTransport} from '../network/production-pilot.js';
import {bindKnowledgePanel} from '../ui/agent-knowledge-view.js';
import {bindPilotDiagnostics} from '../network/pilot-diagnostics-channel.js';
import { advanceGameplay, createGameplayMindling, dashboardLife, dashboardState } from './gameplay-state.js';

// Share rendering and pure gameplay rules, never preview fixtures, time or wallets.
export class MindlingApp extends EvolutionPreview {
  constructor() {
    super({ interactive: true, autoPlay: false, autoNetwork: false, snapshotProvider: null, canonicalBrain:true });
    this.db = new MindlingDatabase(); this.listeners = new AbortController();
    this.liveAgentNetwork = true;
    this.agentNetworkStatus = localNetworkStatus(null,null);
    this.legacyDiscovery = new AgentDiscovery(this.db,()=>this.queueNetworkRender(),{onKnowledge:()=>this.queueNetworkStateRefresh()});
    this.agentDiscovery=this.legacyDiscovery;this.pilotAccess=pilotToken();
    this.timeline.network.configure(1,[]);
    this.paymentClient = new PaymentClient(this);
    // Keep cognition available internally without mounting a training interface.
    this.cognition = new CognitiveEngine({ events:this.events, store:{
      load:id=>this.db.trainingHistory(id),
      source:id=>{this.external?.assertWritable();return this.db.trainingSource(id);},
      save:record=>{this.external?.assertWritable();return this.db.saveTraining(record);}
    } });
    this.dashboardOptions = {
      onInput: (text, activity, id) => this.submitInput(text, activity, id),
      onCare: type => this.performCare(type),
      onMemorySeal: id => {
        if (this.disposed || this.external?.locked || this.state?.mind?.id !== id || this.state.mind.life.lifeState !== 'ALIVE') throw Error('Memory seal unavailable.');
        return inspectMemoryIntegrity(this.db, id);
      },
      onOpenMemorySeal: memoryId => this.qdnaView?.openMemorySeal(memoryId),
      onDevelopmentSeal: id => {
        if(this.disposed||this.external?.locked||this.state?.mind?.id!==id||this.state.mind.life.lifeState!=='ALIVE')throw Error('Development seal unavailable.');
        return inspectDevelopmentSeal(this.db,id);
      },
      onOpenDevelopmentSeal:()=>this.qdnaView?.setMode('timeline'),
      onOpenPassport:()=>this.qdnaView?.setMode('passport'),
      onQuantumDnaView: visible => this.qdnaView?.setVisible(visible && this.state.mind?.life.lifeState === 'ALIVE')
    };
  }

  async start() {
    await this.db.open();
    if (this.disposed) { this.db.close(); return; }
    try{
      this.state = await this.db.changeGameplay(s => reconcileSemanticConnections(repairCorrectionMetadata(advanceGameplay(s))));
      semanticHydrationStatus('COMMITTED');
    }catch(error){semanticHydrationStatus('FAILED');throw error;}
    if (this.disposed) { this.db.close(); return; }
    this.seedModel = this.state.mind ? { nodes: this.state.mind.nodes, synapses: this.state.mind.synapses, stage:this.state.mind.stage } : null;
    this.stabilityRow = document.createElement('div');
    this.stabilityRow.className = 'life-attribute'; this.stabilityRow.dataset.lifeAttribute = 'neuralStability';
    this.stabilityRow.innerHTML = '<svg class="life-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h4l3-7 4 14 3-7h4"/></svg><label>Neural Stability</label><strong>—</strong><progress aria-label="Neural Stability" max="100" value="100">100%</progress>';
    document.querySelector('[data-life-warning]').before(this.stabilityRow);
    document.querySelector('#app').classList.add('gameplay-mode');
    this.qdnaView = new QdnaView(document.querySelector('#qdna-view'), () => this.syncQdna(true), this.listeners.signal, {
      db: this.db,
      activeName: () => this.state?.mind?.name || '',
      activeStage: () => this.state?.mind?.stage ?? null,
      activeMindling: () => !this.disposed && !this.external?.locked &&
        this.state.mind?.life.lifeState === 'ALIVE' ? this.state.mind.id : null
    });
    const legacyLife = this.state.mind?.life.lifeState === 'DECEASED' ? dashboardLife(this.state) : null;
    await super.start({ legacyLife, onVerifyLegacy: async () => {
      const mind=this.state?.mind;
      if(this.disposed||this.external?.locked||mind?.life.lifeState!=='DECEASED')throw Error('Legacy verification unavailable.');
      return inspectLegacySeal(this.db,mind.id);
    } });
    if (this.disposed) return;
    this.mountNetworkDetails();this.bubbles=new LiveNetworkBubbles(this);
    this.knowledgePanel=bindKnowledgePanel(this,this.listeners.signal);
    this.dashboard.setStorageStatus(true);
    this.topUp = new TopUp(this.paymentClient,this.listeners.signal);
    this.interaction.connect(this.host, {
      onTap: event => {
        if(this.external?.tap(event))return;
        if (!this.state.mind) return;
        const hit = this.seed.selectSynapseAt(event);
        if (hit === undefined) return;
        if (!hit?.id) {this.events.emit(EVENTS.SCENE_SELECTION,null);return;}
        this.view.selectedCanonical = null;
        this.events.emit(EVENTS.SCENE_SELECTION, hit);
      },
      onHover: event => { this.seed.hoverAt?.(event); }
    });
    this.events.on(EVENTS.MEMORY_SELECTED, route => { this.seed.highlightRoute(route); this.view.selectedCanonical = route?.neuronIds?.[0] || null; });
    this.neuralLegacy.enableRaise();
    this.renderState();
    if (!this.state.mind) this.showOnboarding();
    else {
      if (!this.deceased) this.dashboard.show();
      void this.paymentClient.initializeWallet();
    }
    this.lifeTimer = setInterval(() => this.refreshState(), 60_000);
    this.energyTimer=setInterval(()=>{if(!this.external?.locked&&this.state?.mind){
      if (!this.deceased) {
        this.dashboard.renderEnergy(this.state.mind.energy,Date.now());
        this.topUp?.update(this.state.mind);
        this.dashboard.tickCareCooldowns();
      }
      const e=this.state.mind.energy;
      if(!this.pendingMutations&&eligibility({...this.state,now:Date.now()}).eligible)this.refreshState();
      else if(e.version===2&&e.remaining-e.bonus<energyCapacityForStage(this.state.mind.stage)&&Date.now()>=e.updatedAt+ENERGY_INTERVAL&&!this.pendingMutations)this.refreshState();
    }},1000);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { if(this.agentDiscovery===this.legacyDiscovery)this.agentDiscovery.stop(); }
      else { this.agentDiscovery.resume?.();void this.refreshState(); }
    }, { signal: this.listeners.signal });
    window.addEventListener('online',()=>{this.syncAgentNetwork();void this.paymentClient.initializeWallet();},{signal:this.listeners.signal});
    window.addEventListener('offline',()=>this.syncAgentNetwork(),{signal:this.listeners.signal});
  }

  async change(reducer = state => state, options = {}) {
    this.external?.assertWritable();this.pendingMutations=(this.pendingMutations||0)+1;
    try {
      const state=await this.db.changeGameplay(saved=>{
        this.external?.assertWritable();
        return reducer(options.preserveGameplay?saved:advanceGameplay(saved));
      },options);
      if(!this.disposed){this.state=state;this.renderState();}
      return state;
    } finally { this.pendingMutations--; }
  }

  async refreshState() {
    if (this.disposed || this.external?.locked) return;
    try {
      await this.change();
    } catch { if (!this.disposed) this.dashboard.setStorageStatus(false); }
  }

  async submitInput(text, activity, id, {continuation=null}={}) {
    try {
      await this.change();
      const m = this.state.mind;
      if (!m || m.life.lifeState !== 'ALIVE') return { accepted: false, reason: 'MINDLING_DECEASED' };
      const rule = LIFE_RULES.activity[activity];
      if (!rule) throw Error('Unknown activity');
      if (typeof text !== 'string' || text.length > 2000) throw Error('Share a short, readable claim.');
      const input=interpretInteraction(this,text,activity,id,continuation),{interpretation}=input;
      if(input.result)return input.result;
      if (m.energy.remaining < rule.energyCost&&!input.paid) return { accepted: false, reason: 'OUT_OF_ENERGY' };
      input.guard();
      if(input.taskId&&input.paid){
        const task=await learningEngine(this).prepare(interpretation,id,{taskId:input.taskId,guard:input.guard});
        learningEngine(this).follow(task,id);learningEngine(this).startIfAuthorized(task);
        return {accepted:true,message:'Research request clarified. No additional Energy spent.',talkResponse:learningEngine(this).reply(task)};
      }
      if(interpretation.requiresResearch){
        this.events.emit(EVENTS.NEURAL_INPUT,{id,phase:'start',activity});
        const task=await learningEngine(this).prepare(interpretation,id,{taskId:input.taskId,guard:input.guard});
        learningEngine(this).startIfAuthorized(task);
        return {accepted:true,message:`${task.message} Rewards apply only after qualifying learning is saved.`,learningTaskId:task.id};
      }
      if (activity === 'TALK') {
        const reply=await knowledgeTalk(this,text,id,{journal:true,interpretation,guard:input.guard});
        const memory=m.memories.find(item=>item.id===reply.memoryIds[0]);
        if(memory)this.seed.highlightRoute({neuronIds:memory.neuronIds||[],synapseIds:memory.synapseIds||[]});
        return {accepted:true,message:reply.energySpent===0?'Existing research task reused · no Energy spent.':'Talk completed · 1 Energy spent.',talkResponse:reply};
      } else {
        text=interpretation.factText||text;
        this.events.emit(EVENTS.NEURAL_INPUT,{id,phase:'start',activity});
        const {event,message}=await teachMemory(this,{id,text,activity,taskId:input.taskId},{guard:input.guard,journal:true});
        const memory = this.state.mind.memories.find(item => item.id === (event?.memoryIds?.[0] || id));
        const edge = this.state.mind.synapses.find(item => item.id === memory?.synapseIds?.[0]);
        if (edge) this.seed.signal({entry:false,source:edge.from,destination:edge.to,synapse:edge.id,outcome:event?.kind==='reinforcement'?'REINFORCEMENT':'MEMORY_FORMATION'});
        return {accepted:true,message,learningEvent:event};
      }
    } catch (error) {
      if (!this.disposed) await this.refreshState();
      if(error.code===DAILY_RESEARCH_PAUSE)return {accepted:false,reason:error.code,message:conversationCopy(text).pause};
      return { accepted: false, reason: 'ACTIVITY_UNAVAILABLE', message: error.message?.replaceAll('virtual time', 'time').replaceAll('virtual day', 'UTC day').replaceAll('test Mindling', 'Mindling').replace('Sandbox memory capacity', 'Local memory capacity') || 'Activity is unavailable. No Energy or rewards changed.' };
    }
  }

  async performCare(type) {
    try { await this.change(s => carePreview(s, type)); return { accepted: true }; }
    catch (error) { await this.refreshState(); return { accepted: false, message: error.message }; }
  }

  showOnboarding() {
    this.external?.assertWritable();
    this.hideNeuralLegacy();
    this.dashboard.hide();this.primaryViewChanged('onboarding');
    this.onboarding = new Onboarding(document.querySelector('#onboarding'), async draft => {
      const profile=draft.pilotToken?pilotProfile(draft.name):null;
      if(draft.pilotToken){if(!profile)throw Error('Choose mindling1, mindling2, mindling3 or mindling4 for the pilot.');await authorizePilot(draft.pilotToken);this.pilotAccess=draft.pilotToken;savePilotToken(this.pilotAccess);draft={...draft,name:profile.name,pathways:profile.pathways,traits:profile.traits};}
      await this.onboarding.birth(draft.name,{
        create:async()=>{
          const previousId = this.state.mind?.id ?? null;
          const identity=await createLocalIdentity();
          const qdna = await prepareLocalQdna(identity, { originPathways: draft.pathways }, profile?'pilot':'genesis');
          await this.change(s => {
            if (this.disposed || (s.mind?.id ?? null) !== previousId) throw Error('The active Mindling changed during creation.');
            const next=createGameplayMindling(s,draft,identity);return profile?populatePilot(next,profile):next;
          }, { identity, qdna });
        }
      });
      if (this.disposed) return;
      this.onboarding.hide();this.view.claimRenderer();this.dashboard.openDashboard(); this.dashboard.show(); this.renderState();void this.paymentClient.initializeWallet();document.querySelector('#mindling-input').focus();
    },{three:this.view.three,migrationDb:!this.state.mind?this.db:null});
    this.onboarding.show();
  }

  async beginNewMindling() {
    await this.change();
    if (!this.disposed && this.state.mind?.life.lifeState === 'DECEASED') this.showOnboarding();
  }

  renderState() {
    syncResearchPermissions(this);
    this.cognition.setActiveMindling(this.state.mind?.id || null);
    this.syncQdna();
    this.syncAgentNetwork();
    if (this.external?.locked || !this.view || !this.dashboard || !this.state.mind) return;
    const m = this.state.mind;
    this.deceased = m.life.lifeState === 'DECEASED';
    if (this.deceased) {
      this.topUp?.dialog?.close();
      if (this.primaryView !== 'onboarding') this.showNeuralLegacy(dashboardLife(this.state));
      return;
    }
    if (this.neuralLegacy.visible) {
      this.hideNeuralLegacy();
      this.dashboard.openDashboard();
      this.dashboard.show();
    }
    this.topUp?.update(m);
    if (this.identityId !== m.id) { this.identityId = m.id; this.clearBrainActivity(); this.seed.setSelection(null); this.countdown = new AutomaticNetworkCountdown(); this.timeline.network.reset(); this.view.selectedCanonical = null; this.events.emit(EVENTS.SCENE_SELECTION,null); }
    if (this.timeline.stage !== m.stage) { this.timeline.select(m.stage); this.timeline.network.configure(m.stage,[]); this.syncStage(); }
    this.host.dataset.stage = String(m.stage);
    const geometryKey=JSON.stringify([m.id,m.stage,m.nodes,m.synapses]);
    if(this.lastGeometryKey!==geometryKey){this.lastGeometryKey=geometryKey;this.seed.update({ nodes: m.nodes, synapses: m.synapses, stage:m.stage });}
    this.dashboard.render({...dashboardState(m),developmentNow:this.state.now,learningSession:learningSession(this),autonomousStatus:learningEngine(this).status,autonomousReason:learningEngine(this).diagnostics.reason,autonomousTask:learningEngine(this).diagnostics.topic,researchPermissions:researchPermissions(this)});
    this.qdnaView?.refreshMemorySeal();
    this.events.emit(EVENTS.LIFE_UPDATED, dashboardLife(this.state));
    document.querySelectorAll('.stages li').forEach((row, index) => {
      const current = index + 1 === m.stage;
      row.classList.toggle('current', current); row.classList.toggle('completed', index + 1 < m.stage);
      if (current) row.setAttribute('aria-current', 'step'); else row.removeAttribute('aria-current');
      row.querySelector('small').textContent = current ? 'Current' : index + 1 < m.stage ? 'Completed' : 'Locked';
    });
    this.view.reduced = this.motion.matches || this.deceased; this.seed.setReducedMotion(this.view.reduced);
    document.querySelector('.life-panel').title = 'Life System 2.0';
  }

  syncQdna(recheck = false) {
    if (!this.qdnaView || this.disposed) return;
    const mind = this.state.mind;
    if (mind?.life.lifeState !== 'ALIVE') {
      this.qdnaAttempt = null;
      this.qdnaView.update({ state: 'unavailable', message: 'Q-DNA unavailable' }, '');
      this.qdnaView.setVisible(false);
      return;
    }
    if (this.external?.locked || (this.qdnaAttempt?.id === mind.id && (!recheck || this.qdnaAttempt.running))) return;
    const attempt = this.qdnaAttempt = { id: mind.id, running: true };
    const isCurrent = () => !this.disposed && !this.external?.locked && this.qdnaAttempt === attempt &&
      this.state.mind?.id === mind.id && this.state.mind.life.lifeState === 'ALIVE';
    this.qdnaView.update({ state: 'loading' }, mind.id);
    this.syncAgentNetwork();
    void ensureLocalQdna(this.db, mind, isCurrent, step => { if (isCurrent()) this.qdnaView.progress(step); })
      .then(async status => {
        if (!status || !isCurrent()) return;
        await adoptTimeline(this.db, mind.id, status).catch(() => {});
        if (isCurrent()) {
          this.qdnaView.update(status, mind.id);
          this.syncAgentNetwork();
          if (status.state === 'verified') await this.change(s => s, { preserveGameplay: true });
        }
      })
      .catch(() => {
        if (isCurrent()) { this.qdnaView.update({ state: 'error', message: 'Q-DNA unavailable. Try verifying again.' }, mind.id); this.syncAgentNetwork(); }
      })
      .finally(() => {
        attempt.running = false;
        if (!isCurrent() && this.qdnaAttempt === attempt) this.qdnaAttempt = null;
      });
  }

  syncAgentNetwork() {
    const view=this.qdnaView;
    this.agentNetworkStatus=localNetworkStatus(this.state?.mind,view?{...view.localVisual,id:view.mindlingId}:null,navigator.onLine!==false);
    // Wake only for changes to explicitly approved shareable versions, not XP or UI ticks.
    const approved=this.state?.mind?.networkSharing;
    const workKey=JSON.stringify((Array.isArray(approved)?approved:[]).map(x=>[x.memoryId,x.hash,x.topic]).sort());
    const isPilot=this.state?.mind?.networkPilot===true;
    if(isPilot&&this.pilotAccess){
      if(!this.pilotDiscovery){this.legacyDiscovery.stop();this.pilotDiscovery=createPilotTransport(this.db,()=>this.queueNetworkRender(),{token:this.pilotAccess,onKnowledge:()=>this.queueNetworkStateRefresh()});}
      this.agentDiscovery=this.pilotDiscovery;
    }else if(!isPilot&&this.agentDiscovery!==this.legacyDiscovery){this.agentDiscovery.stop();this.pilotDiscovery=null;this.agentDiscovery=this.legacyDiscovery;}
    this.agentDiscovery.sync(isPilot&&!this.pilotAccess?null:this.agentNetworkStatus.context,workKey);
    if(isPilot)this.renderPilotAccess();
    this.refreshNetwork();
    this.renderDiscovery();
  }

  mountNetworkDetails(){
    const root=document.querySelector('#network-view'),panel=document.querySelector('[data-agent-discovery]');if(!root||!panel)return;
    // Keep only an explicit sharing control, not a second social dashboard.
    const sharing=document.querySelector('[data-agent-knowledge]');
    document.querySelector('[data-agent-conversations]')?.remove();
    if(sharing){sharing.querySelector('[data-knowledge-history]')?.remove();sharing.querySelector('[data-knowledge-status]')?.remove();sharing.querySelector('header')?.remove();sharing.removeAttribute('aria-labelledby');sharing.setAttribute('aria-label','Knowledge sharing permissions');sharing.className='knowledge-permissions glass-panel agent-knowledge';root.append(sharing);}
    panel.querySelector('h2').textContent='Social Network';panel.querySelector('.agent-discovery-privacy')?.remove();
    const footer=document.createElement('div');footer.className='social-network-footer';footer.innerHTML='<small data-network-learned></small>';panel.append(footer);
    document.querySelector('.social-status').classList.add('social-status-compact');
    window.addEventListener('resize',()=>this.renderDiscovery(),{signal:this.listeners.signal});
    bindPilotDiagnostics(this,this.listeners.signal);
  }
  renderPilotAccess(){
    const panel=document.querySelector('[data-agent-discovery]');if(!panel)return;
    const needsAccess=this.state?.mind?.networkPilot===true&&Boolean(this.agentNetworkStatus?.context)&&(!this.pilotAccess||this.agentDiscovery?.state==='unavailable');
    let form=panel.querySelector('[data-pilot-access]');
    if(!needsAccess){if(form)form.hidden=true;return;}
    if(!form){form=document.createElement('form');form.dataset.pilotAccess='';const input=document.createElement('input');input.type='password';input.placeholder='Pilot access token';input.setAttribute('aria-label','Pilot access token');input.autocomplete='off';const button=document.createElement('button');button.type='submit';button.textContent='Authorize pilot';const status=document.createElement('small');status.setAttribute('role','status');form.append(input,button,status);panel.append(form);
      form.addEventListener('submit',async e=>{e.preventDefault();button.disabled=true;try{await authorizePilot(input.value);this.pilotAccess=input.value;savePilotToken(this.pilotAccess);input.value='';status.textContent='';this.pilotDiscovery?.stop();this.pilotDiscovery=null;this.syncAgentNetwork();}catch{status.textContent='Pilot authorization failed.';}finally{button.disabled=false;}},{signal:this.listeners.signal});
    }
    form.hidden=false;
  }

  queueNetworkRender(){if(this.disposed||this.networkRenderTimer)return;this.networkRenderTimer=setTimeout(()=>{this.networkRenderTimer=null;if(!this.disposed)this.renderDiscovery();},250);}
  queueNetworkStateRefresh(){
    if(this.disposed||this.external?.locked)return;
    this.networkStateDirty=true;
    if(this.networkStateTimer||this.networkStateReading)return;
    this.networkStateTimer=setTimeout(async()=>{
      this.networkStateTimer=null;if(this.disposed||this.external?.locked)return;
      if(this.pendingMutations){this.queueNetworkStateRefresh();return;}
      this.networkStateReading=true;this.networkStateDirty=false;
      try{const {state}=await this.db.get('gameplay','primary');
        if(!this.disposed&&!this.external?.locked&&!this.pendingMutations&&state?.mind?.id===this.state?.mind?.id&&(state.revision||0)>(this.state.revision||0)){
          this.state=state;const start=performance.now();this.renderState();
          const m=this.networkUiMetrics||(this.networkUiMetrics={updates:0,totalMs:0,maxMs:0});const ms=performance.now()-start;m.updates++;m.totalMs+=ms;m.maxMs=Math.max(m.maxMs,ms);
        }else if(this.pendingMutations)this.networkStateDirty=true;
      }catch{}finally{this.networkStateReading=false;if(this.networkStateDirty)this.queueNetworkStateRefresh();}
    },this.state?.mind?.networkPilot?2500:1600);
  }
  renderDiscovery() {
    const panel=document.querySelector('[data-agent-discovery]');
    if(!panel||!this.agentDiscovery)return;
    const discovery=this.agentDiscovery,active=Boolean(this.agentNetworkStatus.context);
    panel.hidden=!active;
    const pilot=this.state?.mind?.networkPilot===true;
    this.renderPilotAccess();
    this.knowledgePanel?.render();
    const status=document.querySelector('.social-status em');
    const peers=discovery.peers.filter(peer=>peer.expiresAt>Date.now());
    const connected=discovery.connections.filter(peer=>peer.expiresAt>Date.now());
    const linked=new Set(connected.map(peer=>peer.fingerprint));
    const label=active?(connected.length?`Connected · ${connected.length} Mindling${connected.length===1?'':'s'}`:discovery.state==='unavailable'?'Network unavailable':discovery.state==='ready'&&peers.length?'Minds discovered':discovery.state==='sleeping'?'Network resting':discovery.state==='idle'?'Awaiting network':'Discovering'):this.agentNetworkStatus.label;
    if(status&&status.textContent!==label)status.textContent=label;
    if(!active)return;
    const learned=panel.querySelector('[data-network-learned]');if(learned){const text=(this.state?.mind?.memories||[]).filter(m=>m.exchangeOrigin).length+' learned memories';if(learned.textContent!==text)learned.textContent=text;}
    const count=panel.querySelector('[data-discovery-count]'),notice=panel.querySelector('[data-discovery-empty]');
    const message=pilot&&!this.pilotAccess?'Authorize production pilot to discover peers':discovery.state==='unavailable'?(discovery.error||'Discovery unavailable · retrying automatically'):connected.length?(pilot?'Authenticated P2P · Redis '+(discovery.discoveryMode||'active'):'Mutual Q-DNA handshake verified'):peers.length?'Evaluating connection candidates':'Looking for other Agent Minds…';
    const shortLabel=connected.length+' connected';if(count.textContent!==shortLabel)count.textContent=shortLabel;
    const compactMessage=pilot&&!this.pilotAccess?'Pilot authorization required':connected.length?'Q-DNA verified':message;if(notice.textContent!==compactMessage)notice.textContent=compactMessage;
    const list=panel.querySelector('[data-discovery-peers]');
    const ordered=[...peers].sort((a,b)=>Number(linked.has(b.fingerprint))-Number(linked.has(a.fingerprint))||a.id.localeCompare(b.id));
    const limit=window.innerHeight<650?0:window.innerHeight<810?1:2;
    const key=JSON.stringify([limit,ordered.map(p=>[p.fingerprint,p.shared,p.pathways,linked.has(p.fingerprint),discovery.willing.includes(p.fingerprint)])]);
    if(this.discoveryRenderKey!==key){this.discoveryRenderKey=key;
      const rowFor=(p,compact=false)=>{
        const row=document.createElement('li'),icon=quantumImprint(p.fingerprint),copy=document.createElement('div'),name=document.createElement('strong'),meta=document.createElement('small');
        name.textContent=p.id;meta.textContent=p.shared?.length?p.shared.join(' · '):(p.pathways||[]).join(' · ')||'Agent Mind';
        const state=document.createElement('small');state.className='agent-handshake-state';state.textContent=linked.has(p.fingerprint)?'Connected':discovery.willing.includes(p.fingerprint)?'Handshake pending':'Discovered';if(linked.has(p.fingerprint))row.dataset.connected='true';
        copy.append(name,meta);if(!compact)copy.append(state);else{const dot=document.createElement('span');dot.className='network-peer-dot';dot.title=state.textContent;row.append(dot);}
        row.prepend(icon,copy);return row;
      };
      list.replaceChildren(...ordered.slice(0,limit).map(p=>rowFor(p,true)));
      if(ordered.length>limit){const more=document.createElement('li');more.className='network-peer-more';more.textContent='+'+(ordered.length-limit)+' others';list.append(more);}
    }
  }

  refreshNetwork() {
    const now=Date.now();if(this.lastNetworkPaint&&now-this.lastNetworkPaint<50)return;this.lastNetworkPaint=now;
    if(this.external?.locked){this.external.refresh();if(this.bubbles?.items.size)this.bubbles.clear();return;}
    const n=this.timeline.network;
    const connections=this.agentNetworkStatus?.context&&this.agentDiscovery?this.agentDiscovery.connections:[];
    n.setLivePeers(this.timeline.stage,connections.map(p=>({...p,id:p.fingerprint,name:p.id,stage:7,lifeState:'ALIVE',demo:false,connections:[]})));
    if(this.agentDiscovery&&n.liveMode)n.setLiveTraffic(this.agentDiscovery.traffic);
    this.external?.refresh();this.bubbles?.update(now);
  }

  destroy() {
    if (this.disposed) return;
    stopLearning(this);
    this.agentDiscovery.stop();if(this.agentDiscovery!==this.legacyDiscovery)this.legacyDiscovery.stop();
    clearTimeout(this.networkRenderTimer);clearTimeout(this.networkStateTimer);clearInterval(this.lifeTimer);clearInterval(this.energyTimer); this.listeners.abort(); this.stabilityRow?.remove();
    this.bubbles?.destroy();this.cognition.destroy();this.onboarding?.hide(); this.db.close(); document.querySelector('#app')?.classList.remove('gameplay-mode');
    super.destroy();
  }
}
