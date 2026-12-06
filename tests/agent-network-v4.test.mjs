import test from 'node:test';
import assert from 'node:assert/strict';
import {localNetworkStatus,assertNetworkContext} from '../src/network/agent-network-runtime.js';
import {canonicalNetworkHeader,parseNetworkHeader,networkSigningInput} from '../src/network/agent-network-protocol.js';
const id='ML-AAAA-BBBB-CCCC',fp='a'.repeat(96),other='b'.repeat(96),now=1000000;
const mind={id,stage:7,life:{lifeState:'ALIVE'},memories:['private']};
const identity={id,state:'verified',result:{valid:true,manifest:{mindlingId:id,qdnaFingerprint:fp}}};
test('stage seven, living state and matching verified identity required',()=>{
  for(let stage=1;stage<7;stage++)assert.equal(localNetworkStatus({...mind,stage},identity).state,'LOCKED');
  assert.equal(localNetworkStatus({...mind,life:{lifeState:'DECEASED'}},identity).state,'INACTIVE');
  assert.equal(localNetworkStatus(mind,{...identity,state:'loading'}).state,'VERIFYING');
  assert.equal(localNetworkStatus(mind,{...identity,id:'other'}).state,'IDENTITY_UNAVAILABLE');
  assert.equal(localNetworkStatus(mind,{...identity,result:{valid:false}}).state,'IDENTITY_UNAVAILABLE');
  assert.equal(localNetworkStatus(mind,identity,false).state,'OFFLINE');
  assert.deepEqual(localNetworkStatus(mind,identity).context,{id,fingerprint:fp});
  assert.equal(localNetworkStatus(mind,identity).connected,0);
});
test('durable guard fails closed and never sends data',async()=>{
  let called=0;const db={assertAgentNetworkEligible:async(i,f)=>{called++;assert.equal(i,id);assert.equal(f,fp);throw Error('deceased');}};
  await assert.rejects(()=>assertNetworkContext(db,null));assert.equal(called,0);
  await assert.rejects(()=>assertNetworkContext(db,{id,fingerprint:fp}),/deceased/);assert.equal(called,1);
});
const header={version:1,kind:'handshake',id:'1'.repeat(32),sender:fp,recipient:other,createdAt:now,expiresAt:now+60000,payloadDigest:'c'.repeat(96)};
test('canonical wire header binds recipient, type, time and digest',()=>{
  const text=canonicalNetworkHeader(header,now);
  assert.deepEqual(parseNetworkHeader(text,now),header);
  assert.equal(networkSigningInput(header,now),'mindling-agent-network-v1\n'+text);
  for(const changed of [{version:2},{recipient:fp},{recipient:null},{expiresAt:now},{expiresAt:now+300001},{createdAt:now+31000},{privateKey:'secret'}])
    assert.throws(()=>canonicalNetworkHeader({...header,...changed},now));
  assert.throws(()=>parseNetworkHeader(text.replace('"version":1','"version":0,"version":1'),now));
  assert.throws(()=>parseNetworkHeader(' '+text,now));
  assert.doesNotThrow(()=>canonicalNetworkHeader({...header,kind:'presence',recipient:null},now));
});
