import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultCloudCamera,moveCloudCamera,cloudRotation,projectCloudPoint} from '../src/network/cloud-camera.js';
test('default pose retains the original projection',()=>{for(const u of [0,.5,1])for(const z of [0,.5,1]){const h=.4,s=1/(1+1.7*z),w=640,H=400;const expected=[w*.5+(u-.5)*w*.96*s,H*.90-(1-s)/(1-1/2.7)*H*.66-h*H*.57*s];const actual=projectCloudPoint(u,h,z,w,H,cloudRotation(defaultCloudCamera()));actual.forEach((v,i)=>assert.ok(Math.abs(v-expected[i])<1e-8));}});
test('rotation and zoom change projection with bounded values',()=>{const a=defaultCloudCamera(),b=moveCloudCamera(a,{dx:100,dy:80,scale:2});assert.notDeepEqual(projectCloudPoint(.8,.3,.2,640,400,cloudRotation(a)),projectCloudPoint(.8,.3,.2,640,400,cloudRotation(b),b.zoom));assert.equal(moveCloudCamera(a,{dy:1e6,scale:100}).zoom,2.4);assert.equal(moveCloudCamera(a,{dy:-1e6,scale:.001}).pitch,-.7);});
