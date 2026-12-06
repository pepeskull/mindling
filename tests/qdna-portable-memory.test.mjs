import test from 'node:test';
import assert from 'node:assert/strict';
import {eligibleMemoryProofs} from '../src/identity/qdna-portable-memory.js';
import {memorySnapshot} from '../src/identity/qdna-memory-seal.js';
const m={id:'a',content:'original',topic:'Test'};
const seal={payload:{memoryId:'a',classification:'created'},snapshot:memorySnapshot(m),hash:'first'};
test('only latest matching canonical memory is offered',()=>{const revised={...m,content:'revised'},second={...seal,payload:{...seal.payload,classification:'revised'},snapshot:memorySnapshot(revised),hash:'second'};assert.equal(eligibleMemoryProofs([m],{seals:[seal,second]}).length,0);assert.equal(eligibleMemoryProofs([revised],{seals:[seal,second]})[0].hash,'second');});
test('unsealed and duplicate IDs cannot be offered',()=>{assert.equal(eligibleMemoryProofs([m],{seals:[]}).length,0);assert.equal(eligibleMemoryProofs([m,m],{seals:[seal]}).length,0);});
