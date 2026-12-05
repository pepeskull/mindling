import test from 'node:test';
import assert from 'node:assert/strict';
import {developmentSnapshot,milestoneKeys,planDevelopment,milestonePresentation} from '../src/identity/qdna-development-plan.js';
const snapshot=(stage,neurons,memories,specializations=[])=>({stage,neurons,memories,specializations});
test('no historical achievement fabricated at baseline',()=>assert.deepEqual(planDevelopment(snapshot(3,25,25,['math']),snapshot(3,25,25,['math'])),[]));
test('new milestones only',()=>assert.deepEqual(planDevelopment(snapshot(1,5,0),snapshot(2,10,1,['math'])),['memories:1','neurons:10','specialization:math','stage:2']));
test('previously achieved milestones never repeat',()=>assert.deepEqual(planDevelopment(snapshot(1,5,0),snapshot(1,10,1),['neurons:10','memories:1']),[]));
test('routine activity does not affect milestones',()=>assert.deepEqual(planDevelopment(snapshot(2,11,11),snapshot(2,12,12)),[]));
test('first memory label and unique saved records',()=>{assert.equal(milestonePresentation('memories:1').title,'First Canonical Memory');assert.equal(developmentSnapshot({stage:1,nodes:[{id:'a'},{id:'a'}],memories:[]}).neurons,1)});
