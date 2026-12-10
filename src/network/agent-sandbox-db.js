import {openAgentSandbox} from './agent-sandbox-store.js';
import {createLocalIdentity} from '../identity/identity.js';
import {prepareLocalQdna} from '../identity/qdna-local.js';
import {createMemorySeal,verifyMemoryLedger,memorySealRoot,memorySnapshot,memoryHeadId} from '../identity/qdna-memory-seal.js';
import {lifecycleLock} from '../identity/qdna-lifecycle.js';
import {capturedContent} from '../memory/content-integrity.js';
import {normalize} from '../learning/text.js';
import {neuralSeedRecords} from '../brain/neural-seed-state.js';
import {growCanonical} from '../brain/canonical-growth.js';
import {assignCategory} from '../semantic/memory-intelligence.js';
import {newMemoryEvolution} from '../memory/evolution-policy.js';
const FACTS=[
 ['Procedural generation','Procedural generation uses algorithms to generate game content.'],
 ['Collision detection','Bounding boxes can approximate collision detection in games.'],
 ['Game loops','A fixed time step can make game simulation more consistent.'],
 ['Pathfinding','A-star combines path cost with a heuristic estimate.'],
 ['Game mechanics','Feedback loops can affect the balance of a game system.'],
 ['Level design','Playtesting helps designers identify unclear level navigation.'],
 ['Rendering','Frustum culling avoids drawing objects outside a camera view.'],
 ['Animation','Interpolation estimates values between animation keyframes.'],
 ['Networking','Client prediction can reduce perceived input latency.'],
 ['Audio','Spatial audio can communicate the direction of a game event.'],
 ['Game balancing','An asymmetric game can balance different abilities through trade-offs.'],
 ['Input buffering','Input buffering can preserve a player action until a game accepts it.'],
 ['Level streaming','Level streaming loads parts of a game world as needed.'],
 ['Game physics','Continuous collision detection can reduce tunneling between simulation steps.'],
 ['Save systems','Checkpoint saves restore progress from a defined point in a game.'],
 ['Accessibility','Remappable controls can improve accessibility in games.'],
 ['Game AI','Behavior trees organize decisions using hierarchical control nodes.'],
 ['Texture atlases','A texture atlas packs multiple images into one texture.'],
 ['Camera systems','A camera dead zone can reduce small unwanted camera movements.'],
 ['Difficulty','Adaptive difficulty changes challenge based on observed performance.'],
 ['Game testing','A reproducible bug report records steps and the expected and actual behavior.'],
 ['Game economies','Resource sinks remove currency from a game economy.'],
 ['State machines','Finite state machines model behavior as states and transitions.'],
 ['Multiplayer games','Server authority can help resolve conflicting client actions.']
];
const ADDITIONAL_FACTS=[
 ['Navigation meshes','A navigation mesh represents traversable areas for movement planning.'],
 ['Animation blending','Animation blending combines weighted poses from different animation clips.'],
 ['Physics substeps','Physics substeps split a simulation interval into smaller updates.'],
 ['Network interpolation','Network interpolation can smooth movement between received state updates.'],
 ['Camera occlusion','Camera occlusion handling can reveal a character hidden by scene geometry.'],
 ['Performance profiling','Profiling measures execution time and resource use to locate bottlenecks.'],
 ['Player telemetry','Player telemetry records selected gameplay events for analysis.'],
 ['Dynamic obstacles','Dynamic obstacles can require a navigation plan to be updated.'],
 ['Steering behaviors','Steering behaviors generate local movement adjustments from environmental inputs.'],
 ['Object pooling','Object pooling reuses allocated objects rather than repeatedly creating them.'],
 ['Input remapping','Input remapping allows players to assign actions to different controls.'],
 ['Checkpoint recovery','Checkpoint recovery can restore a known game state after failure.']
];
// Deliberately conflicting synthetic claims: never verified knowledge.
const CONTRAST_FACTS=[
 ['Rendering','Frustum culling avoids drawing objects outside a camera view.','Frustum culling does not avoid drawing objects outside a camera view.'],
 ['Game physics','Continuous collision detection can reduce tunneling between simulation steps.','Continuous collision detection cannot reduce tunneling between simulation steps.'],
 ['Input buffering','Input buffering can preserve a player action until a game accepts it.','Input buffering cannot preserve a player action until a game accepts it.'],
 ['Animation','Interpolation estimates values between animation keyframes.','Interpolation does not estimate values between animation keyframes.'],
 ['Game AI','Behavior trees organize decisions using hierarchical control nodes.','Behavior trees do not organize decisions using hierarchical control nodes.']
];
// A seed reproduces the fixture distribution, never the identity keys.
export async function createSandboxAgent(seed=null,{activation='sandbox'}={}){
 const identity=await createLocalIdentity(),now=Date.now();
 seed=seed===null||seed===''?crypto.getRandomValues(new Uint32Array(1))[0]:Number(seed);
 if(!Number.isInteger(seed)||seed<0||seed>0xffffffff)throw Error('Use a scenario seed from 0 to 4294967295');
 let x=seed>>>0;
 const random=()=>{x=(x+0x6D2B79F5)>>>0;let t=x;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296;};
 const pick=n=>Math.floor(random()*n);
 const extras=['Developer','Researcher','Creator','Analyst','Social'],first=pick(extras.length);
 const pathways=['Gaming',extras[first],extras[(first+1+pick(extras.length-1))%extras.length]];
 const neural=neuralSeedRecords();
 const mind={id:identity.mindlingId,mindlingId:identity.mindlingId,name:['Nova','Orion','Vega','Lyra','Atlas'][pick(5)]+'-'+identity.mindlingId.slice(-4),stage:7,life:{lifeState:'ALIVE'},originPathways:pathways,pathways,traits:{creative:pick(101),exploratory:pick(101),collaborative:pick(101)},memories:[],networkSent:[],networkExchangeHistory:[],nodes:neural.neurons,synapses:neural.synapses,categories:[],pathwayEvidence:[]};
 const record=await prepareLocalQdna(identity,mind,activation);
 const seals=[];let previous=await memorySealRoot(record.certificate);
 const facts=[...FACTS];for(let i=facts.length-1;i>0;i--){const j=pick(i+1);[facts[i],facts[j]]=[facts[j],facts[i]];}
 for(const [concept,content] of facts.slice(0,4+pick(3))){
  const memory={id:crypto.randomUUID(),concept,content,normalized:normalize(content),normalizedConcept:normalize(concept),createdAt:now,...newMemoryEvolution(now),contentIntegrity:capturedContent(content),networkShareable:true,networkTopic:'Gaming',source:'SANDBOX_FIXTURE',intelligence:{kind:'claim',current:true,verification:'unverified-agent-claim'},relatedMemoryIds:[]};
  const route=growCanonical(mind,'fixture:'+memory.id);Object.assign(memory,route);
  assignCategory(mind,memory,{category:'Gaming',topic:concept});
  const seal=await createMemorySeal({identity,record,memory,sequence:seals.length+1,previous,classification:'created',assertAuthorized:async()=>{}});
  previous=seal.hash;seals.push(seal);mind.memories.push(memory);
 }
 return {seed,identity,record,state:{mind},seals,head:{id:memoryHeadId(record.fingerprint),fingerprint:record.fingerprint,count:seals.length,hash:previous}};
}
export async function sandboxDatabase({seed=null,instance=null}={}){
 const store=await openAgentSandbox(instance);
 const lock=operation=>lifecycleLock(operation,true,'mindling-qdna-sandbox:'+store.name);
 const ensure=async()=>lock(async()=>{
  let saved=await store.read();if(!saved){await store.compareSave(null,await createSandboxAgent(seed));saved=await store.read();}return saved;
 });
 await ensure();
 const api={
  networkLock:lock,
  readSnapshot:store.read,
  async get(name,id){if(name!=='gameplay'||id!=='primary')throw Error('Sandbox store unsupported');return {state:(await store.read()).state};},
  async readQdna(id){const s=await store.read();if(s.identity.mindlingId!==id)throw Error('Sandbox identity changed');return {identity:s.identity,record:s.record,marker:{fingerprint:s.record.fingerprint}};},
  async assertAgentNetworkEligible(id,fingerprint){const s=await store.read();if(s.state.mind.id!==id||s.record.fingerprint!==fingerprint||s.state.mind.stage!==7||s.state.mind.life.lifeState!=='ALIVE')throw Error('Sandbox identity unavailable');},
  async readMemorySealLedger(fp){const s=await store.read();if(s.record.fingerprint!==fp)throw Error('Sandbox ledger changed');return {head:s.head,seals:s.seals};},
  async changeGameplay(reducer,{requireExchangeSeal=null,networkContext=null}={}){
   return lock(async()=>{
    const s=await store.read();
    if(networkContext&&(s.identity.mindlingId!==networkContext.id||s.record.fingerprint!==networkContext.fingerprint))throw Error('Sandbox identity changed');
    const next=reducer(structuredClone(s.state));
    const ledger=await verifyMemoryLedger({head:s.head,seals:s.seals},s.record.certificate);
    const old=new Map(s.state.mind.memories.map(m=>[m.id,m]));
    const additions=next.mind.memories.filter(m=>!old.has(m.id));
    if(next.mind.id!==s.state.mind.id||next.mind.memories.length!==old.size+additions.length||next.mind.memories.some(m=>old.has(m.id)&&memorySnapshot(old.get(m.id))!==memorySnapshot(m)))throw Error('Unsupported sandbox mutation');
    let previous=ledger.hash,sequence=ledger.count;const seals=[...ledger.seals];
    const guard=async()=>{const current=await store.read();if(current.revision!==s.revision)throw Error('Sandbox changed');};
    for(const memory of additions){const seal=await createMemorySeal({identity:s.identity,record:s.record,memory,sequence:++sequence,previous,classification:'created',assertAuthorized:guard});previous=seal.hash;seals.push(seal);}
    if(requireExchangeSeal&&!seals.slice(ledger.count).some(x=>x.payload.memoryId===requireExchangeSeal))throw Error('Required seal missing');
    if(networkContext&&(networkContext.expiresAt!==undefined&&networkContext.expiresAt<=Date.now()||networkContext.isCurrent&&!networkContext.isCurrent()))throw Error('Sandbox exchange expired before commit');
    await store.compareSave(s.revision,{...s,state:next,seals,head:{id:memoryHeadId(s.record.fingerprint),fingerprint:s.record.fingerprint,count:sequence,hash:previous}});
    return next;
   });
  },
  async addFixture({contrast=false}={}){
   let added=null;
   await api.changeGameplay(s=>{
    const mind=s.mind;
    if(mind.memories.length>=1000)return s;
    const known=new Set(mind.memories.map(m=>normalize(m.content)));
    const available=[...FACTS,...ADDITIONAL_FACTS].filter(([,content])=>!known.has(normalize(content)));
    const contrasts=CONTRAST_FACTS.filter(([,base,opposite])=>known.has(normalize(base))&&!known.has(normalize(opposite)));
    const fact=contrast?contrasts.map(([concept,,opposite])=>[concept,opposite])[0]:available[(parseInt(mind.id.slice(-4),16)+mind.memories.length)%available.length];
    if(!fact)return s;
    const [concept,content]=fact,now=Date.now();
    const memory={id:crypto.randomUUID(),concept,content,normalized:normalize(content),normalizedConcept:normalize(concept),createdAt:now,...newMemoryEvolution(now),contentIntegrity:capturedContent(content),networkShareable:true,networkTopic:'Gaming',source:'SANDBOX_FIXTURE',intelligence:{kind:'claim',current:true,verification:'unverified-agent-claim'},relatedMemoryIds:[]};
    Object.assign(memory,growCanonical(mind,'fixture:'+memory.id));assignCategory(mind,memory,{category:'Gaming',topic:concept});mind.memories.push(memory);added=concept;return s;
   });
   return added;
  },
  async reset(seed=null){return lock(async()=>{const old=await store.read();await store.compareSave(old.revision,await createSandboxAgent(seed));});},
  close:store.close
 };
 return api;
}
