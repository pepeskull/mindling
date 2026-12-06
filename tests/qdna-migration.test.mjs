import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {encryptMigrationText,decryptMigrationText,validateMigrationState,checkMigrationPassword} from '../src/identity/qdna-migration.js';
import {newMindling} from '../src/preview/sandbox/engine.js';
globalThis.crypto??=webcrypto;
const password='unique test passphrase 2026';
test('encrypted migration round-trip and wrong password rejection',async()=>{
  const text=JSON.stringify({name:'Test',privateKey:'not a real key'});
  const encrypted=await encryptMigrationText(text,password);
  assert.ok(!encrypted.includes('not a real key'));
  assert.equal(await decryptMigrationText(encrypted,password),text);
  await assert.rejects(decryptMigrationText(encrypted,'different password 12345'));
  const envelope=JSON.parse(encrypted);
  envelope.ciphertext=(envelope.ciphertext[0]==='A'?'B':'A')+envelope.ciphertext.slice(1);
  await assert.rejects(decryptMigrationText(JSON.stringify(envelope),password));
});
test('password and state guards',()=>{
  assert.throws(()=>checkMigrationPassword('short'));
  const now=Date.now(),id='ML-AAAA-BBBB-CCCC';
  const state=newMindling({version:1,revision:0,now,origin:now,player:{id:'local'},tombstones:[],mind:null},{id,name:'Test',confirmed:true});
  assert.equal(validateMigrationState(state,id,now).id,id);
  const pending=structuredClone(state);pending.mind.paymentPending='pending';
  assert.throws(()=>validateMigrationState(pending,id,now));
  const dead=structuredClone(state);dead.mind.life.lifeState='DECEASED';
  assert.throws(()=>validateMigrationState(dead,id,now));
  assert.throws(()=>validateMigrationState(state,'another',now));
});
