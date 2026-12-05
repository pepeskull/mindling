import test from 'node:test';
import assert from 'node:assert/strict';
import { verificationFlow } from '../src/ui/quantum-verification-flow.js';
import { displayMemoryOrigin } from '../src/ui/memory-seal-detail.js';
test('visual flow starts at both ends, meets at center, fades and respects reduced motion',()=>{assert.equal(verificationFlow(-1).strength,0);assert.equal(verificationFlow(1.2).progress,.5);assert.equal(verificationFlow(2.4).pulse,1);assert.equal(verificationFlow(5).strength,0);assert.equal(verificationFlow(1,true).progress,1)});
test('origin presentation never exposes raw source URLs or free text',()=>{assert.equal(displayMemoryOrigin('https://example.com'),'Not recorded');assert.equal(displayMemoryOrigin('Source observation'),'Not recorded');assert.equal(displayMemoryOrigin('teach'),'Teach')});
