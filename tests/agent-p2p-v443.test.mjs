import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createSandboxAgent} from '../src/network/agent-sandbox-db.js';
import {createMemorySeal,verifyMemoryLedger,memoryHeadId} from '../src/identity/qdna-memory-seal.js';
import {verifyReceivedOrigin} from '../src/network/agent-knowledge-policy.js';
import {signP2P,verifyP2P,sessionNonce} from '../src/network/agent-p2p-proof.js';
import {AgentP2P} from '../src/network/agent-p2p.js';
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
const [a,b]=await Promise.all([createSandboxAgent(1).then(fixtureDb),createSandboxAgent(2).then(fixtureDb)]);
const room='test-'+sessionNonce(),session=sessionNonce();
const guard=()=>true;
test('hybrid proof binds exact SDP, scope, room, nonce, recipient and expiration',async()=>{
 const offer=await signP2P(a.db,a.context,{room,session,kind:'offer',sdp:'v=0\r\n'},guard);
 assert.equal((await verifyP2P(offer,{room,session,kind:'offer'})).sender,a.context.fingerprint);
 await assert.rejects(()=>verifyP2P(offer,{room:'wrong'}));
 await assert.rejects(()=>verifyP2P(offer,{session:sessionNonce()}));
 await assert.rejects(()=>verifyP2P({...offer,payload:{...offer.payload,sdp:'v=0\r\na=modified'}},{room}));
 await assert.rejects(()=>verifyP2P(offer,{now:offer.payload.expiresAt}));
 await assert.rejects(()=>verifyP2P({...offer,signatures:{...offer.signatures,postQuantum:'x'.repeat(4412)}}));
 const answer=await signP2P(b.db,b.context,{room,session,kind:'answer',recipient:a.context.fingerprint,sdp:'v=0\r\n'},guard);
 assert.equal((await verifyP2P(answer,{recipient:a.context.fingerprint})).sender,b.context.fingerprint);
 await assert.rejects(()=>verifyP2P(answer,{recipient:b.context.fingerprint}));
 const prod=fixtureDb(await createSandboxAgent(1,{activation:'genesis'}));
 await assert.rejects(()=>signP2P(prod.db,prod.context,{room,session,kind:'offer',sdp:'v=0\r\n'},guard));
});
test('direct controllers exchange real signed conversations and sealed memories without signaling calls',async()=>{
 const queue=[];let apiCalls=0;
 const build=(fixture,other,role)=>{
  const d=new AgentP2P(fixture.db,()=>{},{room,role,fetcher:async()=>{apiCalls++;throw Error('Unexpected API');}});
  Object.assign(d,{context:fixture.context,controller:new AbortController(),session,inbox:[],transcript:[],messages:[],seen:new Set(),localAuth:0,remoteAuth:0,remoteCreated:0,ownAuthAt:0,peer:{id:other.context.id,fingerprint:other.context.fingerprint,pathways:['Gaming'],shared:['Gaming'],expiresAt:0},link:null});
  return d;
 };
 const da=build(a,b,'offer'),db=build(b,a,'answer');
 da.channel={readyState:'open',bufferedAmount:0,send:raw=>queue.push([db,raw]),close(){}};
 db.channel={readyState:'open',bufferedAmount:0,send:raw=>queue.push([da,raw]),close(){}};
 const flush=async()=>{while(queue.length){const [target,raw]=queue.shift();await target.receive(raw,target.generation);}};
 try{
  await da.sendAuth(da.generation);await db.sendAuth(db.generation);await flush();
  assert.ok(da.active()&&db.active());assert.equal(da.mode,'p2p');
  for(let i=0;i<16;i++){await da.tick(da.generation);await flush();await db.tick(db.generation);await flush();}
  assert.equal(da.transcript.length,3);assert.equal(db.transcript.length,3);
  assert.equal(apiCalls,0);assert.ok(da.stats.sentBytes>0&&db.stats.receivedBytes>0);
  for(const fixture of [a,b]){
   const {state:{mind}}=await fixture.db.get('gameplay','primary');
   const received=mind.memories.filter(m=>m.exchangeOrigin);
   assert.ok(received.length>0,'Both agents must learn new knowledge');
   assert.equal(new Set(mind.memories.map(m=>m.normalized)).size,mind.memories.length);
   for(const memory of received){const origin=await verifyReceivedOrigin(memory,fixture.context.fingerprint);assert.ok(origin.valid&&origin.contentMatches);}
   const ledger=await verifyMemoryLedger(await fixture.db.readMemorySealLedger(),fixture.record.certificate);
   assert.equal(ledger.count,mind.memories.length);
  }
  da.ownAuthAt=0;db.ownAuthAt=0;
  await new Promise(r=>setTimeout(r,5));
  await da.tick(da.generation);await flush();await db.tick(db.generation);await flush();
  assert.ok(da.stats.auth>=2&&db.stats.auth>=2);assert.equal(apiCalls,0);
  // A backgrounded dashboard must not disable transport eligibility.
  const original=Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'document',{configurable:true,value:{hidden:true}});
  try{
   assert.ok(da.current()&&da.active()&&db.current()&&db.active());
   da.ownAuthAt=0;await new Promise(r=>setTimeout(r,5));
   await da.tick(da.generation);await flush();assert.ok(db.stats.auth>=3);
   globalThis.document.hidden=false;
   await da.resume();await flush();assert.ok(da.active()&&db.active());assert.equal(apiCalls,0);
   da.link.expiresAt=Date.now()-1;await da.resume();assert.equal(da.mode,'failed');assert.match(da.error,/lease expired/);assert.equal(apiCalls,0);
  }finally{if(original)Object.defineProperty(globalThis,'document',original);else delete globalThis.document;}
 }finally{da.stop();db.stop();}
});
const port=process.env.MINDLING_TEST_REDIS_PORT;
test('actual Redis only carries signed signaling, rejects reuse, wrong room and invalid token',{skip:!port},async()=>{
 const env=process.env;env.MINDLING_NETWORK_DIAGNOSTICS_TOKEN='p2p-local-test-secret';env.MINDLING_NETWORK_REDIS_REST_URL='https://redis.invalid';env.MINDLING_NETWORK_REDIS_REST_TOKEN='test';
 const fetcher=async(_url,opts)=>{
  const parts=JSON.parse(opts.body);
  let raw;
  try{raw=execFileSync('redis-cli',['--json','-h','127.0.0.1','-p',port,...parts.map(String)],{encoding:'utf8',timeout:5000}).trim();}
  catch(e){raw=String(e.stdout||e.stderr||e.message).trim();}
  if(raw.includes('NOSCRIPT'))return new Response(JSON.stringify({error:'NOSCRIPT No matching script'}),{status:400});
  return new Response(JSON.stringify({result:JSON.parse(raw)}));
 };
 const handler=signalModule.signalHandler({fetcher});
 async function call(body,token=env.MINDLING_NETWORK_DIAGNOSTICS_TOKEN){
  let answer;const headers={};const res={setHeader(k,v){headers[k]=v;},status(code){this.code=code;return this;},json(data){answer={status:this.code,data,metrics:JSON.parse(headers['X-Mindling-Redis-Metrics'])};return this;}};
  await handler({method:'POST',headers:{host:'example.test',authorization:'Bearer '+token},body},res);return answer;
 }
 const wire=await signP2P(a.db,a.context,{room,session,kind:'offer',sdp:'v=0\r\n'},guard);
 assert.equal((await call({room,session,op:'offer',wire},'wrong')).metrics.requests,0);
 const sent=await call({room,session,op:'offer',wire});assert.equal(sent.status,200);assert.ok(sent.metrics.luaCalls>0);
 assert.equal((await call({room,session,op:'offer',wire})).status,409);
 assert.equal((await call({room,op:'read-offer'})).data.wire.payload.session,session);
 assert.equal((await call({room:'another-room',op:'read-offer'})).data.wire,null);
 const answer=await signP2P(b.db,b.context,{room,session,kind:'answer',recipient:a.context.fingerprint,sdp:'v=0\r\n'},guard);
 assert.equal((await call({room,session,op:'answer',wire:answer})).status,200);
 assert.equal((await call({room,session,op:'read-answer'})).data.wire.payload.sender,b.context.fingerprint);
 assert.equal((await call({room,session:sessionNonce(),op:'read-answer'})).data.wire,null);
});
