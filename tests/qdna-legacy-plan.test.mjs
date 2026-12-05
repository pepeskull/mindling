import test from 'node:test';
import assert from 'node:assert/strict';
import {compareArchivedMemories,legacyOutcome} from '../src/identity/qdna-legacy-plan.js';
const snapshot=JSON.stringify,seal=(id,sequence,content)=>({payload:{memoryId:id,sequence},snapshot:snapshot({id,content})});
test('archive uses latest revision and distinguishes missing, changed and unsealed',()=>assert.deepEqual(compareArchivedMemories([{id:'a',content:'new'},{id:'b',content:'changed'},{id:'c',content:'unsealed'}],[seal('a',1,'old'),seal('a',2,'new'),seal('b',3,'original'),seal('d',4,'missing')],snapshot),{count:3,verified:1,unsealed:1,changed:1,missing:1,issues:2}));
test('duplicate archived IDs are rejected',()=>assert.throws(()=>compareArchivedMemories([{id:'a'},{id:'a'}],[],snapshot)));
test('partial and failed verification never show complete success',()=>{const base={identity:'verified',memory:{state:'verified',unsealed:0,issues:0},development:{state:'verified'},timeline:'verified'};assert.equal(legacyOutcome(base),'verified');assert.equal(legacyOutcome({...base,memory:{state:'verified',unsealed:1}}),'partial');assert.equal(legacyOutcome({...base,anchorMismatch:true}),'failed');assert.equal(legacyOutcome({...base,development:{state:'failed'}}),'failed');assert.equal(legacyOutcome({...base,timeline:'unavailable'}),'partial');});
