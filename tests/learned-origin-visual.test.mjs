import test from 'node:test';
import assert from 'node:assert/strict';
import {isLearned,learnedRadius,originCardPosition,originEvidenceKey,originStatus} from '../src/memory/learned-origin-visual.js';
test('only actual received memory nodes get the learned style',()=>{
 const node={kind:'memory',r:6,raw:{exchangeOrigin:{mindlingId:'ML-AAAA-BBBB-CCCC'}}};
 assert.ok(isLearned(node));assert.ok(!isLearned({...node,kind:'topic'}));assert.ok(!isLearned({...node,raw:{}}));assert.equal(learnedRadius(node,1),14);assert.ok(learnedRadius(node,.15)<8);
});
test('origin card stays attached on both sides and avoids toolbar',()=>{
 const viewport={width:800,height:500,cardWidth:280,cardHeight:62,r:14};
 for(const [x,y,side] of [[150,200,'right'],[730,200,'left'],[400,450,'right']]){
  const p=originCardPosition({...viewport,x,y});
  assert.equal(p.side,side);assert.ok(p.left>=10&&p.left+280<=790);assert.ok(p.top>=10&&p.top+62<=434);assert.match(p.path,/^M .* L .* L /);
 }
 const narrow=originCardPosition({...viewport,width:628,height:675,x:314,y:377,cardWidth:306,obstacles:[{left:145,right:220,top:260,bottom:345,weight:4}]});assert.equal(narrow.side,'below');
 assert.equal(originCardPosition({...viewport,x:-1,y:0}),null);
 assert.equal(originCardPosition({...viewport,width:200,x:100,y:100}),null);
});
test('verification wording does not equate origin with factual truth and cache tracks proof and content',()=>{
 assert.equal(originStatus(null).tone,'pending');assert.equal(originStatus({valid:false}).tone,'invalid');assert.equal(originStatus({valid:true,contentMatches:true}).label,'Origin verified');assert.equal(originStatus({valid:true,contentMatches:false}).tone,'revised');
 const m={content:'A',exchangeOrigin:{proofHash:'abc'}};assert.notEqual(originEvidenceKey(m),originEvidenceKey({...m,content:'B'}));assert.notEqual(originEvidenceKey(m),originEvidenceKey({...m,exchangeOrigin:{proofHash:'abc',certificate:'changed'}}));
});
