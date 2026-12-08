import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {AgentDiscovery} from '../src/network/agent-discovery.js';
import {RequestBudget,selectNetworkSchedule,nextRendezvous,RENDEZVOUS_MS} from '../src/network/agent-network-schedule.js';
import {NetworkMeter} from '../src/network/agent-network-meter.js';
import storeModule from '../src/server/agent-discovery-store.cjs';
const {discoveryStore}=storeModule;
test('quiet cycles sleep until an aligned rendezvous without extending leases',()=>{
 const now=RENDEZVOUS_MS+180000;
 assert.deepEqual(selectNetworkSchedule({now,quiet:3,cycles:7,connected:true,work:false,activeUntil:now-1}),{mode:'idle',at:2*RENDEZVOUS_MS});
 assert.equal(selectNetworkSchedule({now,quiet:3,cycles:7,connected:true,work:true}).mode,'active');
 assert.equal(selectNetworkSchedule({now,quiet:3,cycles:7,connected:false,work:false,activeUntil:now+1}).mode,'active');
 assert.equal(selectNetworkSchedule({now,quiet:0,cycles:24,connected:true,work:true}).mode,'dormant');
 assert.equal(selectNetworkSchedule({now,quiet:0,cycles:1,connected:true,work:true,failed:true}).at,now+60000);
 assert.equal(nextRendezvous(2*RENDEZVOUS_MS),3*RENDEZVOUS_MS);
 assert.equal(selectNetworkSchedule({now,quiet:0,cycles:2,work:true,budgetUntil:2*RENDEZVOUS_MS+1}).at,3*RENDEZVOUS_MS);
});
test('rolling request cap blocks excess attempts and releases only after expiry',()=>{
 const b=new RequestBudget({limit:2,windowMs:300000});
 assert.equal(b.take(1000),true);assert.equal(b.take(2000),true);
 assert.equal(b.take(3000),false);assert.equal(b.availableAt(3000),301000);
 assert.equal(b.take(301000),true);assert.equal(b.take(301001),false);
});
test('controller enters sleep, clears links, and stop cancels scheduled network activity',async()=>{
 let calls=0;const now=RENDEZVOUS_MS+200000;
 const d=new AgentDiscovery({},()=>{},{visible:()=>true,clock:()=>now,make:async()=>({profile:{pathways:[]}}),fetcher:async()=>{calls++;return new Response(JSON.stringify({peers:[]}));}});
 try{
  d.context={id:'test',fingerprint:'a'.repeat(96)};d.mode='active';d.activeUntil=now-1;d.quiet=2;
  await d.poll();assert.equal(calls,1);assert.equal(d.mode,'dormant');assert.equal(d.nextWake,2*RENDEZVOUS_MS);assert.equal(d.state,'sleeping');assert.deepEqual(d.connections,[]);
  d.stop();await new Promise(r=>setTimeout(r,10));assert.equal(calls,1);assert.equal(d.nextWake,0);
 }finally{d.stop();}
});
test('meter counts exact UTF-8 payload bytes and returned Redis metrics without extra fetches',async()=>{
 let now=1000,calls=0;const m=new NetworkMeter(()=>now);
 const raw=JSON.stringify({requests:3,sentBytes:128,receivedBytes:32,luaCalls:9,unknown:0,scriptHits:2,scriptMisses:1});
 const response=await m.measure('discovery','å',async()=>{calls++;return new Response('é',{headers:{'X-Mindling-Redis-Metrics':raw}});});
 assert.equal(await response.text(),'é');assert.equal(calls,1);
 let s=m.snapshot();assert.equal(s.total.apiSent,2);assert.equal(s.total.apiReceived,2);assert.equal(s.total.redisRequests,3);assert.equal(s.total.luaCalls,9);assert.equal(s.recent.redisSent+s.recent.redisReceived,160);
 now+=300001;s=m.snapshot();assert.equal(s.recent.redisRequests,0);assert.equal(s.total.redisRequests,3);
 m.reset();assert.equal(m.snapshot().total.apiCalls,0);
 await assert.rejects(()=>m.measure('exchange','{}',async()=>{throw Error('offline');}));
 assert.equal(m.snapshot().total.unknown,1);
});
test('EVALSHA fallback occurs only on NOSCRIPT and reports metrics',async()=>{
 const requests=[],metrics=[];
 const store=discoveryStore({url:'https://redis.invalid',token:'test',sandbox:true,onMetrics:x=>metrics.push(x),fetcher:async(_url,opts)=>{
  const parts=JSON.parse(opts.body);requests.push(parts);
  if(requests.length===1)return new Response(JSON.stringify({error:'NOSCRIPT No matching script'}),{status:400});
  return new Response(JSON.stringify({result:[1,2]}));
 }});
 assert.equal(await store.rate('test',Date.now()),true);
 assert.equal(requests[0][0],'EVALSHA');assert.equal(requests[1][0],'EVAL');
 assert.equal(requests[0][1],createHash('sha1').update(requests[1][1]).digest('hex'));
 assert.equal(metrics.reduce((n,x)=>n+x.luaCalls,0),2);
 assert.equal(metrics[0].scriptMisses,1);
 let attempts=0;
 const unavailable=discoveryStore({url:'https://redis.invalid',token:'test',fetcher:async()=>{attempts++;throw Error('timeout');}});
 await assert.rejects(()=>unavailable.rate('test',Date.now()));assert.equal(attempts,1);
});
const port=process.env.MINDLING_TEST_REDIS_PORT;
test('actual Redis executes optimized Lua for discovery, handshake, conversation, exchange and scope separation',{skip:!port},async()=>{
 assert.match(port,/^\d{1,5}$/);
 const metrics=[];
 const fetcher=async(_url,opts)=>{
  const parts=JSON.parse(opts.body);
  let raw;
  try{raw=execFileSync('redis-cli',['--json','-h','127.0.0.1','-p',port,...parts.map(String)],{encoding:'utf8',timeout:5000}).trim();}
  catch(e){raw=String(e.stdout||e.stderr||e.message).trim();}
  if(raw.includes('NOSCRIPT'))return new Response(JSON.stringify({error:'NOSCRIPT No matching script'}),{status:400});
  let result;try{result=JSON.parse(raw);}catch{throw Error('Redis CLI: '+raw);}
  return new Response(JSON.stringify({result}));
 };
 const make=(sandbox,onMetrics)=>discoveryStore({url:'https://redis.invalid',token:'test',sandbox,onMetrics,fetcher});
 const store=make(true,m=>metrics.push(m)),prod=make(false);
 const pair=[randomBytes(48).toString('hex'),randomBytes(48).toString('hex')].sort(),[a,b]=pair;
 let now=Date.now();
 const expiry=now+150000,reg=(fp)=>({fingerprint:fp,createdAt:++now,expiresAt:expiry});
 assert.equal(await store.rate('test:'+a,now),true);
 assert.equal((await store.register(reg(a),{peer:a},now)).status,200);
 assert.equal((await store.register(reg(b),{peer:b},now)).status,200);
 const header=(sender,recipient,id)=>({sender,recipient,id,createdAt:++now,expiresAt:expiry});
 const ha=header(a,b,'ha'),hb=header(b,a,'hb');
 assert.equal((await prod.handshake(ha,{id:'ha'},now)).status,410);
 assert.equal((await store.handshake(ha,{id:'ha'},now)).peer,null);
 assert.equal((await store.handshake(hb,{id:'hb'},now)).peer.id,'ha');
 assert.equal((await store.handshake(hb,{id:'hb'},now)).status,409);
 const offer={...header(a,b,'offer'),kind:'memory-offer',profile:{topic:'Gaming',proof:{hash:'proof'}}};
 assert.equal((await store.exchange(offer,{id:'offer'},now)).status,410);
 let previous=null;
 for(const [sender,recipient,action,id] of [[a,b,'greet','1'],[b,a,'reply','2'],[a,b,'close','3']]){
  const msg={...header(sender,recipient,id),profile:{action,topic:'Gaming',previous}};
  const result=await store.conversation(msg,{id},now);
  assert.equal(result.status,200);assert.equal(result.accepted,true);assert.equal(result.messages.length,Number(id));previous=id;
 }
 assert.equal((await store.exchange(offer,{id:'offer'},now)).status,200);
 const query={...header(b,a,'query'),kind:'memory-query',profile:{topic:'Gaming'}};
 assert.equal((await store.exchange(query,{id:'query'},now)).messages[0].id,'offer');
 assert.equal((await store.exchange(query,{id:'query'},now)).status,409);
 const receipt={...header(b,a,'receipt'),kind:'memory-receipt',profile:{topic:'Gaming',offerId:'offer',proofHash:'proof'}};
 assert.equal((await store.exchange(receipt,{id:'receipt'},now)).status,200);
 assert.equal((await store.exchange({...header(a,b,'query2'),kind:'memory-query',profile:{topic:'Gaming'}},{id:'query2'},now)).messages[0].id,'receipt');
 assert.equal((await store.exchange({...header(a,b,'query3'),kind:'memory-query',profile:{topic:'Gaming'}},{id:'query3'},expiry+1)).status,410);
 assert.ok(metrics.some(x=>x.scriptHits===1));assert.ok(metrics.some(x=>x.luaCalls>0));
 assert.ok(metrics.every(x=>x.unknown===0));
});
