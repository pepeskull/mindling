import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createSandboxAgent} from '../src/network/agent-sandbox-db.js';
import {AgentMultiPeer,pairDescriptor,readDirectory} from '../src/network/agent-multi-peer.js';
import {CollaborativeSession} from '../src/network/agent-collaborative-session.js';
import {signP2P,verifyP2P,sessionNonce} from '../src/network/agent-p2p-proof.js';
import {signExchange,verifyExchange} from '../src/network/agent-knowledge-exchange.js';
import {canonicalMemoryProof} from '../src/identity/qdna-portable-memory.js';
import {assessKnowledge} from '../src/network/agent-knowledge-policy.js';
import {retainReviewEvidence,verifiedReviewEvidence} from '../src/network/agent-review-evidence.js';
import {deepTurn,validateDeep,relationFor,nextDeepQuestion,verifyDiscussionEvidence} from '../src/network/agent-deep-reasoning.js';
import {contentId} from '../src/network/agent-knowledge-inventory.js';
import {ownsQuestion} from '../src/network/agent-collaborative-reasoning.js';
import {chooseAnchor,membership,expansionDecision,EXPANSION_GRACE} from '../src/network/agent-expansion-policy.js';
import server from '../src/server/agent-p2p-signal.cjs';
Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks:{request:async(_name,fn)=>fn()}}});
const A={concept:'Thermal telemetry',content:'Thermal telemetry measures processor temperature during sustained workloads.'};
const B={concept:'Processor cooling',content:'Processor cooling limits temperature during sustained workloads.'};
const C={concept:'Temperature response',content:'Processor temperature does not change during sustained workloads.'};
const row=e=>({...e,id:crypto.randomUUID(),networkShareable:true,createdAt:Date.now(),intelligence:{current:true}});
async function fixture(seed){
 const a=await createSandboxAgent(seed),context={id:a.identity.mindlingId,fingerprint:a.record.fingerprint};
 let state=a.state;
 const db={get:async()=>({state:structuredClone(state)}),readQdna:async()=>({identity:a.identity,record:a.record,marker:{fingerprint:a.record.fingerprint}}),assertAgentNetworkEligible:async(id,fp)=>{assert.equal(id,context.id);assert.equal(fp,context.fingerprint);},
 changeGameplay:async(reducer)=>{state=reducer(structuredClone(state));return structuredClone(state);}};
 return {a,db,context,state:()=>state};
}
test('content-derived relations work for unknown concept pairs and uncertainty is explicit',async()=>{
 assert.equal(relationFor(A,B).type,'shared-terms');
 assert.equal(relationFor(A,C).type,'possible-conflict');
 assert.equal(relationFor(A,{concept:'Music theory',content:'A chord combines notes.'}),null);
 const q=await deepTurn([A,B]);assert.deepEqual(await validateDeep(q),q);
 await assert.rejects(()=>validateDeep({...q,relation:{...q.relation,type:'possible-conflict'}}));
 await assert.rejects(()=>validateDeep({...q,evidence:[A,B,C,A]}));
 const review=await deepTurn([A,B],null,4);assert.equal(review.kind,'review');assert.equal(review.key,q.key);
});
test('six hybrid-signed investigation turns, lost answer retry, durable completion and fresh-evidence follow-up',async()=>{
 const fs=await Promise.all([fixture(1),fixture(2)]);
 for(const f of fs)f.state().mind.memories=[row(A),row(B)];
 const room='deep-'+sessionNonce(),session=sessionNonce(),queue=[],links=[],sessions=[];
 for(let i=0;i<2;i++){
  const f=fs[i],other=fs[1-i],link={smart:true,room,session,db:f.db,context:f.context,peer:{...other.context,fingerprint:other.context.fingerprint},link:{expiresAt:Date.now()+150000},generation:0,current:()=>true,active:()=>true,inventory:{remote:new Set(await Promise.all([A,B].map(e=>contentId(e.content))))},stats:{dialogue:0,deepTurns:0,deepReviews:0,deepConflicts:0,deepFollowups:0,verified:0,reflections:0},onChange(){},pulse(){},send(type,wire){assert.equal(type,'collaborative');queue.push({to:1-i,wire});},proof:(kind,recipient,sdp)=>signP2P(f.db,f.context,{room,session,kind,recipient,sdp},()=>true)};
  links.push(link);sessions.push(new CollaborativeSession(link));
 }
 const deliver=async packet=>sessions[packet.to].receive(packet.wire,0);
 const flush=async()=>{let n=0;while(queue.length){assert.ok(++n<30);await deliver(queue.shift());}};
 await Promise.all(sessions.map(s=>s.ensure()));
 const q=await deepTurn([A,B]),initiator=ownsQuestion(q.key,fs[0].context.fingerprint,fs[1].context.fingerprint)?0:1;
 await sessions[initiator].deep.tick();
 assert.equal(queue.length,1);const original=queue.shift();await deliver(original);
 // Simulate a lost response after it was durably persisted.
 assert.equal(queue.length,1);queue.shift();
 sessions[1-initiator].deep.lastSend.clear();
 sessions[initiator].deep.lastSend.clear();
 await sessions[initiator].deep.tick();await flush();
 for(let i=0;i<2;i++){
  const r=fs[i].state().mind.networkRelationships[fs[1-i].context.fingerprint],t=r.deepThreads[q.key];
  assert.ok(t.complete);assert.equal(t.last.kind,'acknowledge');
  assert.equal(r.hypotheses.length,1);assert.equal(r.hypotheses[0].status,'unverified-hypothesis');
  assert.deepEqual(r.events.map(e=>e.kind).reverse(),['question','analysis','hypothesis','challenge','review']);
  assert.equal(fs[i].state().mind.memories.length,2);
  assert.equal(await nextDeepQuestion(fs[i].state().mind,fs[1-i].context.fingerprint,fs[i].context.fingerprint,r,links[i].inventory.remote),null);
 }
 await deliver(original);assert.equal(queue.length,0);
 // A genuinely new shared item (not in the completion snapshot) reopens the pair.
 for(let i=0;i<2;i++){fs[i].state().mind.memories.push(row(C));links[i].inventory.remote.add(await contentId(C.content));}
 const follow=await deepTurn([A,B,C],q.key),owner=ownsQuestion(follow.key,fs[0].context.fingerprint,fs[1].context.fingerprint)?0:1;
 const r=fs[owner].state().mind.networkRelationships[fs[1-owner].context.fingerprint];
 const next=await nextDeepQuestion(fs[owner].state().mind,fs[1-owner].context.fingerprint,fs[owner].context.fingerprint,r,links[owner].inventory.remote);
 assert.equal(next.key,follow.key);assert.equal(next.parent,q.key);
 await sessions[owner].deep.send(next);await flush();
 for(let i=0;i<2;i++){
  const r2=fs[i].state().mind.networkRelationships[fs[1-i].context.fingerprint];assert.ok(r2.deepThreads[follow.key].complete);assert.equal(r2.hypotheses.length,2);assert.equal(r2.hypotheses[1].assessment,'possible-conflict');assert.equal(fs[i].state().mind.memories.length,3);
 }
});
test('deferred signed claim stays review-only, historical verification rejects tampering',async()=>{
 const source=await fixture(1),target=await fixture(2),m=source.a.state.mind.memories[0],seal=source.a.seals[0];
 const opposite={...m,content:'It is not the case that '+m.content,networkShareable:true};
 target.state().mind.memories=[opposite];
 const proof=canonicalMemoryProof(seal,{fingerprint:source.context.fingerprint,mindlingId:source.context.id,issuedAt:Date.now()});
 const wire=await signExchange({identity:source.a.identity,record:source.a.record,recipient:target.context.fingerprint,kind:'memory-offer',profile:{scope:'sandbox',topic:'Gaming',proof},guard:async()=>{}});
 const p=await verifyExchange(wire,{scope:'sandbox',recipient:target.context.fingerprint});
 assert.equal(assessKnowledge(target.state().mind,p),'deferred');
 assert.ok(retainReviewEvidence(target.state().mind,p,wire));assert.equal(retainReviewEvidence(target.state().mind,p,wire),false);
 assert.equal(target.state().mind.memories.length,1);
 const review=await verifiedReviewEvidence(target.state().mind,source.context.fingerprint,target.context.fingerprint);
 assert.equal(review.length,1);assert.equal(review[0].content,m.content);
 const q=await deepTurn([{concept:m.concept,content:m.content},{concept:opposite.concept,content:opposite.content}]);
 assert.ok(await verifyDiscussionEvidence(target.state().mind,q,source.context.fingerprint,target.context.fingerprint));
 target.state().mind.networkReviewEvidence[0].content+=' tampered';
 assert.equal((await verifiedReviewEvidence(target.state().mind,source.context.fingerprint,target.context.fingerprint)).length,0);
});
test('anchor policy is deterministic, bounded, and favors usable P2P routes',()=>{
 const descriptor=(n,degree,slots,anchor=null)=>({fingerprint:String(n).padStart(96,'0'),session:String(n).padStart(32,'0'),expansion:{degree,slots,anchor}});
 const a=descriptor(1,3,6),b=descriptor(2,3,6),c=descriptor(3,4,0),n=descriptor(4,0,9),now=100000;
 assert.equal(chooseAnchor([c,b,a,n],n.fingerprint),a);
 n.expansion.anchor=membership(a);
 assert.equal(expansionDecision({own:b,connected:3,member:n,seenAt:now,now}),'defer');
 assert.equal(expansionDecision({own:a,connected:3,member:n,seenAt:now,now}),'mail');
 assert.equal(expansionDecision({own:n,connected:1,anchor:membership(a),anchorAt:now,member:b,seenAt:now,now,route:true}),'mesh');
 assert.equal(expansionDecision({own:n,connected:1,anchor:membership(a),anchorAt:now,member:b,seenAt:now,now:now+EXPANSION_GRACE+1}),'mail');
});
test('directory isolates expired rows and malformed optional hints without weakening member identity',()=>{
 const now=Date.now(),member=(n,expansion)=>({fingerprint:String(n).padStart(96,'0'),id:'ML-0000-0000-'+String(n).padStart(4,'0'),session:String(n).padStart(32,'0'),createdAt:now,expiresAt:now+300000,expansion});
 const own=member(1,{degree:0,slots:9,anchor:{}}),peer=member(2,{degree:3,slots:6,anchor:null}),bad=member(3,{degree:99,slots:0,anchor:null});
 const stale={...member(4),createdAt:now-300001,expiresAt:now-1};
 const invalid={...member(5),session:'invalid'};
 const d=readDirectory({members:[own,peer,bad,stale,invalid,null]},own,now);
 assert.equal(d.self.fingerprint,own.fingerprint);assert.equal(d.self.expansion,undefined);
 assert.equal(d.members.size,2);assert.equal(d.members.get(peer.fingerprint).expansion.anchor,null);
 assert.equal(d.members.get(bad.fingerprint).expansion,undefined);
 assert.equal(d.rejected,3);assert.equal(d.ignoredHints,2);
 assert.throws(()=>readDirectory({members:[{...own,session:'f'.repeat(32)},peer]},own,now),/membership missing/);
 assert.throws(()=>readDirectory({members:{}},own,now),/directory shape/);
});
const port=process.env.MINDLING_TEST_REDIS_PORT;
test('real Redis directory and five signed agents: one newcomer mailbox bridge, three P2P introductions', {skip:!port},async()=>{
 const env=process.env;env.MINDLING_NETWORK_DIAGNOSTICS_TOKEN='deep-v448-expansion-test-token';env.MINDLING_NETWORK_REDIS_REST_URL='https://redis.invalid';env.MINDLING_NETWORK_REDIS_REST_TOKEN='test';
 const redis=async(_url,opts)=>{
  const parts=JSON.parse(opts.body);let raw;
  try{raw=execFileSync('redis-cli',['--json','-h','127.0.0.1','-p',port,...parts.map(String)],{encoding:'utf8',timeout:5000,maxBuffer:4*1024*1024}).trim();}
  catch(e){raw=String(e.stdout||e.stderr||e.message).trim();}
  if(raw.includes('NOSCRIPT'))return new Response(JSON.stringify({error:'NOSCRIPT No matching script'}),{status:400});
  return new Response(JSON.stringify({result:JSON.parse(raw)}));
 };
 const handler=server.signalHandler({fetcher:redis}),counts={join:0,'mail-send':0},room='expansion-'+sessionNonce(),queue=[];
 async function call(body){
  counts[body.op]=(counts[body.op]||0)+1;let answer;const headers={};
  const res={setHeader(k,v){headers[k]=v;},status(code){this.code=code;return this;},json(data){answer={status:this.code,data};return this;}};
  await handler({method:'POST',headers:{host:'example.test',authorization:'Bearer '+env.MINDLING_NETWORK_DIAGNOSTICS_TOKEN},body},res);
  assert.ok(answer);return answer;
 }
 const fs=await Promise.all([1,2,3,4,5].map(fixture)),managers=[];
 function fake(i,opts,change){
  return {opts,role:opts.role,room:opts.room,mode:'signaling',stats:{introductions:0,meshSignals:0,verified:0},peers:[],connections:[],conversations:new Map(),traffic:[],candidateType:'host',establishedAt:0,session:null,generation:0,
   active(){return this.mode==='p2p';},current(){return true;},sync(){change();},stop(){this.mode='disconnected';},resume(){},resetCounters(){},async inspectPath(){},
   proof(kind,recipient,sdp){return signP2P(fs[i].db,fs[i].context,{room:this.room,session:this.session,kind,recipient,sdp},()=>true);},
   ready(peer,session){this.mode='p2p';this.session=session;this.peer={fingerprint:peer.fingerprint,id:peer.id};this.peers=[this.peer];this.connections=[{fingerprint:peer.fingerprint}];this.establishedAt=Date.now();change();}};
 }
 for(let i=0;i<5;i++){
  const f=fs[i],m=new AgentMultiPeer(f.db,()=>{},{room,capacity:16,fetcher:async(_url,opts)=>{const a=await call(JSON.parse(opts.body));return new Response(JSON.stringify(a.data),{status:a.status});},peerFactory:(_db,change,opts)=>fake(i,opts,change)});
  Object.assign(m,{context:f.context,controller:new AbortController(),nonce:sessionNonce(),startedAt:Date.now()-60000,discoveryMode:'bootstrap'});
  // Explicit virtual scan/mesh cycles; no real timer racing test events.
  const schedule=m.schedule.bind(m),wake=m.wakeRecovery.bind(m);m.schedule=(...a)=>{schedule(...a);clearTimeout(m.timer);};m.wakeRecovery=()=>{wake();clearTimeout(m.timer);};
  managers.push(m);
 }
 const member=i=>({...managers[i].own,createdAt:Date.now(),expiresAt:Date.now()+300000});
 const idx=fp=>fs.findIndex(f=>f.context.fingerprint===fp);
 const signal=new AbortController().signal;
 const wireUp=(i,j,session)=>{
  const a=managers[i].children.get(fs[j].context.fingerprint).agent,b=managers[j].children.get(fs[i].context.fingerprint).agent;
  a.send=(type,wire)=>queue.push({m:managers[j],type,wire,link:b});
  b.send=(type,wire)=>queue.push({m:managers[i],type,wire,link:a});
  a.ready(managers[j].own,session);b.ready(managers[i].own,session);
 };
 const flush=async()=>{let n=0;while(queue.length){assert.ok(++n<100);const x=queue.shift();await x.m.receiveMesh(x.type,x.wire,x.link,0);}};
 const sign=(i,child,kind,session)=>signP2P(fs[i].db,fs[i].context,{room:child.agent.opts.room,session,kind,recipient:child.member.fingerprint,sdp:'v=0\r\n'},()=>true);
 const scan=async i=>{await managers[i].scan();assert.equal(managers[i].error,'');};
 try{
  for(let i=0;i<4;i++)for(let j=i+1;j<4;j++){
   const x=await pairDescriptor(room,managers[i].own,managers[j].own),y=await pairDescriptor(room,managers[j].own,managers[i].own);
   managers[i].createChild(member(j),x);managers[j].createChild(member(i),y);wireUp(i,j,sessionNonce());
  }
  for(let k=0;k<4;k++)for(let i=0;i<4;i++)await scan(i);
  assert.ok(managers.slice(0,4).every(m=>m.discoveryMode==='auto-paused'));
  await scan(4);assert.ok(managers[4].anchor);
  const anchor=idx(managers[4].anchor.fingerprint);assert.ok(anchor>=0&&anchor<4);
  await scan(4);
  for(let i=0;i<4;i++)await scan(i);
  const attempts=managers.flatMap((m,i)=>[...m.children.values()].filter(c=>!c.agent.active()&&c.role==='offer').map(c=>({i,c})));
  assert.equal(attempts.length,1);
  const {i,c}=attempts[0],j=idx(c.member.fingerprint);assert.deepEqual([i,j].sort(),[anchor,4].sort());
  const s=sessionNonce();c.agent.session=s;
  await c.agent.opts.signaler('offer',s,await sign(i,c,'offer',s),signal);
  await scan(j);const answer=managers[j].children.get(fs[i].context.fingerprint);assert.ok(answer&&!answer.via);
  const offer=await answer.agent.opts.signaler('read-offer',null,null,signal);assert.ok(offer);
  await verifyP2P(offer,{room:answer.agent.room,kind:'offer',sender:fs[i].context.fingerprint,recipient:fs[j].context.fingerprint});
  answer.agent.session=s;await answer.agent.opts.signaler('answer',s,await sign(j,answer,'answer',s),signal);
  await scan(i);assert.ok(await c.agent.opts.signaler('read-answer',s,null,signal));wireUp(i,j,s);
  const before={...counts};
  await managers[anchor].meshCycle(managers[anchor].generation);await flush();
  const meshAttempts=managers.flatMap((m,k)=>[...m.children.values()].filter(child=>!child.agent.active()&&child.via&&child.role==='offer').map(child=>({k,child})));
  assert.equal(meshAttempts.length,3);
  for(const {k,child} of meshAttempts){
   const dest=idx(child.member.fingerprint),s2=sessionNonce();child.agent.session=s2;
   await child.agent.opts.signaler('offer',s2,await sign(k,child,'offer',s2),signal);await flush();
   const other=managers[dest].children.get(fs[k].context.fingerprint);assert.ok(other?.via);
   const ow=await other.agent.opts.signaler('read-offer',null,null,signal);assert.ok(ow);other.agent.session=s2;
   await other.agent.opts.signaler('answer',s2,await sign(dest,other,'answer',s2),signal);await flush();
   const aw=await child.agent.opts.signaler('read-answer',s2,null,signal);assert.ok(aw);await verifyP2P(aw,{room:child.agent.room,session:s2,kind:'answer',sender:fs[dest].context.fingerprint,recipient:fs[k].context.fingerprint});
   wireUp(k,dest,s2);
  }
  assert.deepEqual(counts,before);
  assert.equal(counts['mail-send'],2);assert.equal(managers[4].mailboxLinks,1);assert.equal(managers[4].meshLinks,3);
  assert.ok(managers.every(m=>m.connections.length===4&&m.pending===0));
 }finally{for(const m of managers)m.stop();}
});
