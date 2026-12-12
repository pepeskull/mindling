import test from 'node:test';
import assert from 'node:assert/strict';
import {NetworkWorkScheduler,networkScheduler} from '../src/network/network-work-scheduler.js';
test('periodic jobs share a bounded FIFO without losing capacity on rejection',async()=>{
 const s=new NetworkWorkScheduler({limit:2,maxWait:1000}),order=[];let active=0,peak=0;
 const jobs=Array.from({length:8},(_,i)=>s.run(async()=>{order.push(i);active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,5));active--;if(i===2)throw Error('test failure');}));
 const result=await Promise.allSettled(jobs);assert.equal(result[2].status,'rejected');assert.deepEqual(order,[0,1,2,3,4,5,6,7]);assert.equal(peak,2);assert.equal(s.snapshot().active,0);
 const db={};assert.equal(networkScheduler(db),networkScheduler(db));assert.notEqual(networkScheduler(db),networkScheduler({}));
});
test('aborted and expired queued jobs are deferred rather than executed',async()=>{
 const s=new NetworkWorkScheduler({limit:1,maxWait:20});let release,ran=0;
 const first=s.run(()=>new Promise(r=>{release=r;}));while(!release)await new Promise(r=>setTimeout(r,1));
 const controller=new AbortController(),canceled=s.run(()=>ran++,controller.signal),expired=s.run(()=>ran++);controller.abort();
 assert.equal(await canceled,false);assert.equal(await expired,false);release();await first;assert.equal(ran,0);assert.equal(s.snapshot().deferred,2);
});
