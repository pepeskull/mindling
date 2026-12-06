import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalPassportProfile,passportProfileBytes} from '../src/identity/qdna-passport.js';
const profile={version:1,species:'Mindling',mindlingId:'ML-TEST',fingerprint:'a'.repeat(96),name:'Mira',issuedAt:1,stage:1};
test('passport profile excludes unapproved fields',()=>assert.deepEqual(canonicalPassportProfile({...profile,privateKey:'secret',memories:['private']}),profile));
test('invalid stages are rejected',()=>assert.throws(()=>canonicalPassportProfile({...profile,stage:8})));
test('changing approved profile changes signed bytes',()=>assert.notDeepEqual(passportProfileBytes(profile),passportProfileBytes({...profile,name:'Other'})));
