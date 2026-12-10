import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createSandboxAgent} from '../src/network/agent-sandbox-db.js';
import {createMemorySeal,verifyMemoryLedger,memoryHeadId,memorySealRoot} from '../src/identity/qdna-memory-seal.js';
import {verifyReceivedOrigin} from '../src/network/agent-knowledge-policy.js';
import {signP2P,verifyP2P,sessionNonce} from '../src/network/agent-p2p-proof.js';
import {AgentP2P} from '../src/network/agent-p2p.js';
import {AgentMultiPeer,pairDescriptor,discoveryPlan,RESERVE_SCAN_MS} from '../src/network/agent-multi-peer.js';
import {contentId,validateInventory,KnowledgeInventory} from '../src/network/agent-knowledge-inventory.js';
import {verifyPropagation,appendPropagation,propagationRoot} from '../src/network/agent-knowledge-propagation.js';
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

test('automatic discovery quiet phase preserves direct sessions, and isolated agents resume bounded bootstrap',()=>{
 assert.equal(discoveryPlan({connected:0,failed:9}).delay,120000);
 assert.equal(discoveryPlan({connected:2,pending:1,scans:9,elapsed:100000}).mode,'bootstrap');
 assert.equal(discoveryPlan({connected:2,scans:1,quiet:2}).mode,'bootstrap');
 assert.deepEqual(discoveryPlan({connected:3,scans:4,quiet:2,elapsed:60000}),{mode:'auto-paused',delay:RESERVE_SCAN_MS});
 assert.equal(discoveryPlan({connected:3,scans:3,quiet:0,elapsed:100000}).mode,'auto-paused');
 assert.equal(discoveryPlan({connected:0,scans:4,quiet:2}).mode,'bootstrap');
 assert.equal(discoveryPlan({connected:3,manual:true}).delay,Infinity);
 assert.equal(discoveryPlan({automatic:false,connected:3,elapsed:100000}).delay,60000);
});
const raw=await Promise.all([1,2,3,4].map(i=>createSandboxAgent(i)));
const chosen=[];
for(const a of raw){
 const memory=a.state.mind.memories.find(m=>!chosen.some(n=>n.content===m.content&&n.concept===m.concept));
 assert.ok(memory);chosen.push(memory);
}
const fixtures=await Promise.all(raw.map((a,i)=>retain(a,chosen[i])));
const [a,b,c,d]=fixtures;
const community='mesh-'+sessionNonce();
const members=fixtures.map(f=>{const now=Date.now();return {fingerprint:f.context.fingerprint,id:f.context.id,session:sessionNonce(),createdAt:now,expiresAt:now+300000};});
const shape=m=>({fingerprint:m.fingerprint,id:m.id,session:m.session});
test('signed P2P introductions and routed offer/answer use no Redis, reject replay and preserve introducer links',async()=>{
 // B already knows A and C; A/C discover each other through B only.
 // Actual hybrid signatures are used; the child RTC layer is substituted.
 const queue=[];let apiCalls=0,created=0;
 const managers=[a,b,c].map((f,i)=>{
  const manager=new AgentMultiPeer(f.db,()=>{},{room:community,expansion:false,fetcher:async()=>{apiCalls++;throw Error('Unexpected API');},peerFactory:(_db,change,opts)=>{
   created++;return {opts,mode:'signaling',stats:{},peers:[],connections:[],conversations:new Map(),traffic:[],candidateType:'Unknown',establishedAt:0,session:null,
    active(){return false;},sync(){change();},stop(){this.mode='disconnected';},resume(){},resetCounters(){},async inspectPath(){}};
  }});
  Object.assign(manager,{context:f.context,controller:new AbortController(),nonce:members[i].session,startedAt:Date.now(),discoveryMode:'auto-paused'});
  return manager;
 });
 function connect(i,j){
  const room='link-'+sessionNonce(),session=sessionNonce();
  const build=(own,other)=>{
   const l={room,session,generation:0,mode:'p2p',stats:{introductions:0,meshSignals:0,verified:0},connections:[{fingerprint:members[other].fingerprint}],peers:[],conversations:new Map(),traffic:[],establishedAt:Date.now(),peer:{fingerprint:members[other].fingerprint},active:()=>true,current:()=>true,stop(){},resume(){},resetCounters(){},async inspectPath(){},
    proof:(kind,recipient,sdp)=>signP2P(fixtures[own].db,fixtures[own].context,{room,session,kind,recipient,sdp},()=>true)};
   managers[own].children.set(members[other].fingerprint,{member:members[other],agent:l,retryAt:0});return l;
  };
  const x=build(i,j),y=build(j,i);
  x.send=(type,wire)=>queue.push([managers[j],type,wire,y]);y.send=(type,wire)=>queue.push([managers[i],type,wire,x]);
 }
 const flush=async()=>{while(queue.length){const [m,type,wire,link]=queue.shift();await m.receiveMesh(type,wire,link,link.generation);}};
 try{
  connect(0,1);connect(1,2);
  await managers[1].meshCycle(managers[1].generation);await flush();
  const i=members[0].fingerprint<members[2].fingerprint?0:2,j=i===0?2:0;
  const source=managers[i],target=managers[j],child=source.children.get(members[j].fingerprint);
  assert.ok(child?.via===members[1].fingerprint);assert.equal(created,1);
  const desc=await pairDescriptor(community,members[i],members[j]),session=sessionNonce();child.agent.session=session;
  const offer=await signP2P(fixtures[i].db,fixtures[i].context,{room:desc.room,session,kind:'offer',recipient:members[j].fingerprint,sdp:'v=0\r\n'},()=>true);
  await child.agent.opts.signaler('offer',session,offer,new AbortController().signal);await flush();
  const answerChild=target.children.get(members[i].fingerprint);assert.ok(answerChild?.via===members[1].fingerprint);
  assert.deepEqual(await answerChild.agent.opts.signaler('read-offer',null,null,new AbortController().signal),offer);
  const answer=await signP2P(fixtures[j].db,fixtures[j].context,{room:desc.room,session,kind:'answer',recipient:members[i].fingerprint,sdp:'v=0\r\n'},()=>true);
  await answerChild.agent.opts.signaler('answer',session,answer,new AbortController().signal);await flush();
  assert.deepEqual(await child.agent.opts.signaler('read-answer',session,null,new AbortController().signal),answer);
  await child.agent.opts.signaler('offer',session,offer,new AbortController().signal);await flush();assert.equal(created,2);
  assert.equal(apiCalls,0);assert.equal(managers[1].connections.length,2);
  assert.ok(managers[0].connections.length>=1&&managers[2].connections.length>=1);
  const old=source.children.get(members[1].fingerprint).agent;
  source.scans=3;source.quiet=2;source.startedAt=Date.now()-60000;child.agent.mode='failed';source.schedule(source.generation);
  assert.equal(source.discoveryMode,'recovering');assert.equal(source.children.get(members[1].fingerprint).agent,old);
  assert.ok(source.nextWake-Date.now()<=30000);
 }finally{for(const m of managers)m.stop();}
});
test('inventory canonicalization and normalized content IDs avoid unnecessary proof transfers',async()=>{
 const hash=await contentId('A shared fact.');
 assert.equal(hash,await contentId('A shared fact.'));
 assert.deepEqual(validateInventory({ids:[hash]}),[hash]);
 assert.throws(()=>validateInventory({ids:[hash,hash]}));assert.throws(()=>validateInventory({ids:['bad']}));
 const link={generation:0,stats:{avoided:0},current:()=>true,active:()=>true};
 const inventory=new KnowledgeInventory(link);
 assert.equal(await inventory.canOffer({content:'A shared fact.'}),false);
 inventory.remote=new Set([hash]);assert.equal(await inventory.canOffer({content:'A shared fact.'}),false);
 assert.equal(await inventory.canOffer({content:'A shared fact.'}),false);assert.equal(link.stats.avoided,1);
 assert.equal(await inventory.canOffer({content:'A different fact.'}),true);
});
test('four signed agents propagate original knowledge across multiple hops, avoid duplicates and never call Redis',async()=>{
 const queue=[],links=[];let apiCalls=0;
 const build=(x,y,role,room,session)=>{
  const l=new AgentP2P(x.db,()=>{},{room,role,expectedPeer:y.context.fingerprint,collaborative:true,smart:true,fetcher:async()=>{apiCalls++;throw Error('Unexpected API');}});
  Object.assign(l,{context:x.context,controller:new AbortController(),session,inbox:[],transcript:[],messages:[],seen:new Set(),localAuth:0,remoteAuth:0,remoteCreated:0,ownAuthAt:0,peer:{id:y.context.id,fingerprint:y.context.fingerprint,pathways:['Gaming'],shared:['Gaming'],expiresAt:0},link:null});
  return l;
 };
 const flush=async()=>{while(queue.length){const [target,raw]=queue.shift();await target.receive(raw,target.generation);}};
 const connect=async(x,y)=>{
  const room='chain-'+sessionNonce(),session=sessionNonce(),l=build(x,y,'offer',room,session),r=build(y,x,'answer',room,session);links.push(l,r);
  l.channel={readyState:'open',bufferedAmount:0,send:raw=>queue.push([r,raw]),close(){}};
  r.channel={readyState:'open',bufferedAmount:0,send:raw=>queue.push([l,raw]),close(){}};
  await l.sendAuth(l.generation);await r.sendAuth(r.generation);await flush();assert.ok(l.active()&&r.active());return [l,r];
 };
 const cycles=async(group,count)=>{for(let i=0;i<count;i++)for(const l of group){
  l.inventory.lastCheck=0;l.collaboration.lastRelay=0;l.collaboration.lastDialogue=0;await l.tick(l.generation);await flush();
 }};
 try{
  const ab=await connect(a,b);await cycles(ab,12);
  const bMind=(await b.db.get('gameplay','primary')).state.mind;assert.ok(bMind.memories.some(m=>m.exchangeOrigin?.sender===a.context.fingerprint));
  const bc=await connect(b,c);await cycles([...ab,...bc],16);
  const cMind=(await c.db.get('gameplay','primary')).state.mind;const cm=cMind.memories.find(m=>m.exchangeOrigin?.sender===a.context.fingerprint&&m.exchangePropagation);
  assert.ok(cm,'C received A through B');assert.equal(cm.exchangePropagation.hops.length,1);
  const cd=await connect(c,d);await cycles([...ab,...bc,...cd],18);
  const dMind=(await d.db.get('gameplay','primary')).state.mind;
  const dm=dMind.memories.find(m=>m.exchangeOrigin?.sender===a.context.fingerprint&&m.exchangePropagation);
  assert.ok(dm,'D received A through B and C');assert.equal(dm.exchangePropagation.hops.length,2);
  const origin=await verifyReceivedOrigin(dm,d.context.fingerprint);assert.ok(origin.valid&&origin.contentMatches);assert.equal(origin.mindlingId,a.context.id);
  const bundle=dm.exchangePropagation,last=bundle.hops.at(-1),now=last.payload.createdAt;
  await assert.rejects(()=>verifyPropagation(bundle,{recipient:a.context.fingerprint,now}));
  await assert.rejects(()=>verifyPropagation({...bundle,hops:[...bundle.hops].reverse()},{recipient:d.context.fingerprint,now}));
  const tampered=structuredClone(bundle);tampered.hops[0].payload.sdp+=' ';
  await assert.rejects(()=>verifyPropagation(tampered,{recipient:d.context.fingerprint,now}));
  // A is already in the chain, so a return hop is never generated.
  assert.equal(await appendPropagation(propagationRoot(dm),{context:d.context,peer:{fingerprint:a.context.fingerprint},proof:()=>{throw Error('Cycle must not sign');}}),null);
  for(const f of fixtures){const {state:{mind}}=await f.db.get('gameplay','primary');
   const ledger=await verifyMemoryLedger(await f.db.readMemorySealLedger(),f.record.certificate);assert.equal(ledger.count,mind.memories.length);
   for(const memory of mind.memories.filter(m=>m.exchangeOrigin)){const o=await verifyReceivedOrigin(memory,f.context.fingerprint);assert.ok(o.valid&&o.contentMatches);}
   assert.equal(new Set(mind.memories.map(m=>m.normalized)).size,mind.memories.length);
  }
  assert.ok(links.some(l=>l.stats.avoided>0));assert.ok(links.some(l=>l.stats.relayAccepted>0));assert.equal(apiCalls,0);
 }finally{for(const l of links)l.stop();}
});
test('sandbox navigation and JS element IDs match, advanced regressions remain available',()=>{
 const html=readFileSync(new URL('../public-agent-sandbox/index.html',import.meta.url),'utf8'),js=readFileSync(new URL('../public-agent-sandbox/sandbox.js',import.meta.url),'utf8');
 const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length);
 for(const [,id] of js.matchAll(/\bel\('([^']+)'\)/g))assert.ok(ids.includes(id),'Missing DOM element: '+id);
 const expected=['dashboard','memories','network','collaboration','performance','settings'];
 assert.deepEqual([...html.matchAll(/data-page="([^"]+)"/g)].map(m=>m[1]),expected);
 assert.deepEqual([...html.matchAll(/data-page-panel="([^"]+)"/g)].map(m=>m[1]),expected);
 for(const value of ['multi','multi-legacy','p2p','legacy'])assert.ok(html.includes('value="'+value+'"'));
});
