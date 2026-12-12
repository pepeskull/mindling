import {reconcileAreaEvidence} from '../semantic/reconcile-area-evidence.js';
import {memoryViewStore} from '../memory/view-state.js';
import { loadTraining, saveTraining, trainingSource } from '../training/persistence.js';
import { reconcileEvolution } from '../preview/sandbox/engine.js';
import { energyAt, migrateLocalEnergy } from '../economy/energy.js';
import { advanceGameplay, migrateGameplay, dashboardLife } from '../app/gameplay-state.js';
import { loadResearchPermissions, saveResearchPermissions, assertResearchGrant } from '../autonomous/research-permissions.js';
import { lifecycleLock, localTimelineEvent, timelineHeadId } from '../identity/qdna-lifecycle.js';
import { memoryHeadId, memorySnapshot, createMemorySeal, verifyMemoryLedger, createMemoryLedgerVerifier } from '../identity/qdna-memory-seal.js';
import { planMemorySeals } from '../identity/qdna-memory-plan.js';
import { developmentHeadId, observeDevelopment, prepareDevelopmentSeal } from '../identity/qdna-development-seal.js';
import { planDevelopment } from '../identity/qdna-development-plan.js';

// Per-database exact-seal cache; every ledger head, link and signature of a new
// or modified record is still checked before a commit.
const transactionLedgerVerifiers=new WeakMap();
function transactionLedger(db,ledger,certificate){let verify=transactionLedgerVerifiers.get(db);if(!verify){verify=createMemoryLedgerVerifier();transactionLedgerVerifiers.set(db,verify);}return verify(ledger,certificate);}
const databaseMetrics=new WeakMap();
function dbMetrics(db){let m=databaseMetrics.get(db);if(!m){m={commits:0,networkCommits:0,failed:0,mirrorWrites:0,mirrorWritesAvoided:0,totalMs:0,maxMs:0};databaseMetrics.set(db,m);}return m;}
export const databasePerformance=db=>({...dbMetrics(db)});
const DB_NAME = "mindling-db";
const DB_VERSION = 7;
const STORES = ["meta","mindling","identity","neurons","synapses","memories","knowledge","pathways","activities","events","settings","entitlements","life","energyJournal","memorials","gameplay","qdnaIdentity","qdnaEvents","qdnaMemorySeals","qdnaDevelopmentSeals"];
const qdnaMarker = id => `qdna:${id}`;

function addQdna(transaction, record) {
  transaction.objectStore("qdnaIdentity").add(record);
  transaction.objectStore("meta").add({ id: qdnaMarker(record.id), fingerprint: record.fingerprint });
}

function assertLivingIdentity(state, id) {
  if (state?.mind?.id !== id || state.mind.life.lifeState !== 'ALIVE' || advanceGameplay(state).mind.life.lifeState !== 'ALIVE') {
    throw Error('The active Mindling is no longer available for signing.');
  }
}

function recordNeuralLegacy(tx, id, deathAt) {
  if (!id || !Number.isFinite(deathAt)) return;
  const meta = tx.objectStore('meta');
  const marker = meta.get(qdnaMarker(id));
  marker.onsuccess = () => {
    const fingerprint = marker.result?.fingerprint;
    if (!fingerprint) return;
    const head = meta.get(timelineHeadId(fingerprint));
    head.onsuccess = () => {
      if (!head.result) return;
      const store = tx.objectStore('qdnaEvents');
      const event = localTimelineEvent(fingerprint, 'neural-legacy', deathAt);
      const existing = store.get(event.id);
      existing.onsuccess = () => { if (!existing.result) store.add(event); };
    };
  };
}

export class MindlingDatabase {
  #db = null;
  async open() {
    if (!globalThis.indexedDB) throw new Error("IndexedDB is unavailable");
    this.#db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      let abandoned = false;
      request.onupgradeneeded = () => {
        if (abandoned) { request.transaction.abort(); return; }
        const db = request.result;
        for (const store of STORES) if (!db.objectStoreNames.contains(store)) db.createObjectStore(store, { keyPath: "id" });
        const timeline = request.transaction.objectStore('qdnaEvents');
        if (!timeline.indexNames.contains('fingerprint')) timeline.createIndex('fingerprint', 'fingerprint');
        if (!timeline.indexNames.contains('kind')) timeline.createIndex('kind', 'kind');
        const seals = request.transaction.objectStore('qdnaMemorySeals');
        if (!seals.indexNames.contains('fingerprint')) seals.createIndex('fingerprint', 'fingerprint');
        const development=request.transaction.objectStore('qdnaDevelopmentSeals');
        if(!development.indexNames.contains('fingerprint'))development.createIndex('fingerprint','fingerprint');
        request.transaction.objectStore("meta").put({ id: "schema", version: DB_VERSION, application: "play-mindling" });
      };
      request.onsuccess = () => { if (abandoned) request.result.close(); else resolve(request.result); };
      request.onerror = () => reject(request.error || new Error("Could not open local storage"));
      request.onblocked = () => { abandoned = true; reject(new Error("Close other Mindling tabs to finish the storage upgrade. Your data is preserved.")); };
    });
    this.#db.onversionchange = () => this.close();
    return this;
  }
  trainingSource(mindId) { return trainingSource(this.#db, false, mindId); }
  trainingHistory(mindId) { if (!this.#db) return Promise.reject(Error('Local storage is unavailable.')); return loadTraining(this.#db, false, mindId); }
  saveTraining(record) { if (!this.#db) return Promise.reject(Error('Local storage is unavailable.')); return saveTraining(this.#db, false, record); }
  memoryView(id,value){return memoryViewStore(this.#db,false,id,value);}
  researchPermissions(id){return loadResearchPermissions(this.#db,false,id);}
  saveResearchPermissions(id,choice){return saveResearchPermissions(this.#db,false,id,choice);}
  async get(store, id) { return this.#request(store, "readonly", target => target.get(id)); }
  async getAll(store) { return this.#request(store, "readonly", target => target.getAll()); }
  async put(store, value) { return this.#request(store, "readwrite", target => target.put(value)); }
  async changeGameplay(reducer, options) {
    const start=performance.now(),metrics=dbMetrics(this);
    try{const result=await lifecycleLock(() => this.#changeGameplay(reducer, options));metrics.commits++;if(options?.networkContext)metrics.networkCommits++;return result;}
    catch(e){metrics.failed++;throw e;}
    finally{const ms=performance.now()-start;metrics.totalMs+=ms;metrics.maxMs=Math.max(metrics.maxMs,ms);}
  }
  async #changeGameplay(reducer, { identity = null, journal = null, researchGrant=null, qdna = null, requireExchangeSeal = null, networkContext = null } = {}) {
    if (!this.#db) throw Error('Database is not open');
    const names = ['gameplay', 'mindling', 'life', 'identity', 'neurons', 'synapses', 'memories', 'pathways', 'energyJournal', 'memorials', 'settings', 'meta', 'qdnaIdentity'];
    return new Promise((resolve, reject) => {
      const tx = this.#db.transaction([...names, 'qdnaEvents', 'qdnaMemorySeals', 'qdnaDevelopmentSeals'], 'readwrite'), data = {};
      let next, error, pending = names.length;
      for (const name of names) {
        const request = tx.objectStore(name).getAll();
        request.onsuccess = () => {
          data[name] = request.result;
          if (--pending) return;
          try {
            const saved = data.gameplay.find(item => item.id === 'primary');
            if (saved && saved.state?.version !== 1) throw Error('Unsupported gameplay data; existing records have been preserved.');
            const now=Date.now();
            const initial=migrateLocalEnergy(saved?saved.state:migrateGameplay(data,now),now);
            assertResearchGrant(researchGrant,data.settings);
            if(networkContext){
              assertLivingIdentity(initial,networkContext.id);
              if(initial.mind.stage!==7||data.meta.find(item=>item.id===qdnaMarker(networkContext.id))?.fingerprint!==networkContext.fingerprint||networkContext.expiresAt!==undefined&&networkContext.expiresAt<=Date.now()||networkContext.isCurrent&&!networkContext.isCurrent())throw Error('Agent exchange identity changed.');
            }
            next = reconcileAreaEvidence(reconcileEvolution(reducer(structuredClone(initial))));
            next.revision = (initial.revision || 0) + 1;
            if (initial.mind && next.mind?.id !== initial.mind.id && initial.mind.life.lifeState !== 'DECEASED') throw Error('A living identity cannot be replaced.');
            if (next.mind && next.tombstones.some(item => item.id === next.mind.id) && next.mind.life.lifeState !== 'DECEASED') throw Error('A deceased identity cannot be revived.');
            const pilotGenesis=Boolean(qdna&&identity&&next.mind?.networkPilot===true&&next.mind.id!==initial.mind?.id&&next.mind.stage===7&&next.mind.memories.length===24&&JSON.parse(qdna.certificate).manifest.activation==='pilot');
            const persist = (batch = [], development = null) => {
            if(pilotGenesis&&(batch.length!==24||batch.some(s=>s.payload.classification!=='created')))throw Error('All pilot memories must be sealed atomically at birth');
            if(networkContext&&(networkContext.expiresAt!==undefined&&networkContext.expiresAt<=Date.now()||networkContext.isCurrent&&!networkContext.isCurrent()))throw Error('Agent exchange expired before commit.');
            if(development){
              try{assertLivingIdentity(initial,next.mind.id);assertLivingIdentity(next,next.mind.id);}catch{development=null;}
              if(development){tx.objectStore('qdnaDevelopmentSeals').add(development);tx.objectStore('meta').put({id:developmentHeadId(development.fingerprint),fingerprint:development.fingerprint,count:development.payload.sequence,hash:development.hash});}
            }
            if (batch.length) {
              try { if(!pilotGenesis)assertLivingIdentity(initial, next.mind.id); assertLivingIdentity(next, next.mind.id); } catch { batch = []; }
              if(pilotGenesis&&batch.length!==24)throw Error('Pilot genesis authorization expired');
              if (batch.length) {
                const last = batch.at(-1);
                for (const seal of batch) tx.objectStore('qdnaMemorySeals').add(seal);
                tx.objectStore('meta').put({ id: memoryHeadId(last.fingerprint), fingerprint: last.fingerprint, count: last.payload.sequence, hash: last.hash });
              }
            }
            if(requireExchangeSeal&&!batch.some(s=>s.payload.memoryId===requireExchangeSeal&&s.payload.classification==='created'))throw Error('Exchange seal required; memory not saved.');
            if (!saved && data.life.length) tx.objectStore('settings').put({ id: `life-before-v2:${initial.mind?.id || 'unassigned'}`, records: structuredClone(data.life) });
            tx.objectStore('gameplay').put({ id: 'primary', state: next });
            const archive = mind => {
              const archiveId=`life-v2:${mind.id}`;
              // Preserve the first final snapshot; later reloads and births cannot rewrite it.
              if(!data.memorials.some(item=>item.id===archiveId&&item.life?.lifeState==='DECEASED')){
                const fingerprint=data.meta.find(item=>item.id===qdnaMarker(mind.id))?.fingerprint;
                const head=id=>data.meta.find(item=>item.id===id)??null;
                const archiveHeads=fingerprint?{memory:head(memoryHeadId(fingerprint)),development:head(developmentHeadId(fingerprint)),timeline:head(timelineHeadId(fingerprint))}:null;
                tx.objectStore('memorials').put({ id: archiveId, mindling: structuredClone(mind), life: dashboardLife({ mind }), memories: structuredClone(mind.memories), archivedAt: new Date().toISOString(), archiveHeads });
              }
              if (mind.life.lifeState === 'DECEASED') recordNeuralLegacy(tx, mind.id, mind.life.deathAt);
            };
            if (initial.mind && next.mind?.id !== initial.mind.id) archive(initial.mind);
            if (next.mind) {
              const m = next.mind;
              tx.objectStore('mindling').put({ ...dashboardStateRecord(m), id: 'primary' });
              tx.objectStore('life').put(dashboardLife(next));
              for(const [name,values] of [['neurons',m.nodes],['synapses',m.synapses],['memories',m.memories]]){
                // Compare against the actual stored mirror, not a possibly stale UI snapshot.
                // Missing or changed records are always written in the same transaction.
                const prior=networkContext?new Map(data[name].map(value=>[value.id,value])):null;
                for(const value of values){
                  const savedValue=prior?.get(value.id);
                  if(savedValue&&JSON.stringify(savedValue)===JSON.stringify(value)){dbMetrics(this).mirrorWritesAvoided++;continue;}
                  tx.objectStore(name).put(value);dbMetrics(this).mirrorWrites++;
                }
              }
              if (m.life.lifeState === 'DECEASED') archive(m);
            }
            if (identity) {
              if (data.memorials.some(item => item.mindling?.mindlingId === identity.mindlingId || item.mindling?.id === identity.mindlingId)) throw Error('An archived identity cannot be reused.');
              if (!data.identity.some(item => item.id === 'local-identity')) tx.objectStore('identity').put(identity);
              tx.objectStore('identity').put({ ...identity, id: `mindling:${identity.mindlingId}` });
            }
            if (qdna) {
              if (qdna.id !== identity?.mindlingId || qdna.id !== next.mind?.id ||
                  qdna.id === initial.mind?.id || next.mind.life.lifeState !== 'ALIVE') throw Error('Q-DNA does not match the new Mindling.');
              addQdna(tx, qdna);
            }
            if (journal && next.mind) {
              if (data.energyJournal.some(item => item.id === journal.id)) throw Error('Activity already processed');
              const cost = energyAt(initial.mind.energy,next.now).remaining - next.mind.energy.remaining;
              tx.objectStore('energyJournal').put({ ...journal, mindlingId: next.mind.id, at: new Date(next.now).toISOString(), energyCost: cost, balanceAfter: next.mind.energy.remaining });
            }
            };
            // Only the live, authoritative gameplay transaction may create new/revised seals.
            // Keep the transaction active during local WebCrypto; no network or other IDB transaction is awaited.
            const id = next.mind?.id;
            const record = pilotGenesis?qdna:data.qdnaIdentity.find(item => item.id === id);
            const marker = pilotGenesis?{fingerprint:qdna.fingerprint}:data.meta.find(item => item.id === qdnaMarker(id));
            const signer = pilotGenesis?identity:(data.identity.find(item => item.id === 'mindling:' + id) ??
              data.identity.find(item => item.id === 'local-identity' && item.mindlingId === id));
            const safePersist = (batch,development=null) => { try { persist(batch,development); } catch (caught) { error = caught; tx.abort(); } };
            if ((!pilotGenesis&&(!saved || !id || initial.mind?.id !== id || initial.mind.life.lifeState !== 'ALIVE')) ||
                next.mind.life.lifeState !== 'ALIVE' || typeof globalThis.navigator?.locks?.request !== 'function' ||
                !record || record.version !== 1 || marker?.fingerprint !== record.fingerprint || signer?.mindlingId !== id) { persist(); return; }
            const head = data.meta.find(item => item.id === memoryHeadId(record.fingerprint));
            const read = tx.objectStore('qdnaMemorySeals').index('fingerprint').getAll(record.fingerprint);
            const developmentHead=data.meta.find(item=>item.id===developmentHeadId(record.fingerprint));
            const developmentRead=tx.objectStore('qdnaDevelopmentSeals').index('fingerprint').getAll(record.fingerprint);
            read.onsuccess = developmentRead.onsuccess = () => {
              if(read.readyState!=='done'||developmentRead.readyState!=='done')return;
              let plan=[],before,after,wantsDevelopment=false;
              try { plan = planMemorySeals(pilotGenesis?[]:initial.mind.memories, next.mind.memories, read.result, memorySnapshot); }catch{}
              try{
                before=observeDevelopment(pilotGenesis?next.mind:initial.mind);after=observeDevelopment(next.mind);
                wantsDevelopment=!developmentHead||planDevelopment(before,after).length>0;
              }catch{}
              if (!plan.length&&!wantsDevelopment) { safePersist([]); return; }
              let finished = false, cancelled = false, batch = [], development=null;
              const deadline = Date.now() + 15000;
              const authorized = async () => {
                if (cancelled || Date.now() >= deadline) throw Error('Memory seal preparation expired.');
                if(!pilotGenesis)assertLivingIdentity(initial, id);
                assertLivingIdentity(next, id);
              };
              const pulse = () => {
                const keep = tx.objectStore('meta').get('schema');
                keep.onsuccess = () => {
                  if (finished) safePersist(batch,development);
                  else if (Date.now() >= deadline) { cancelled = true; safePersist([]); }
                  else pulse();
                };
              };
              pulse();
              void (async () => {
                await authorized();
                if(wantsDevelopment){
                  try{development=await prepareDevelopmentSeal({identity:signer,record,head:developmentHead,seals:developmentRead.result,before,after,gameplayRevision:next.revision,assertAuthorized:authorized});}catch{development=null;}
                }
                if(!plan.length)return;
                const ledger = await (networkContext?transactionLedger(this,{head,seals:read.result},record.certificate):verifyMemoryLedger({head,seals:read.result},record.certificate));
                let previous = ledger.hash, sequence = ledger.count;
                const prepared = [];
                for (const item of plan) {
                  const seal = await createMemorySeal({ identity: signer, record, ...item,
                    sequence: ++sequence, previous, assertAuthorized: authorized });
                  previous = seal.hash;
                  prepared.push(seal);
                }
                await authorized();
                batch = prepared;
              })().catch(() => { batch = []; }).finally(() => { finished = true; });
            };
          } catch (caught) { error = caught; tx.abort(); }
        };
      }
      tx.oncomplete = () => resolve(next);
      tx.onabort = tx.onerror = () => reject(error || tx.error || Error('Gameplay could not be saved'));
    });
  }
  // Caller holds the lifecycle lock and has verified both signatures and private keys.
  // Import is create-only: never clear a store or replace an existing identity.
  restoreMigration({state,identity,record,timeline,memory,development,journal},checkApproval){
    if(!this.#db)return Promise.reject(Error('Database is not open'));
    return new Promise((resolve,reject)=>{
      const tx=this.#db.transaction(STORES,'readwrite'),gameplay=tx.objectStore('gameplay'),meta=tx.objectStore('meta');
      const protectedStores=STORES.filter(name=>!['gameplay','meta','settings'].includes(name));
      const checks=[gameplay.get('primary'),gameplay.count(),meta.getAll(),...protectedStores.map(name=>tx.objectStore(name).count())];
      let pending=checks.length,failure;
      for(const check of checks)check.onsuccess=()=>{
        if(--pending)return;
        try{
          checkApproval();
          if(checks[0].result?.state?.mind||checks[0].result?.state?.tombstones?.length||checks[1].result>(checks[0].result?1:0)||checks[2].result.some(item=>item.id!=='schema')||checks.slice(3).some(r=>r.result!==0))throw Error('This browser contains an existing identity or archived data. Nothing was changed.');
          const m=state.mind;assertLivingIdentity(state,m.id);
          if(identity.mindlingId!==m.id||record.id!==m.id||timeline.head?.id!==timelineHeadId(record.fingerprint)||memory.head&&memory.head.id!==memoryHeadId(record.fingerprint)||development.head&&development.head.id!==developmentHeadId(record.fingerprint))throw Error('Migration identity or ledger mismatch.');
          checkApproval();
          gameplay.put({id:'primary',state});tx.objectStore('mindling').add(dashboardStateRecord(m));tx.objectStore('life').add(dashboardLife(state));
          tx.objectStore('identity').add({...identity,id:'local-identity'});tx.objectStore('identity').add({...identity,id:'mindling:'+m.id});addQdna(tx,record);
          for(const [name,items] of [['neurons',m.nodes],['synapses',m.synapses],['memories',m.memories],['energyJournal',journal],['qdnaEvents',timeline.events],['qdnaMemorySeals',memory.seals],['qdnaDevelopmentSeals',development.seals]])for(const item of items)tx.objectStore(name).add(item);
          for(const head of [timeline.head,memory.head,development.head])if(head)meta.add(head);
        }catch(error){failure=error;tx.abort();}
      };
      tx.oncomplete=()=>resolve(state);
      tx.onabort=()=>reject(failure||tx.error||Error('Migration could not be saved. Existing data was preserved.'));
    });
  }
  // Public verification projection: never reads the classical identity/private-key store.
  readLegacyPublicRecord(id) {
    if(!this.#db)return Promise.reject(Error('Database is not open'));
    return new Promise((resolve,reject)=>{
      const tx=this.#db.transaction(['gameplay','memorials','meta','qdnaIdentity'],'readonly');
      const gameplay=tx.objectStore('gameplay').get('primary');
      const archives=tx.objectStore('memorials').getAll();
      const marker=tx.objectStore('meta').get(qdnaMarker(id));
      const record=tx.objectStore('qdnaIdentity').get(id);
      tx.oncomplete=()=>{
        if(gameplay.result?.state?.mind?.id===id&&gameplay.result.state.mind.life.lifeState!=='DECEASED'){reject(Error('A living identity is not a legacy.'));return;}
        const matches=archives.result.filter(item=>(item.mindling?.mindlingId??item.mindling?.id)===id&&item.life?.lifeState==='DECEASED');
        const archive=matches.find(item=>item.id==='life-v2:'+id)??(matches.length===1?matches[0]:null);
        if(!archive){resolve(null);return;}
        resolve({life:archive.life,memories:archive.memories,archiveHeads:archive.archiveHeads??null,certificate:record.result?.certificate,fingerprint:record.result?.fingerprint,marker:marker.result?.fingerprint});
      };
      tx.onabort=()=>reject(tx.error||Error('Legacy archive could not be read.'));
    });
  }
  readQdna(id) { return this.#accessQdna(id); }
  commitQdnaMigration(record, matches) { return lifecycleLock(() => this.#accessQdna(record.id, { record, matches })); }

  async assertQdnaLive(id, fingerprint) {
    const [gameplay, marker] = await Promise.all([this.get('gameplay', 'primary'), this.get('meta', qdnaMarker(id))]);
    assertLivingIdentity(gameplay?.state, id);
    if (marker?.fingerprint !== fingerprint) throw Error('The active Q-DNA identity changed.');
  }

  // Read only: network eligibility is not a user-facing permission.
  // Caller must hold the Q-DNA lifecycle lock for a future signing operation.
  async assertAgentNetworkEligible(id, fingerprint) {
    const [gameplay, marker] = await Promise.all([this.get('gameplay','primary'),this.get('meta',qdnaMarker(id))]);
    const state=gameplay?.state;
    assertLivingIdentity(state,id);
    if(state.mind.stage!==7 || marker?.fingerprint!==fingerprint)
      throw Error('Agent network requires a living Agent Mind with the active Q-DNA identity.');
  }

  listQdnaTimelines() {
    return this.#request('qdnaEvents', 'readonly', store => store.index('kind').getAll('anchor'));
  }

  readQdnaTimeline(fingerprint) {
    return this.#timelineTransaction('readonly', [], (tx, finish) => {
      const head = tx.objectStore('meta').get(timelineHeadId(fingerprint));
      const events = tx.objectStore('qdnaEvents').index('fingerprint').getAll(fingerprint);
      head.onsuccess = events.onsuccess = () => {
        if (head.readyState === 'done' && events.readyState === 'done') finish({ head: head.result, events: events.result });
      };
    });
  }

  readDevelopmentSealLedger(fingerprint) {
    if(!this.#db)return Promise.reject(Error('Database is not open'));
    return new Promise((resolve,reject)=>{
      const tx=this.#db.transaction(['meta','qdnaDevelopmentSeals'],'readonly');
      const head=tx.objectStore('meta').get(developmentHeadId(fingerprint));
      const seals=tx.objectStore('qdnaDevelopmentSeals').index('fingerprint').getAll(fingerprint);
      tx.oncomplete=()=>resolve({head:head.result,seals:seals.result});
      tx.onabort=()=>reject(tx.error||Error('Could not read development seals.'));
    });
  }
  readMemorySealLedger(fingerprint) {
    if (!this.#db) return Promise.reject(Error('Database is not open'));
    return new Promise((resolve, reject) => {
      const tx = this.#db.transaction(['meta', 'qdnaMemorySeals'], 'readonly');
      const head = tx.objectStore('meta').get(memoryHeadId(fingerprint));
      const seals = tx.objectStore('qdnaMemorySeals').index('fingerprint').getAll(fingerprint);
      let result;
      head.onsuccess = seals.onsuccess = () => {
        if (head.readyState === 'done' && seals.readyState === 'done') {
          result = { head: head.result, seals: seals.result };
        }
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error || Error('Could not read the memory seal ledger.'));
    });
  }

  // Caller must hold the Q-DNA lifecycle lock while signing and through commit.
  // This transaction rechecks the exact stored memory and the ledger head.
  appendMemorySeal(mindlingId, seal, expectedSnapshot, expectedPrevious) {
    if (!this.#db) return Promise.reject(Error('Database is not open'));
    return new Promise((resolve, reject) => {
      const tx = this.#db.transaction(['gameplay', 'meta', 'qdnaMemorySeals'], 'readwrite');
      const meta = tx.objectStore('meta');
      const reads = [tx.objectStore('gameplay').get('primary'),
        meta.get(qdnaMarker(mindlingId)), meta.get(memoryHeadId(seal.fingerprint))];
      let pending = reads.length, failure;
      for (const request of reads) request.onsuccess = () => {
        if (--pending) return;
        try {
          const state = reads[0].result?.state;
          assertLivingIdentity(state, mindlingId);
          if (reads[1].result?.fingerprint !== seal.fingerprint ||
              seal.payload.mindlingId !== mindlingId ||
              seal.payload.previous !== expectedPrevious ||
              (reads[2].result?.hash ?? expectedPrevious) !== expectedPrevious ||
              seal.payload.sequence !== (reads[2].result?.count ?? 0) + 1) {
            throw Error('Memory sealing identity or ledger changed.');
          }
          const current = state.mind.memories.find(memory => memory.id === seal.payload.memoryId);
          if (!current || memorySnapshot(current) !== expectedSnapshot) {
            throw Error('Memory changed while the seal was being signed.');
          }
          const seals = tx.objectStore('qdnaMemorySeals');
          const add = () => {
            seals.add(seal);
            meta.put({ id: memoryHeadId(seal.fingerprint), fingerprint: seal.fingerprint,
              hash: seal.hash, count: seal.payload.sequence });
          };
          if (reads[2].result) add();
          else {
            const count = seals.index('fingerprint').count(seal.fingerprint);
            count.onsuccess = () => {
              try {
                if (count.result) throw Error('Memory seal ledger head is missing.');
                add();
              } catch (error) { failure = error; tx.abort(); }
            };
          }
        } catch (error) { failure = error; tx.abort(); }
      };
      tx.oncomplete = () => resolve(seal);
      tx.onabort = () => reject(failure || tx.error || Error('Memory seal could not be saved.'));
    });
  }

  adoptQdnaTimeline(anchor) {
    return lifecycleLock(() => this.#writeQdnaTimeline(anchor.mindlingId, anchor.fingerprint, (meta, events, head, finish, fail) => {
      if (head) { finish(head); return; }
      const count = events.index('fingerprint').count(anchor.fingerprint);
      count.onsuccess = () => {
        if (count.result) { fail(Error('The saved timeline head is missing.')); return; }
        const next = { id: timelineHeadId(anchor.fingerprint), fingerprint: anchor.fingerprint, hash: anchor.hash, count: 0 };
        events.add(anchor);
        events.add(localTimelineEvent(anchor.fingerprint, 'first-verification', anchor.at));
        meta.add(next);
        finish(next);
      };
    }));
  }

  // The signing service holds the lifecycle lock until this transaction commits.
  appendQdnaEvent(id, event, checkApproval) {
    return this.#writeQdnaTimeline(id, event.fingerprint, (meta, events, head, finish) => {
      checkApproval();
      if (!head || head.hash !== event.payload.previous || event.position !== head.count + 1) throw Error('The timeline changed before signing completed.');
      events.add(event);
      meta.put({ ...head, hash: event.hash, count: event.position });
      finish(event);
    });
  }

  #writeQdnaTimeline(id, fingerprint, write) {
    return this.#timelineTransaction('readwrite', ['gameplay'], (tx, finish, fail) => {
      const meta = tx.objectStore('meta');
      const states = [tx.objectStore('gameplay').get('primary'), meta.get(qdnaMarker(id)), meta.get(timelineHeadId(fingerprint))];
      let outstanding = states.length;
      for (const request of states) request.onsuccess = () => {
        if (--outstanding) return;
        try {
          assertLivingIdentity(states[0].result?.state, id);
          if (states[1].result?.fingerprint !== fingerprint) throw Error('The active Q-DNA identity changed.');
          write(meta, tx.objectStore('qdnaEvents'), states[2].result, finish, fail);
        } catch (error) { fail(error); }
      };
    });
  }

  #timelineTransaction(mode, extra, start) {
    if (!this.#db) return Promise.reject(Error('Database is not open'));
    return new Promise((resolve, reject) => {
      const tx = this.#db.transaction(['meta', 'qdnaEvents', ...extra], mode);
      let result, failure;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(failure || tx.error || Error('The Q-DNA timeline could not be saved.'));
      start(tx, value => { result = value; }, error => { failure = error; tx.abort(); });
    });
  }

  #accessQdna(id, migration) {
    if (!this.#db) return Promise.reject(Error("Database is not open"));
    return new Promise((resolve, reject) => {
      const names = ['qdnaIdentity', 'meta', 'identity'];
      const tx = this.#db.transaction(migration ? [...names, 'gameplay'] : names, migration ? 'readwrite' : 'readonly');
      const scoped = tx.objectStore('identity').get(`mindling:${id}`);
      const legacy = tx.objectStore('identity').get('local-identity');
      const marker = tx.objectStore('meta').get(qdnaMarker(id));
      const record = tx.objectStore('qdnaIdentity').get(id);
      const gameplay = migration ? tx.objectStore('gameplay').get('primary') : null;
      const requests = [scoped, legacy, marker, record, ...(gameplay ? [gameplay] : [])];
      let pending = requests.length, result, error;
      for (const request of requests) request.onsuccess = () => {
        if (--pending) return;
        const identity = scoped.result ?? (legacy.result?.mindlingId === id ? legacy.result : null);
        result = { identity, marker: marker.result, record: record.result };
        if (!migration || result.record || result.marker) return;
        try {
          const current = gameplay.result?.state;
          if (current?.mind?.id !== id || current.mind.life.lifeState !== 'ALIVE' ||
              advanceGameplay(current).mind.life.lifeState !== 'ALIVE' || !migration.matches(current.mind, identity)) {
            throw Error('The active Mindling changed before Q-DNA could be saved.');
          }
          addQdna(tx, migration.record);
          result.record = migration.record;
          result.marker = { id: qdnaMarker(id), fingerprint: migration.record.fingerprint };
        } catch (caught) { error = caught; tx.abort(); }
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(error || tx.error || Error('Q-DNA could not be saved.'));
    });
  }
  async createMindling(record) {
    return lifecycleLock(() => this.#createMindling(record));
  }
  async #createMindling({ identity, pathways, mindling, neurons, synapses, life }) {
    if (!this.#db) throw new Error("Database is not open");
    const stores = ["identity", "pathways", "neurons", "synapses", "mindling", "life"];
    return new Promise((resolve, reject) => {
      const transaction = this.#db.transaction(stores, "readwrite");
      const putAll = (name, values) => values.forEach(value => transaction.objectStore(name).put(value));
      transaction.objectStore("identity").put(identity);
      putAll("pathways", pathways);
      putAll("neurons", neurons);
      putAll("synapses", synapses);
      // This authoritative record is queued last; IndexedDB commits the transaction atomically.
      transaction.objectStore("mindling").put(mindling);
      transaction.objectStore("life").put(life);
      transaction.oncomplete = () => resolve(mindling);
      transaction.onerror = () => reject(transaction.error || new Error("Creation could not be saved"));
      transaction.onabort = () => reject(transaction.error || new Error("Creation was cancelled"));
    });
  }
  async commitActivity({ learning = null, life, journal }) {
    if (!this.#db) throw new Error("Database is not open");
    const stores = ["life", "energyJournal", ...(learning ? ["memories", "synapses"] : [])];
    return new Promise((resolve, reject) => {
      const transaction = this.#db.transaction(stores, "readwrite");
      transaction.objectStore("life").put(life);
      transaction.objectStore("energyJournal").put(journal);
      if (learning) {
        transaction.objectStore("memories").put(learning.memory);
        (learning.relatedMemories || []).forEach(memory => transaction.objectStore("memories").put(memory));
        transaction.objectStore("synapses").put(learning.synapse);
      }
      transaction.oncomplete = () => resolve({ life, journal, learning });
      transaction.onerror = () => reject(transaction.error || new Error("Activity could not be saved"));
      transaction.onabort = () => reject(transaction.error || new Error("Activity was cancelled"));
    });
  }
  async commitCare(life, careType) {
    if (!this.#db) throw new Error("Database is not open");
    return new Promise((resolve, reject) => {
      const transaction = this.#db.transaction(["life", "events"], "readwrite");
      transaction.objectStore("life").put(life);
      transaction.objectStore("events").put({ id: crypto.randomUUID(), type: "BASIC_CARE", careType, at: life.lastSimulationAt });
      transaction.oncomplete = () => resolve(life);
      transaction.onerror = () => reject(transaction.error || new Error("Care could not be saved"));
    });
  }
  async archiveDeceasedMindling(record) {
    return lifecycleLock(() => this.#archiveDeceasedMindling(record));
  }
  async #archiveDeceasedMindling({ mindling, life, memories }) {
    if (!this.#db) throw new Error("Database is not open");
    if (life.lifeState !== "DECEASED") throw new Error("Only a deceased Mindling can be archived");
    const activeStores = STORES.filter(name => !["meta", "memorials", "qdnaIdentity", "qdnaEvents", "qdnaMemorySeals", "qdnaDevelopmentSeals"].includes(name));
    return new Promise((resolve, reject) => {
      const transaction = this.#db.transaction([...activeStores, "memorials", "meta", "qdnaEvents"], "readwrite");
      transaction.objectStore("memorials").put({ id: `${mindling.mindlingId}-${life.deathTimestamp}`, mindling: structuredClone(mindling), life: structuredClone(life), memories: structuredClone(memories), archivedAt: new Date().toISOString() });
      activeStores.forEach(name => transaction.objectStore(name).clear());
      recordNeuralLegacy(transaction, mindling.mindlingId || mindling.id, Date.parse(life.deathTimestamp));
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error("Memorial could not be preserved"));
    });
  }
  async commitLearning({ memory, relatedMemories = [], synapse }) {
    if (!this.#db) throw new Error("Database is not open");
    return new Promise((resolve, reject) => {
      const transaction = this.#db.transaction(["memories", "synapses"], "readwrite");
      transaction.objectStore("memories").put(memory);
      relatedMemories.forEach(related => transaction.objectStore("memories").put(related));
      transaction.objectStore("synapses").put(synapse);
      transaction.oncomplete = () => resolve({ memory, relatedMemories, synapse });
      transaction.onerror = () => reject(transaction.error || new Error("Learning could not be saved"));
      transaction.onabort = () => reject(transaction.error || new Error("Learning was cancelled"));
    });
  }
  #request(store, mode, operation) {
    if (!this.#db) return Promise.reject(new Error("Database is not open"));
    if (!STORES.includes(store)) return Promise.reject(new Error(`Unknown store: ${store}`));
    return new Promise((resolve, reject) => {
      const request = operation(this.#db.transaction(store, mode).objectStore(store));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  close() { this.#db?.close(); this.#db = null; }
}

export const databaseConfig = Object.freeze({ name: DB_NAME, version: DB_VERSION, stores: [...STORES] });

function dashboardStateRecord(mind) {
  return { ...mind, mindlingId: mind.id, createdAt: new Date(mind.createdAt).toISOString() };
}
