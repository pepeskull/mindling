import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createSandboxAgent} from '../src/network/agent-sandbox-db.js';
import {AgentMultiPeer,pairDescriptor,discoveryPlan,retryDelay} from '../src/network/agent-multi-peer.js';
import {signP2P,verifyP2P,sessionNonce} from '../src/network/agent-p2p-proof.js';
import {lifecycleLock,networkLifecycleLock} from '../src/identity/qdna-lifecycle.js';
import server from '../src/server/agent-p2p-signal.cjs';

const lockCalls=[];
Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks:{request:async(name,fn)=>{lockCalls.push(name);return fn();}}}});
test('isolated sandbox locks preserve production default and same-instance exclusion namespace',async()=>{
 const names=['mindling-qdna-sandbox:instance-a','mindling-qdna-sandbox:instance-b'];
 const db=names.map(name=>({networkLock:fn=>lifecycleLock(fn,true,name)}));
 lockCalls.length=0;
 await Promise.all([networkLifecycleLock(db[0],()=>1),networkLifecycleLock(db[1],()=>2),networkLifecycleLock(db[0],()=>3),networkLifecycleLock({},()=>4)]);
 assert.deepEqual(lockCalls,[names[0],names[1],names[0],'mindling-qdna-lifecycle']);
});
test('discovery cannot auto-pause with an available missing peer, even after 90 seconds',()=>{
 assert.equal(discoveryPlan({connected:1,expected:3,elapsed:400000,scans:25,quiet:10}).mode,'recovering');
 assert.equal(discoveryPlan({connected:0,expected:3,pending:1,failed:10}).delay,10000);
 assert.equal(discoveryPlan({connected:3,expected:3,pending:0,elapsed:20000,scans:5,quiet:3}).mode,'bootstrap');
 assert.equal(discoveryPlan({connected:3,expected:3,pending:0,elapsed:60000,scans:5,quiet:3}).mode,'auto-paused');
 assert.equal(discoveryPlan({connected:2,expected:3,retryIn:60000}).delay,30000);
 assert.deepEqual([1,2,3,4,5,9].map(retryDelay),[30000,60000,120000,240000,300000,300000]);
});
const port=process.env.MINDLING_TEST_REDIS_PORT;
test('real Redis mailbox, four independently signed agents, all six simulated links, bounded discovery and no individual polling',{skip:!port},async()=>{
 const env=process.env;env.MINDLING_NETWORK_DIAGNOSTICS_TOKEN='mailbox-v4471-test-token';env.MINDLING_NETWORK_REDIS_REST_URL='https://redis.invalid';env.MINDLING_NETWORK_REDIS_REST_TOKEN='test';
 const redis=async(_url,opts)=>{
  const parts=JSON.parse(opts.body);let raw;
  try{raw=execFileSync('redis-cli',['--json','-h','127.0.0.1','-p',port,...parts.map(String)],{encoding:'utf8',timeout:5000,maxBuffer:4*1024*1024}).trim();}
  catch(e){raw=String(e.stdout||e.stderr||e.message).trim();}
  if(raw.includes('NOSCRIPT'))return new Response(JSON.stringify({error:'NOSCRIPT No matching script'}),{status:400});
  return new Response(JSON.stringify({result:JSON.parse(raw)}));
 };
 const handler=server.signalHandler({fetcher:redis}),counts={join:0,'mail-send':0},room='mail-test-'+sessionNonce();
 async function call(body){
  counts[body.op]=(counts[body.op]||0)+1;
  let answer;const headers={};const res={setHeader(k,v){headers[k]=v;},status(code){this.code=code;return this;},json(data){answer={status:this.code,data,metrics:JSON.parse(headers['X-Mindling-Redis-Metrics'])};return this;}};
  await handler({method:'POST',headers:{host:'example.test',authorization:'Bearer '+env.MINDLING_NETWORK_DIAGNOSTICS_TOKEN},body},res);
  assert.ok(answer);return answer;
 }
 const fixtures=await Promise.all([1,2,3,4].map(async seed=>{
  const a=await createSandboxAgent(seed),context={id:a.identity.mindlingId,fingerprint:a.record.fingerprint};
  const db={get:async()=>({state:a.state}),readQdna:async()=>({identity:a.identity,record:a.record,marker:{fingerprint:a.record.fingerprint}}),assertAgentNetworkEligible:async(id,fp)=>{assert.equal(id,context.id);assert.equal(fp,context.fingerprint);}};
  return {db,context};
 }));
 const managers=fixtures.map((f,i)=>{
  const m=new AgentMultiPeer(f.db,()=>{},{room,capacity:9,expansion:false,fetcher:async(_url,opts)=>{const a=await call(JSON.parse(opts.body));return new Response(JSON.stringify(a.data),{status:a.status});},peerFactory:(_db,change,opts)=>{
   const l={opts,role:opts.role,mode:'signaling',stats:{},peers:[],connections:[],conversations:new Map(),traffic:[],candidateType:'Unknown',establishedAt:0,session:null,active(){return this.mode==='p2p';},sync(){change();},stop(){this.mode='disconnected';},resume(){},resetCounters(){},async inspectPath(){},ready(){this.mode='p2p';this.establishedAt=Date.now();this.connections=[{fingerprint:opts.expectedPeer}];change();}};
   return l;
  }});
  Object.assign(m,{context:f.context,controller:new AbortController(),nonce:sessionNonce(),startedAt:Date.now()-60000,discoveryMode:'bootstrap'});
  return m;
 });
 const signal=new AbortController().signal;
 const index=fp=>fixtures.findIndex(f=>f.context.fingerprint===fp);
 const make=(i,child,kind,session)=>signP2P(fixtures[i].db,fixtures[i].context,{room:child.agent.opts.room,session,kind,recipient:child.member.fingerprint,sdp:'v=0\r\n'},()=>true);
 try{
  // Staggered directory arrivals: the offerer alone starts a negotiation.
  for(let i=0;i<4;i++){await managers[i].scan();assert.notEqual(managers[i].discoveryMode,'auto-paused');}
  const scanAll=async()=>{for(const m of managers)await m.scan();};
  await scanAll();
  const offerers=managers.flatMap((m,i)=>[...m.children.values()].map(child=>({m,i,child})));
  assert.equal(offerers.length,6);assert.ok(offerers.every(x=>x.child.role==='offer'));
  for(const {i,child} of offerers){
   const l=child.agent;l.session=sessionNonce();const proof=await make(i,child,'offer',l.session);
   await l.opts.signaler('offer',l.session,proof,signal);
  }
  assert.equal(counts['mail-send'],6);
  await scanAll();
  for(let i=0;i<4;i++)assert.equal(managers[i].children.size,3);
  const answerers=managers.flatMap((m,i)=>[...m.children.values()].filter(child=>child.role==='answer').map(child=>({i,child})));
  assert.equal(answerers.length,6);
  for(const {i,child} of answerers){
   const l=child.agent,offer=await l.opts.signaler('read-offer',null,null,signal);
   assert.ok(offer);const verified=await verifyP2P(offer,{room:l.opts.room,kind:'offer',sender:child.member.fingerprint,recipient:fixtures[i].context.fingerprint});
   l.session=verified.session;const proof=await make(i,child,'answer',l.session);
   await l.opts.signaler('answer',l.session,proof,signal);
  }
  assert.equal(counts['mail-send'],12);
  await scanAll();
  for(const {i,child} of offerers){
   const l=child.agent,answer=await l.opts.signaler('read-answer',l.session,null,signal);
   assert.ok(answer);await verifyP2P(answer,{room:l.opts.room,session:l.session,kind:'answer',sender:child.member.fingerprint,recipient:fixtures[i].context.fingerprint});
   l.ready();managers[index(child.member.fingerprint)].children.get(fixtures[i].context.fingerprint).agent.ready();
  }
  await scanAll();
  assert.ok(managers.every(m=>m.connections.length===3&&m.expected===3&&m.pending===0&&m.discoveryMode==='auto-paused'));
  assert.ok(managers.every(m=>m.nextWake-Date.now()>=298000));
  assert.equal(counts.join,20);assert.equal(counts['mail-send'],12);
  assert.equal(counts['read-offer']||0,0);assert.equal(counts['read-answer']||0,0);
  // Drain returns no previous packets on the next authenticated read.
  const f=fixtures[0],m=managers[0],presence=await signP2P(f.db,f.context,{room,session:m.nonce,kind:'presence'},()=>true);
  const drained=await call({room,op:'join',session:m.nonce,wire:presence,mailbox:true});assert.equal(drained.status,200);assert.deepEqual(drained.data.packets,[]);
  // Wrong intended recipient and unrelated nonce must fail before Redis.
  const {i,child}=offerers[0],origin=managers[i],target=managers[index(child.member.fingerprint)];
  const desc=await pairDescriptor(room,origin.own,target.own),proof=await make(i,child,'offer',sessionNonce());
  assert.equal(desc.role,'offer');
  const wrong=await call({room,op:'mail-send',session:origin.nonce,source:origin.own,target:{...target.own,session:sessionNonce()},wire:proof});
  assert.equal(wrong.status,400);assert.equal(wrong.metrics.requests,0);
  // Dropping one link while the directory still knows the peer wakes discovery
  // without interrupting the two healthy links.
  const broken=managers[0],lost=[...broken.children.values()][0];lost.agent.mode='failed';lost.agent.error='Test connection closed';broken.update();
  assert.equal(broken.connections.length,2);assert.equal(broken.discoveryMode,'recovering');assert.ok(broken.nextWake-Date.now()<=1000);
  assert.equal(broken.failures.get(lost.member.fingerprint).attempt,1);assert.ok(lost.retryAt>Date.now());
 }finally{for(const m of managers)m.stop();}
});
