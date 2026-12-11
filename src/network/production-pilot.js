// Explicit operator-only cohort. A display name is never an authorization.
import {growCanonical} from '../brain/canonical-growth.js';
import {capturedContent} from '../memory/content-integrity.js';
import {normalize} from '../learning/text.js';
import {newMemoryEvolution} from '../memory/evolution-policy.js';
import {assignCategory} from '../semantic/memory-intelligence.js';
import {recordPathwayLearning} from '../pathways/pathways.js';
import {energyCapacityForStage,setEnergyStage} from '../economy/energy.js';
import {AgentMultiPeer} from './agent-multi-peer.js';
import {NetworkMeter} from './agent-network-meter.js';
export const PILOT_ROOM='production-pilot-v449';
const profiles=[
 [['Gaming','Developer','Analyst'],[.7,.35,.3]],
 [['Gaming','Researcher','Developer'],[.3,.15,.25]],
 [['Gaming','Creator','Social'],[.15,.25,.1]],
 [['Gaming','Analyst','Researcher'],[.75,.65,.6]]
];
const common=[
 ['Game loops','A fixed time step can make game simulation more consistent.'],
 ['Level design','Playtesting helps designers identify unclear level navigation.'],
 ['Rendering','Frustum culling avoids drawing objects outside a camera view.'],
 ['Animation','Interpolation estimates values between animation keyframes.'],
 ['Input buffering','Input buffering can preserve a player action until a game accepts it.'],
 ['Game physics','Continuous collision detection can reduce tunneling between simulation steps.']
];
const facts=[
 [
 ['Game AI','Behavior trees organize decisions using hierarchical control nodes.'],
 ['Pathfinding','A-star combines path cost with a heuristic estimate.'],
 ['Collision detection','Bounding boxes can approximate collision detection in games.'],
 ['Object pooling','Object pooling reuses allocated objects rather than repeatedly creating them.'],
 ['State machines','Finite state machines model behavior as states and transitions.'],
 ['Navigation meshes','A navigation mesh represents traversable areas for movement planning.'],
 ['Physics substeps','Physics substeps split a simulation interval into smaller updates.'],
 ['Steering behaviors','Steering behaviors generate local movement adjustments from environmental inputs.'],
 ['Entity components','Entity component systems compose game objects from data and systems.'],
 ['Spatial partitioning','Spatial partitioning limits the number of nearby objects considered for interaction.'],
 ['Ray casting','Ray casting checks intersections along a directed line.'],
 ['Contact manifolds','Contact manifolds describe contact points between colliding bodies.'],
 ['Broad phase','Broad phase collision detection identifies potential pairs before detailed tests.'],
 ['Command pattern','A command object can represent a player action independently of its execution.'],
 ['Event queues','Event queues decouple event production from later event processing.'],
 ['Deterministic random','A seeded random generator can reproduce a sequence of values.'],
 ['Inverse kinematics','Inverse kinematics estimates joint configurations for a target position.'],
 ['Unit tests','Unit tests exercise isolated game logic with controlled inputs.']
 ],[
 ['Networking','Client prediction can reduce perceived input latency.'],
 ['Multiplayer games','Server authority can help resolve conflicting client actions.'],
 ['Network interpolation','Network interpolation can smooth movement between received state updates.'],
 ['Dynamic obstacles','Dynamic obstacles can require a navigation plan to be updated.'],
 ['Procedural generation','Procedural generation uses algorithms to generate game content.'],
 ['Level streaming','Level streaming loads parts of a game world as needed.'],
 ['Snapshot replication','Snapshot replication sends selected game state to remote clients.'],
 ['Delta compression','Delta compression encodes changes relative to a known reference state.'],
 ['Rollback','Rollback netcode can resimulate earlier game states after late input arrives.'],
 ['Input sequence','Sequence numbers can help identify out of order player input.'],
 ['Interest management','Interest management limits updates to entities relevant to a client.'],
 ['Lag compensation','Lag compensation can evaluate actions against a historical game state.'],
 ['Reliability','Reliable messaging can retransmit a packet that was not acknowledged.'],
 ['Jitter buffers','A jitter buffer can absorb variations in network delivery time.'],
 ['Reconciliation','Client reconciliation corrects predicted state using an authoritative update.'],
 ['Spatial hashing','Spatial hashing assigns objects to indexed spatial cells.'],
 ['Priority queues','A priority queue retrieves elements according to their assigned priority.'],
 ['Replay data','Recording inputs can support deterministic simulation replay.']
 ],[
 ['Audio','Spatial audio can communicate the direction of a game event.'],
 ['Texture atlases','A texture atlas packs multiple images into one texture.'],
 ['Camera systems','A camera dead zone can reduce small unwanted camera movements.'],
 ['Accessibility','Remappable controls can improve accessibility in games.'],
 ['Animation blending','Animation blending combines weighted poses from different animation clips.'],
 ['Camera occlusion','Camera occlusion handling can reveal a character hidden by scene geometry.'],
 ['Input remapping','Input remapping allows players to assign actions to different controls.'],
 ['Keyframe curves','A keyframe curve defines how a parameter changes over time.'],
 ['Sprite sheets','A sprite sheet stores multiple sprite frames in one image.'],
 ['Normal maps','Normal maps modify surface lighting without changing the underlying mesh.'],
 ['Color contrast','Sufficient color contrast helps distinguish important interface elements.'],
 ['Audio mixing','Audio mixing combines sound signals at controlled levels.'],
 ['Animation events','Animation events can trigger gameplay actions at selected frames.'],
 ['Visual feedback','Visual feedback communicates changes in game state to the player.'],
 ['Particle systems','Particle systems represent effects using many short lived elements.'],
 ['Sound envelopes','A sound envelope describes changes in amplitude over time.'],
 ['User testing','User testing can reveal confusing controls and interface labels.'],
 ['Motion cues','Motion cues can guide player attention toward a changing object.']
 ],[
 ['Game balancing','An asymmetric game can balance different abilities through trade-offs.'],
 ['Game mechanics','Feedback loops can affect the balance of a game system.'],
 ['Save systems','Checkpoint saves restore progress from a defined point in a game.'],
 ['Difficulty','Adaptive difficulty changes challenge based on observed performance.'],
 ['Game testing','A reproducible bug report records steps and the expected and actual behavior.'],
 ['Game economies','Resource sinks remove currency from a game economy.'],
 ['Performance profiling','Profiling measures execution time and resource use to locate bottlenecks.'],
 ['Player telemetry','Player telemetry records selected gameplay events for analysis.'],
 ['Checkpoint recovery','Checkpoint recovery can restore a known game state after failure.'],
 ['Frame budgets','A frame budget limits the time available for one rendered frame.'],
 ['Load testing','Load testing measures how a game service behaves under increased activity.'],
 ['Resource sources','Resource sources introduce currency or items into a game economy.'],
 ['Strategy tradeoffs','Opportunity costs arise when choosing one action excludes another.'],
 ['A B testing','A controlled comparison can evaluate alternative game designs.'],
 ['Latency measurement','Round trip latency measures the time for a request and response.'],
 ['Memory profiling','Memory profiling helps locate allocations and retained objects.'],
 ['Regression testing','Regression tests detect failures in previously working behavior.'],
 ['Difficulty curves','A difficulty curve describes how challenge changes through progression.']
 ]
];
export function pilotProfile(name){
 const n=/^mindling([1-4])$/i.exec(String(name).trim());if(!n)return null;
 const index=Number(n[1])-1,[pathways,[thinking,unknown,social]]=profiles[index];
 return {name:'mindling'+(index+1),pathways:[...pathways],traits:{creativity:1-thinking,logic:thinking,curiosity:1-unknown,caution:unknown,sociality:1-social,independence:social},facts:[...common,...facts[index]]};
}
export function populatePilot(state,profile){
 const mind=state.mind,now=state.now;
 if(!mind||mind.stage!==1||mind.memories.length||mind.name!==profile.name||profile.facts.length!==24)throw Error('Pilot birth requires a new Mindling');
 mind.networkPilot=true;mind.stage=7;mind.enteredAt=now;mind.energy={...setEnergyStage(mind.energy,7,now),remaining:energyCapacityForStage(7)};
 for(const [concept,content] of profile.facts){
  const memory={id:crypto.randomUUID(),concept,content,normalized:normalize(content),normalizedConcept:normalize(concept),createdAt:now,...newMemoryEvolution(now),contentIntegrity:capturedContent(content),networkShareable:true,networkTopic:'Gaming',source:'PILOT_FIXTURE',intelligence:{kind:'claim',current:true,verification:'unverified-agent-claim'},relatedMemoryIds:[]};
  Object.assign(memory,growCanonical(mind,'pilot:'+memory.id));assignCategory(mind,memory,{category:'Gaming',topic:concept});mind.memories.push(memory);
  recordPathwayLearning(mind,memory,{eventId:'pilot:'+memory.id,activity:'AGENT_EXCHANGE',at:now});
 }
 return state;
}
export function pilotToken(){try{return sessionStorage.getItem('mindling-production-pilot-token')||'';}catch{return '';}}
export function savePilotToken(token){try{sessionStorage.setItem('mindling-production-pilot-token',token);}catch{}}
export async function authorizePilot(token,fetcher=globalThis.fetch){
 if(typeof token!=='string'||token.length<10||token.length>1000)throw Error('Enter the pilot access token.');
 const response=await fetcher('/api/mindling/p2p-signal',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json','Authorization':'Bearer '+token,'X-Mindling-Network':'production-pilot'},body:JSON.stringify({op:'pilot-check'})});
 if(!response.ok||!(await response.json()).authorized)throw Error('Production pilot authorization failed.');
}
export function createPilotTransport(db,onChange,{token,onKnowledge,fetcher=globalThis.fetch}){
 const meter=new NetworkMeter();const transport=new AgentMultiPeer(db,onChange,{room:PILOT_ROOM,scope:'pilot',capacity:Math.min(16,navigator.deviceMemory&&navigator.deviceMemory<=2?4:navigator.hardwareConcurrency>=12&&navigator.deviceMemory>=8?16:9),fetcher:(url,opts)=>meter.measure('p2p-signal:'+JSON.parse(opts.body).op,opts.body,()=>fetcher(url,{...opts,headers:{...opts.headers,Authorization:'Bearer '+token,'X-Mindling-Network':'production-pilot'}})),onKnowledge});transport.meter=meter;return transport;
}
