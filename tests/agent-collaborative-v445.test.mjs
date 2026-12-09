import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createSandboxAgent} from '../src/network/agent-sandbox-db.js';
import {createMemorySeal,verifyMemoryLedger,memoryHeadId,memorySealRoot} from '../src/identity/qdna-memory-seal.js';
import {verifyReceivedOrigin} from '../src/network/agent-knowledge-policy.js';
import {signP2P,verifyP2P,sessionNonce} from '../src/network/agent-p2p-proof.js';
import {AgentP2P} from '../src/network/agent-p2p.js';
import {AgentMultiPeer,pairDescriptor,selectPeers} from '../src/network/agent-multi-peer.js';
import {themeFor,nextQuestion,validateDialogue} from '../src/network/agent-collaborative-reasoning.js';
import {verifyRelay} from '../src/network/agent-knowledge-relay.js';
import signalModule from '../src/server/agent-p2p-signal.cjs';
Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks:{request:async(_name,fn)=>fn()}}});
function fixtureDb(agent){
 const {identity,record}=agent;
 let state=agent.state,seals=agent.seals,head=agent.head;
 const context={id:identity.mindlingId,fingerprint:record.fingerprint};
 const eligible=async(id,fp)=>{assert.equal(id,context.id);assert.equal(fp,context.fingerprint);assert.equal(state.mind.life.lifeState,'ALIVE');};
 const db={get:async()=>({state:structuredClone(state)}),readQdna:async()=>({identity,record,marker:{fingerprint:record.fingerprint}}),assertAgentNetworkEligible:eligible,
 readMemorySealLedger:async()=>({head,seals}),
 changeGameplay:async(reducer,{requireExchangeSeal,networkContext}={})=>{
  const next=reducer(structuredClone(state)),old=new Set(state.mind.memories.map(m=>m.id));
  const additions=next.mind.memories.filter(m=>!old.has(m.id));let previous=head.hash,sequence=head.count;
  const newSeals=[];
  for(const memory of additions){const seal=await createMemorySeal({identity,record,memory,sequence:++sequence,previous,classification:'created',assertAuthorized:async()=>{}});previous=seal.hash;newSeals.push(seal);}
  if(requireExchangeSeal)assert.ok(additions.some(m=>m.id===requireExchangeSeal));
  if(networkContext){assert.ok(networkContext.isCurrent());assert.ok(networkContext.expiresAt>Date.now());}
  seals=[...seals,...newSeals];head={id:memoryHeadId(record.fingerprint),fingerprint:record.fingerprint,count:sequence,hash:previous};state=next;return structuredClone(state);
 }};
 return {db,context,record};
}
async function retain(agent,one){
 const seal=await createMemorySeal({identity:agent.identity,record:agent.record,memory:one,sequence:1,previous:await memorySealRoot(agent.record.certificate),classification:'created',assertAuthorized:async()=>{}});
 agent.state.mind.memories=[one];agent.seals=[seal];agent.head={id:memoryHeadId(agent.record.fingerprint),fingerprint:agent.record.fingerprint,count:1,hash:seal.hash};
 return fixtureDb(agent);
}
const [sa,sb,sc]=await Promise.all([createSandboxAgent(1),createSandboxAgent(2),createSandboxAgent(3)]);
const pair=sa.state.mind.memories.flatMap(a=>sb.state.mind.memories.map(b=>[a,b])).find(([a,b])=>themeFor(a,b));
assert.ok(pair,'Seed 1 and 2 have at least one related concept pair');
const third=sc.state.mind.memories.find(m=>!pair.some(x=>x.content===m.content));
assert.ok(third);
const [a,b,c]=await Promise.all([retain(sa,pair[0]),retain(sb,pair[1]),retain(sc,third)]);
const now=Date.now(),community='collab-'+sessionNonce();
const member=(f,n=sessionNonce())=>({fingerprint:f.context.fingerprint,id:f.context.id,session:n,createdAt:Date.now(),expiresAt:Date.now()+300000});
const members=[a,b,c].map(f=>{const m=member(f);m.expiresAt=m.createdAt+300000;return m;});
test('multi-peer descriptors bind both identities and instances, and preserve existing connections',async()=>{
 const ab=await pairDescriptor(community,members[0],members[1]),ba=await pairDescriptor(community,members[1],members[0]);
 assert.equal(ab.room,ba.room);assert.notEqual(ab.role,ba.role);assert.equal(ab.expectedPeer,members[1].fingerprint);
 assert.notEqual(ab.room,(await pairDescriptor(community,members[0],{...members[1],session:sessionNonce()})).room);
 const extras=Array.from({length:8},(_,i)=>({...members[1],fingerprint:(i+1).toString(16).padStart(96,'0'),session:sessionNonce()}));
 assert.equal(selectPeers([members[0],members[1],members[2],...extras],members[0].fingerprint,new Map(),9).length,9);
 let constructed=0,stopped=0,apiCalls=0;
 const manager=new AgentMultiPeer(a.db,()=>{},{room:community,fetcher:async()=>{apiCalls++;throw Error('Unexpected API');},capacity:9,automatic:false,peerFactory:(_db,change,opts)=>{
  constructed++;return {mode:'signaling',stats:{},peers:[],connections:[],conversations:new Map(),traffic:[],candidateType:'Unknown',establishedAt:0,
   active(){return this.mode==='p2p';},sync(){this.mode='p2p';this.connections=[{fingerprint:opts.expectedPeer}];change();},stop(){stopped++;this.mode='disconnected';},resume(){},resetCounters(){},async inspectPath(){}};
 }});
 manager.context=a.context;manager.controller=new AbortController();manager.members=new Map([[members[1].fingerprint,members[1]]]);
 await manager.reconcile(members[0],manager.generation);
 const first=manager.children.get(members[1].fingerprint).agent;
 manager.members.set(members[2].fingerprint,members[2]);await manager.reconcile(members[0],manager.generation);
 assert.equal(constructed,2);assert.equal(manager.connections.length,2);assert.equal(manager.children.get(members[1].fingerprint).agent,first);assert.equal(stopped,0);
 manager.setDiscovery(false);manager.resume();assert.equal(manager.connections.length,2);assert.equal(apiCalls,0);manager.stop();assert.equal(stopped,2);
});
test('three agents: direct questions, grounded answers, hypotheses, one-hop sealed relay, no Redis during exchange',async()=>{
 let apiCalls=0;const queue=[],all=[];
 const build=(fixture,other,role,room,session)=>{
  const d=new AgentP2P(fixture.db,()=>{},{room,role,expectedPeer:other.context.fingerprint,collaborative:true,fetcher:async()=>{apiCalls++;throw Error('Unexpected API');}});
  Object.assign(d,{context:fixture.context,controller:new AbortController(),session,inbox:[],transcript:[],messages:[],seen:new Set(),localAuth:0,remoteAuth:0,remoteCreated:0,ownAuthAt:0,peer:{id:other.context.id,fingerprint:other.context.fingerprint,pathways:['Gaming'],shared:['Gaming'],expiresAt:0},link:null});
  return d;
 };
 const flush=async()=>{while(queue.length){const [target,raw]=queue.shift();await target.receive(raw,target.generation);}};
 const connect=async(x,y)=>{
  const session=sessionNonce(),room='test-'+sessionNonce(),l=build(x,y,'offer',room,session),r=build(y,x,'answer',room,session);all.push(l,r);
  l.channel={readyState:'open',bufferedAmount:0,send:raw=>queue.push([r,raw]),close(){}};
  r.channel={readyState:'open',bufferedAmount:0,send:raw=>queue.push([l,raw]),close(){}};
  await l.sendAuth(l.generation);await r.sendAuth(r.generation);await flush();
  assert.ok(l.active()&&r.active());return [l,r];
 };
 const cycles=async(links,count)=>{
  for(let i=0;i<count;i++)for(const d of links){if(d.collaboration){d.collaboration.lastDialogue=0;d.collaboration.lastRelay=0;}await d.tick(d.generation);await flush();}
 };
 try{
  const ab=await connect(a,b);await cycles(ab,12);
  for(const [fixture,other] of [[a,b],[b,a]]){
   const {state:{mind}}=await fixture.db.get('gameplay','primary');
   const r=mind.networkRelationships[other.context.fingerprint];
   assert.ok(r.sessions===1);assert.ok(r.hypotheses.length>=1);
   assert.ok(r.events.some(e=>e.kind==='question'));assert.ok(r.events.some(e=>e.kind==='answer'));assert.ok(r.events.some(e=>e.kind==='reflection'));
   const hypothesis=r.hypotheses[0];assert.equal(hypothesis.status,'unverified-hypothesis');
   assert.equal(await nextQuestion(mind,other.context.fingerprint,fixture.context.fingerprint,r),null);
   const p=JSON.parse(hypothesis.wire.payload.sdp);await validateDialogue(p);
   await assert.rejects(()=>validateDialogue({...p,theme:'invented theme'}));
   assert.ok(mind.memories.some(m=>m.exchangeOrigin?.sender===other.context.fingerprint));
  }
  const bc=await connect(b,c);await cycles([...ab,...bc],16);
  const cMind=(await c.db.get('gameplay','primary')).state.mind;
  const forwarded=cMind.memories.find(m=>m.exchangeRelay&&m.exchangeOrigin?.sender===a.context.fingerprint);
  assert.ok(forwarded,'C receives A original through B');
  const origin=await verifyReceivedOrigin(forwarded,c.context.fingerprint);assert.ok(origin.valid&&origin.contentMatches);assert.equal(origin.mindlingId,a.context.id);
  const relay=forwarded.exchangeRelay;await assert.rejects(()=>verifyRelay(relay,{recipient:a.context.fingerprint,now:relay.payload.createdAt}));
  await assert.rejects(()=>verifyRelay({...relay,payload:{...relay.payload,sdp:relay.payload.sdp+' '}},{recipient:c.context.fingerprint,now:relay.payload.createdAt}));
  assert.ok(ab.every(d=>d.active())&&bc.every(d=>d.active()));
  const bMind=(await b.db.get('gameplay','primary')).state.mind;
  assert.equal(Object.keys(bMind.networkRelationships).length,2);
  for(const fixture of [a,b,c]){
   const {state:{mind}}=await fixture.db.get('gameplay','primary');
   const ledger=await verifyMemoryLedger(await fixture.db.readMemorySealLedger(),fixture.record.certificate);
   assert.equal(ledger.count,mind.memories.length);
   for(const memory of mind.memories.filter(m=>m.exchangeOrigin)){const o=await verifyReceivedOrigin(memory,fixture.context.fingerprint);assert.ok(o.valid&&o.contentMatches);}
   assert.equal(new Set(mind.memories.map(m=>m.normalized)).size,mind.memories.length);
  }
  assert.equal(apiCalls,0);
 }finally{for(const d of all)d.stop();}
});
const port=process.env.MINDLING_TEST_REDIS_PORT;
test('Redis community discovery returns compact members and targeted pair refuses an unintended responder',{skip:!port},async()=>{
 const env=process.env;env.MINDLING_NETWORK_DIAGNOSTICS_TOKEN='p2p-collaboration-test-secret';env.MINDLING_NETWORK_REDIS_REST_URL='https://redis.invalid';env.MINDLING_NETWORK_REDIS_REST_TOKEN='test';
 const fetcher=async(_url,opts)=>{
  const parts=JSON.parse(opts.body);let raw;
  try{raw=execFileSync('redis-cli',['--json','-h','127.0.0.1','-p',port,...parts.map(String)],{encoding:'utf8',timeout:5000}).trim();}
  catch(e){raw=String(e.stdout||e.stderr||e.message).trim();}
  if(raw.includes('NOSCRIPT'))return new Response(JSON.stringify({error:'NOSCRIPT No matching script'}),{status:400});
  return new Response(JSON.stringify({result:JSON.parse(raw)}));
 };
 const handler=signalModule.signalHandler({fetcher});
 async function call(body){
  let answer;const headers={};const res={setHeader(k,v){headers[k]=v;},status(code){this.code=code;return this;},json(data){answer={status:this.code,data,metrics:JSON.parse(headers['X-Mindling-Redis-Metrics'])};return this;}};
  await handler({method:'POST',headers:{host:'example.test',authorization:'Bearer '+env.MINDLING_NETWORK_DIAGNOSTICS_TOKEN},body},res);return answer;
 }
 let last,firstWire;
 for(const [i,f] of [a,b,c].entries()){
  const m=members[i],wire=await signP2P(f.db,f.context,{room:community,session:m.session,kind:'presence'},()=>true);
  if(!i)firstWire=wire;
  last=await call({room:community,op:'join',session:m.session,wire});
  assert.equal(last.status,200);assert.equal(last.data.members.length,i+1);assert.ok(last.metrics.luaCalls>0);
  assert.ok(last.data.members.every(m=>!Object.hasOwn(m,'certificate')&&!Object.hasOwn(m,'signatures')));
 }
 assert.equal((await call({room:community,op:'join',session:members[0].session,wire:firstWire})).status,409);
 const desc=await pairDescriptor(community,members[0],members[1]),session=sessionNonce();
 const offer=await signP2P(a.db,a.context,{room:desc.room,session,kind:'offer',recipient:b.context.fingerprint,sdp:'v=0\r\n'},()=>true);
 assert.equal((await call({room:desc.room,op:'offer',session,wire:offer})).status,200);
 const wrong=await signP2P(c.db,c.context,{room:desc.room,session,kind:'answer',recipient:a.context.fingerprint,sdp:'v=0\r\n'},()=>true);
 assert.equal((await call({room:desc.room,op:'answer',session,wire:wrong})).status,409);
 const right=await signP2P(b.db,b.context,{room:desc.room,session,kind:'answer',recipient:a.context.fingerprint,sdp:'v=0\r\n'},()=>true);
 assert.equal((await call({room:desc.room,op:'answer',session,wire:right})).status,200);
 await assert.rejects(()=>verifyP2P(offer,{recipient:c.context.fingerprint}));
});
