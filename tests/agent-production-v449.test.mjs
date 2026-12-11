import test from 'node:test';
import assert from 'node:assert/strict';
import {pilotProfile,populatePilot,authorizePilot,PILOT_ROOM} from '../src/network/production-pilot.js';
import {createGameplayMindling} from '../src/app/gameplay-state.js';
import {createLocalIdentity} from '../src/identity/identity.js';
import {prepareLocalQdna} from '../src/identity/qdna-local.js';
import {createMemorySeal,verifyMemoryLedger,createMemoryLedgerVerifier,memorySealRoot,memoryHeadId} from '../src/identity/qdna-memory-seal.js';
import {assertNetworkCertificateScope} from '../src/network/agent-network-protocol.js';
import {verifyQdnaCertificate} from '../src/identity/qdna-certificate.js';
import {signP2P,verifyP2P,sessionNonce} from '../src/network/agent-p2p-proof.js';
import {approvedKnowledgeProofs} from '../src/network/agent-knowledge-runtime.js';
import {memoryTopicCompatible} from '../src/network/agent-knowledge-policy.js';
import {NetworkSimulation,Morphology,BUDGET} from '../src/preview/evolution-model.js';
import {RenderBuffers,remoteCentersForCount} from '../src/preview/evolution-scene.js';
import {memorySignature,graphData} from '../src/memory/graph-data.js';
import server from '../src/server/agent-p2p-signal.cjs';
Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks:{request:async(_n,fn)=>fn()}}});
function blank(){const now=Date.now();return {version:1,revision:0,now,origin:now,clockResets:0,player:{id:crypto.randomUUID()},tombstones:[],mind:null};}
test('four pilot profiles have 24 current fixture memories each, 6 common and 72 distinct individual claims',()=>{
 const profiles=[1,2,3,4].map(n=>pilotProfile('mindling'+n));
 assert.equal(pilotProfile('mindling5'),null);
 const all=new Set(profiles.flatMap(p=>p.facts.map(f=>f[1])));assert.equal(all.size,78);
 for(const p of profiles){
  const s=createGameplayMindling(blank(),p,{mindlingId:'ML-AAAA-BBBB-CCCC'});assert.equal(s.mind.stage,1);assert.equal(s.mind.memories.length,0);
  populatePilot(s,p);assert.equal(s.mind.stage,7);assert.equal(s.mind.networkPilot,true);assert.equal(s.mind.memories.length,24);assert.ok(s.mind.memories.every(m=>m.source==='PILOT_FIXTURE'&&memoryTopicCompatible(m,'Gaming')));
  assert.equal(graphData(s.mind).stats.canonical,24);
 }
});
test('pilot Q-DNA and sealed fixture sharing are isolated from sandbox and regular production',async()=>{
 const p=pilotProfile('mindling1'),identity=await createLocalIdentity(),state=populatePilot(createGameplayMindling(blank(),p,identity),p),record=await prepareLocalQdna(identity,state.mind,'pilot');
 const cert=await verifyQdnaCertificate(record.certificate);assert.equal(cert.valid,true);assertNetworkCertificateScope(cert.manifest,'pilot');assert.throws(()=>assertNetworkCertificateScope(cert.manifest,'production'));assert.throws(()=>assertNetworkCertificateScope(cert.manifest,'sandbox'));
 const context={id:identity.mindlingId,fingerprint:record.fingerprint},db={readQdna:async()=>({identity,record,marker:{fingerprint:record.fingerprint}}),assertAgentNetworkEligible:async()=>{}};
 const wire=await signP2P(db,context,{room:PILOT_ROOM,session:sessionNonce(),kind:'presence',scope:'pilot'},()=>true);
 assert.equal((await verifyP2P(wire,{scope:'pilot',room:PILOT_ROOM})).sender,context.fingerprint);
 await assert.rejects(()=>verifyP2P(wire,{scope:'production'}));await assert.rejects(()=>verifyP2P(wire));
 const seals=[];let previous=await memorySealRoot(record.certificate);
 for(const memory of state.mind.memories){const seal=await createMemorySeal({identity,record,memory,sequence:seals.length+1,previous,classification:'created',assertAuthorized:async()=>{}});seals.push(seal);previous=seal.hash;}
 const head={id:memoryHeadId(record.fingerprint),fingerprint:record.fingerprint,count:24,hash:previous},ledger=await verifyMemoryLedger({head,seals},record.certificate);
 const cached=createMemoryLedgerVerifier();assert.equal((await cached({head,seals},record.certificate)).count,24);assert.equal((await cached({head,seals:structuredClone(seals)},record.certificate)).count,24);const tampered=structuredClone(seals);tampered[0].signatures.classical='A'.repeat(86);await assert.rejects(()=>cached({head,seals:tampered},record.certificate));assert.equal((await cached({head,seals},record.certificate)).count,24);
 assert.equal(ledger.count,24);assert.equal(approvedKnowledgeProofs(state.mind,ledger,'Gaming','pilot').length,24);assert.equal(approvedKnowledgeProofs(state.mind,ledger,'Gaming','production').length,0);
 const privateMind={...state.mind,memories:state.mind.memories.map((m,i)=>i?m:{...m,source:'PRIVATE'})};assert.equal(approvedKnowledgeProofs(privateMind,ledger,'Gaming','pilot').length,23);
});
test('pilot authorization checks the server and rejects a missing token',async()=>{
 await assert.rejects(()=>authorizePilot(''));
 await assert.rejects(()=>authorizePilot('wrong-token',async()=>new Response('{}',{status:401})));
 const token='pilot-test-authorized';process.env.MINDLING_PRODUCTION_PILOT_TOKEN=token;
 const handler=server.signalHandler({fetcher:async()=>{throw Error('Authorization must not touch Redis');}});
 async function call(headers,body){let result;const res={setHeader(){},status(code){this.code=code;return this;},json(data){result={status:this.code,data};return this;}};await handler({method:'POST',headers:{host:'example.test',...headers},body},res);return result;}
 assert.equal((await call({'x-mindling-network':'production-pilot',authorization:'Bearer '+token},{op:'pilot-check'})).status,200);
 assert.equal((await call({'x-mindling-network':'production-pilot',authorization:'Bearer invalid-token'},{op:'pilot-check'})).status,401);
 assert.equal((await call({'x-mindling-network':'production-pilot',authorization:'Bearer '+token},{op:'join',room:'other'})).status,400);
});
test('live scene draws four and sixteen connected brains and clears disconnected slots',()=>{
 const now=Date.now(),net=new NetworkSimulation(),m=new Morphology(),b=new RenderBuffers();
 m.select(7,true);b.rebuild(m);const central=b.segmentCount;
 for(const n of [4,16,2,0]){const peers=Array.from({length:n},(_,i)=>({id:'real-'+i,name:'Mind '+i,stage:7,lifeState:'ALIVE',expiresAt:now+60000}));net.setLivePeers(7,peers,now);assert.equal(net.peers.filter(p=>p.id).length,n);b.segmentCount=central;b.animate(m,net,1,false);assert.equal(b.networkCount,32*n);assert.equal(remoteCentersForCount(n).length,n);assert.ok(b.radii.slice(BUDGET.neurons+n*BUDGET.remoteNeurons).every(x=>x===0));}
});
test('memory origin changes invalidate the graph without adding review-only claims',()=>{
 const m={id:'a',concept:'Rendering',content:'Frustum culling avoids drawing objects outside a camera view.',category:'Gaming'};
 const state={memories:[m],networkReviewEvidence:[{concept:'Review',content:'Deferred claim'}]};
 const next={...state,memories:[{...m,exchangeOrigin:{sender:'a'.repeat(96),proofHash:'b'.repeat(96),mindlingId:'ML-AAAA-BBBB-CCCC'}}]};
 assert.notEqual(memorySignature(state),memorySignature(next));assert.equal(graphData(next).stats.canonical,1);
});

test('fresh pilot signed presence enters actual server verifier, invalid proof does not touch Redis',async()=>{
 const token='pilot-test-actual-verifier',previous={token:process.env.MINDLING_PRODUCTION_PILOT_TOKEN,url:process.env.MINDLING_NETWORK_REDIS_REST_URL,redis:process.env.MINDLING_NETWORK_REDIS_REST_TOKEN};
 process.env.MINDLING_PRODUCTION_PILOT_TOKEN=token;process.env.MINDLING_NETWORK_REDIS_REST_URL='https://redis.example.test';process.env.MINDLING_NETWORK_REDIS_REST_TOKEN='test-only';
 try{
 const identity=await createLocalIdentity(),state=populatePilot(createGameplayMindling(blank(),pilotProfile('mindling1'),identity),pilotProfile('mindling1')),record=await prepareLocalQdna(identity,state.mind,'pilot');
 const context={id:identity.mindlingId,fingerprint:record.fingerprint},db={readQdna:async()=>({identity,record,marker:{fingerprint:record.fingerprint}}),assertAgentNetworkEligible:async()=>{}};
 const session=sessionNonce(),wire=await signP2P(db,context,{room:PILOT_ROOM,session,kind:'presence',scope:'pilot',sdp:JSON.stringify({degree:0,slots:9,anchor:null})},()=>true);
 let requests=0;
 const handler=server.signalHandler({fetcher:async(_url,options)=>{requests++;assert.equal(JSON.parse(options.body)[0],'EVALSHA');
 return new Response(JSON.stringify({result:[[200,JSON.stringify([{fingerprint:context.fingerprint,id:context.id,session,createdAt:wire.payload.createdAt,expiresAt:wire.payload.expiresAt,expansion:{degree:0,slots:9,anchor:null}}]),'[]'],5]}));}});
 const call=async(w)=>{let result;const res={setHeader(){},status(code){this.code=code;return this;},json(data){result={status:this.code,data};return this;}};await handler({method:'POST',headers:{host:'example.test','x-mindling-network':'production-pilot',authorization:'Bearer '+token},body:{room:PILOT_ROOM,op:'join',session,wire:w,mailbox:true}},res);return result;};
 const ok=await call(wire);assert.equal(ok.status,200,JSON.stringify(ok));assert.equal(requests,1);
 const bad=structuredClone(wire);bad.payload.createdAt-=600000;bad.payload.expiresAt-=600000;const stale=await call(bad);assert.deepEqual(stale,{status:400,data:{error:'INVALID_SIGNATURE',reason:'PROOF_EXPIRED_OR_CLOCK_SKEW'}});assert.equal(requests,1);
 const tampered=structuredClone(wire);tampered.signatures.postQuantum='A'.repeat(4412);const rejected=await call(tampered);assert.equal(rejected.status,400);assert.equal(rejected.data.error,'INVALID_SIGNATURE');assert.equal(requests,1);
 }finally{for(const [key,value] of [['MINDLING_PRODUCTION_PILOT_TOKEN',previous.token],['MINDLING_NETWORK_REDIS_REST_URL',previous.url],['MINDLING_NETWORK_REDIS_REST_TOKEN',previous.redis]]){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
});
