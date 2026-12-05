import test from 'node:test';
import assert from 'node:assert/strict';
import {projectVerifiedMemoryHistory} from '../src/identity/qdna-memory-history.js';
const seal=(id,classification,sequence,content,activations=0,source="teach")=>({payload:{memoryId:id,classification,sequence,signedAt:sequence,contentDigest:"digest"},snapshot:JSON.stringify([1,id,{id,content,activations,source,topic:"Test"}]),hash:"hash"+sequence});
test('new memory, significant revision and grouped legacy are journey events; activation alone is not',()=>{
 const r=projectVerifiedMemoryHistory([seal('a','legacy',1,'old'),seal('b','legacy',2,'old'),seal('c','created',3,'new'),seal('c','revised',4,'new',5),seal('c','revised',5,'updated',5)]);
 assert.equal(r.events.length,3);assert.equal(r.events.filter(e=>e.title==='Memory Evolved').length,1);assert.equal(r.events.find(e=>e.title==='Legacy Memories Sealed').at,2);assert.equal(r.histories.get('c').length,3);assert.equal(r.histories.get('c')[0].origin,'teach');assert.equal(r.histories.get('c')[2].content,'updated');
});
test('empty ledger produces no fictional history',()=>assert.deepEqual(projectVerifiedMemoryHistory([]).events,[]));
