import test from 'node:test';
import assert from 'node:assert/strict';
import {liveTopology,liveVisitPeers} from '../src/network/live-topology.js';
import {recordBubble,activeBubbles,knowledgeBubble,BUBBLE_MS} from '../src/network/live-network-events.js';
import {ExternalVisit} from '../src/network/public-network.js';
const now=10000,context={id:'A',fingerprint:'a'},connections=[{id:'B',fingerprint:'b',expiresAt:now+1000},{id:'C',fingerprint:'c',expiresAt:now+1000}];
test('live explorer uses only fresh direct reports, not a fictional complete mesh',()=>{
 const reports=[{sender:'b',createdAt:now,expiresAt:now+500,neighbors:[{fingerprint:'c',id:'C'},{fingerprint:'d',id:'D'}]},{sender:'unknown',expiresAt:now+500,neighbors:[{fingerprint:'x',id:'X'}]}];
 const graph=liveTopology(context,connections,reports,now);
 assert.deepEqual(graph.connections('a').map(n=>n.id),['b','c']);
 assert.deepEqual(liveVisitPeers(graph,'b',now).map(n=>n.id),['a','c','d']);
 assert.equal(graph.get('d').direct,false);assert.equal(graph.get('d').topologyKnown,false);assert.equal(graph.get('x'),null);
 assert.deepEqual(graph.connections('c').map(n=>n.id),['a']);
 const visit=new ExternalVisit(graph),owner={stage:7,lifeState:'ALIVE'};
 assert.ok(visit.enter('b',{owner,connectedIds:['b','c']}));visit.settled();assert.ok(visit.enter('d',{owner,connectedIds:['a','c','d']}));assert.throws(()=>visit.assertWritable());visit.exit();assert.doesNotThrow(()=>visit.assertWritable());
 const expired=liveTopology(context,connections,reports,now+600);assert.equal(expired.get('d'),null);assert.equal(expired.get('b').topologyKnown,false);
});
test('bubbles only show actual fresh linked message events; one message at a time, oldest first',()=>{
 const e={peer:'b',direction:'incoming',id:'1',text:'Question?',kind:'Investigation'};
 let events=recordBubble([],e,now);events=recordBubble(events,e,now+1);assert.equal(events.length,1);
 events=recordBubble(events,{...e,id:'2',text:'Answer'},now+2);events=recordBubble(events,{...e,id:'3',direction:'outgoing'},now+3);
 assert.deepEqual(activeBubbles(events,['b'],now+4).map(x=>x.id),['1']);assert.deepEqual(activeBubbles(events,['b'],now+4,3).map(x=>x.id),['1','2','3']);assert.deepEqual(activeBubbles(events,[],now+4),[]);
 assert.deepEqual(activeBubbles(events,['b'],now+BUBBLE_MS+4),[]);
 assert.equal(knowledgeBubble({direction:'outgoing',decision:'accepted',content:'receipt'}),null);
});

import {discoveryPlan} from '../src/network/agent-multi-peer.js';
import {bubbleReadMs} from '../src/network/live-network-events.js';
test('pilot recovery respects retry cooldown while established links stay active',()=>{
 const base={connected:3,expected:4,elapsed:100000,scans:5,quiet:4,pilot:true};
 assert.equal(discoveryPlan({...base,retryIn:180000}).delay,180000);
 assert.equal(discoveryPlan({...base,pending:1,retryIn:180000}).delay,10000);
 assert.equal(discoveryPlan({...base,expected:3}).mode,'auto-paused');
 assert.equal(discoveryPlan({...base,connected:0,retryIn:180000}).delay,30000);
 assert.ok(bubbleReadMs('Long message '.repeat(60))>=14000);assert.ok(bubbleReadMs('Hi')>=8000);
 assert.equal(discoveryPlan({...base,meshPending:1}).mode,'mesh-settling');
});

import {conversationBubble,forwardedBubble,investigationBubble} from '../src/network/live-network-events.js';
test('short messages contain concepts, never claim text or false acceptance',()=>{
 const memory={concept:'Pathfinding',content:'A-star combines path cost with heuristic estimates.'};
 assert.equal(knowledgeBubble({...memory,direction:'incoming',decision:'accepted'}).text,'Learned: Pathfinding');
 assert.equal(knowledgeBubble({...memory,direction:'outgoing',decision:'offered'}).text,'Sharing: Pathfinding');
 assert.equal(knowledgeBubble({...memory,direction:'incoming',decision:'duplicate'}),null);
 assert.equal(forwardedBubble(memory,'incoming','rejected'),null);
 assert.equal(forwardedBubble(memory,'outgoing').text,'Forwarding: Pathfinding');
 assert.equal(investigationBubble({kind:'analysis',evidence:[memory]}),null);
 assert.equal(investigationBubble({kind:'question',evidence:[memory,{concept:'Game AI',content:'Private claim'}]}).text,'Exploring: Pathfinding & Game AI');
 assert.equal(conversationBubble({action:'reply',topic:'Gaming'}).text,'Let’s explore Gaming together.');
});

import {AgentMultiPeer} from '../src/network/agent-multi-peer.js';
test('four pilot peers: established links stay paused through repeated callbacks; mailbox wake is bounded',t=>{
 t.mock.timers.enable({apis:['setTimeout','Date'],now:600000});
 let requests=0;const managers=[];
 const ids=[1,2,3,4].map(i=>({id:'ML-0000-0000-000'+i,fingerprint:String(i).repeat(96),session:String(i).repeat(32),createdAt:Date.now(),expiresAt:Date.now()+300000}));
 try{
  for(const own of ids){const m=new AgentMultiPeer({},()=>{},{room:'production-pilot-v449',scope:'pilot',fetcher:async()=>{requests++;throw Error('Unexpected Redis call');}});managers.push(m);
   Object.assign(m,{context:{id:own.id,fingerprint:own.fingerprint},nonce:own.session,controller:new AbortController(),startedAt:Date.now()-120000,scans:5,quiet:4,discoveryMode:'recovering'});
   for(const other of ids.filter(x=>x!==own)){m.members.set(other.fingerprint,other);m.children.set(other.fingerprint,{member:other,agent:{mode:'p2p',active(){return this.mode==='p2p';},connections:[{fingerprint:other.fingerprint}],stats:{},stop(){this.mode='disconnected';}}});}
   m.update();assert.equal(m.discoveryMode,'auto-paused');assert.ok(m.nextWake-Date.now()>=300000);
  }
  for(let i=0;i<120;i++){t.mock.timers.tick(1000);for(const m of managers)m.update();}
  assert.equal(requests,0);assert.ok(managers.every(m=>m.discoveryMode==='auto-paused'&&m.connections.length===3));
  const m=managers[0],member={id:'ML-0000-0000-0005',fingerprint:'5'.repeat(96),session:'5'.repeat(32),createdAt:Date.now(),expiresAt:Date.now()+300000};
  m.members.set(member.fingerprint,member);m.children.set(member.fingerprint,{member,via:ids[1].fingerprint,agent:{mode:'signaling',active:()=>false,stats:{},stop(){}}});m.update();assert.equal(m.discoveryMode,'mesh-settling');
  t.mock.timers.tick(46000);assert.equal(requests,0);
  m.children.get(member.fingerprint).via=null;m.update();assert.ok(m.nextWake-Date.now()<=10000);
 }finally{for(const m of managers)m.stop();t.mock.timers.reset();}
});
