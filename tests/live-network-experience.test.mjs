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
test('bubbles only show actual fresh linked message events; bound one per sender',()=>{
 const e={peer:'b',direction:'incoming',id:'1',text:'Question?',kind:'Investigation'};
 let events=recordBubble([],e,now);events=recordBubble(events,e,now+1);assert.equal(events.length,1);
 events=recordBubble(events,{...e,id:'2',text:'Answer'},now+2);events=recordBubble(events,{...e,id:'3',direction:'outgoing'},now+3);
 assert.deepEqual(activeBubbles(events,['b'],now+4).map(x=>x.id),['3','2']);assert.deepEqual(activeBubbles(events,[],now+4),[]);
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
 assert.ok(bubbleReadMs('Long message '.repeat(60))>=20000);assert.ok(bubbleReadMs('Hi')>=12000);
});
