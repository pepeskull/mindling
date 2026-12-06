import test from 'node:test';
import assert from 'node:assert/strict';
import {createLocalIdentity} from '../src/identity/identity.js';
import {prepareLocalQdna} from '../src/identity/qdna-local.js';
import {makePresence,verifyPresence,rankDiscovered} from '../src/network/agent-presence.js';
import {AgentDiscovery} from '../src/network/agent-discovery.js';
import handlerModule from '../src/server/agent-discovery-handler.cjs';
const identity=await createLocalIdentity();
const record=await prepareLocalQdna(identity,{originPathways:['Gaming','Developer','Social']},'genesis');
const context={id:identity.mindlingId,fingerprint:record.fingerprint};
const mind={id:context.id,stage:7,life:{lifeState:'ALIVE'},name:'Private name',memories:['Private memory'],originPathways:['Gaming','Developer','Private category']};
Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks:{request:async(_name,fn)=>fn()}}});
const db={assertAgentNetworkEligible:async()=>{},get:async()=>({state:{mind}}),readQdna:async()=>({identity,record,marker:{fingerprint:record.fingerprint}})};
test('hybrid discovery publishes only bounded public categories, rejects tampering',async()=>{
 const envelope=await makePresence(db,context);
 const peer=await verifyPresence(envelope);
 assert.equal(peer.fingerprint,context.fingerprint);
 assert.deepEqual(peer.pathways,['Developer','Gaming']);
 assert.doesNotMatch(JSON.stringify(envelope),/Private name|Private memory|Private category|privateKey/);
 for(const changed of [{...envelope,profile:{...envelope.profile,stage:6}},{...envelope,profile:{...envelope.profile,pathways:['Social']}},{...envelope,signatures:{...envelope.signatures,postQuantum:'x'.repeat(4412)}}])await assert.rejects(()=>verifyPresence(changed));
 await assert.rejects(()=>verifyPresence(envelope,peer.expiresAt));
 await assert.rejects(()=>makePresence(db,context,()=>false));
});
test('discovery deduplicates, excludes self and expired peers, ranks shared pathways',()=>{
 const now=1000,peer=(fingerprint,pathways,expiresAt=2000)=>({fingerprint,pathways,createdAt:900,expiresAt});
 assert.deepEqual(rankDiscovered([peer('b',['Social']),peer('a',['Gaming']),peer('a',['Gaming']),peer('c',['Gaming'],now),peer('self',['Gaming'])],{fingerprint:'self',pathways:['Gaming']},now).map(p=>p.fingerprint),['a','b']);
});
test('server rejects invalid envelopes before registration and returns verified peers',async()=>{
 const envelope=await makePresence(db,context);
 let writes=0,answer;
 const store={rate:async()=>true,register:async()=>{writes++;return {status:200,peers:[]};}};
 const handle=handlerModule.handler({storeFactory:()=>store,verify:verifyPresence});
 const res={setHeader(){},status(code){this.code=code;return this;},json(body){answer={code:this.code,body};return this;}};
 const request=body=>({method:'POST',headers:{host:'example.test',origin:'https://example.test'},body});
 await handle(request({...envelope,profile:{...envelope.profile,stage:6}}),res);assert.equal(answer.code,400);assert.equal(writes,0);
 await handle(request(envelope),res);assert.equal(answer.code,200);assert.equal(writes,1);
});
test('controller starts automatically, cancels and ignores late responses',async()=>{
 let finish,received=0;
 const pending=new Promise(resolve=>finish=resolve);
 const controller=new AgentDiscovery({},()=>{},{visible:()=>true,make:async()=>({profile:{pathways:[]}}),verify:async()=>{received++;return {};},fetcher:()=>pending});
 try{
  controller.sync(context);assert.equal(controller.state,'discovering');
  await Promise.resolve();controller.stop();
  finish({ok:true,text:async()=>JSON.stringify({peers:[{}]})});await new Promise(r=>setTimeout(r,0));
  assert.equal(received,0);assert.equal(controller.state,'idle');assert.deepEqual(controller.peers,[]);
 }finally{controller.stop();}
});
