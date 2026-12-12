import {verificationPerformance,signingPerformance} from '../identity/qdna-crypto.js';
import {certificatePerformance} from '../identity/qdna-certificate.js';
import {networkScheduler} from './network-work-scheduler.js';
import {databasePerformance} from '../storage/database.js';
// Explicit local diagnostic requests only. No polling, Redis, persistence,
 // tokens, private keys or memory content cross the same-origin channel.
export const PILOT_DIAGNOSTICS_CHANNEL='mindling-pilot-diagnostics-v1';
export function pilotReport(app){
 const mind=app.state?.mind,d=app.pilotDiscovery;
 if(mind?.networkPilot!==true||!d||!app.pilotAccess)return null;
 const samples=app.networkFrameSamples||[],p95=values=>values.length?Math.round(values.sort((a,b)=>a-b)[Math.floor((values.length-1)*.95)]):null;
 return {version:'V4.4.9.3.1',performance:{samples:samples.length,frameIntervalP95Ms:p95(samples.map(s=>s[0])),renderWorkP95Ms:p95(samples.map(s=>s[1])),framesOver50Ms:samples.filter(s=>s[0]>50).length,crypto:verificationPerformance(),signing:signingPerformance(),certificates:certificatePerformance(),scheduler:app.db?networkScheduler(app.db).snapshot():null,database:app.db?databasePerformance(app.db):null,ui:app.networkUiMetrics||null,longTasks:app.networkLongTasks||null},mindling:mind.name,connected:d.connections.length,redisMode:d.discoveryMode,discovery:d.discoveryDiagnostics,measurements:d.meter.snapshot(),stats:d.stats,paths:d.links,memories:mind.memories.length,received:mind.memories.filter(m=>m.exchangeOrigin).length,investigations:Object.values(mind.networkRelationships||{}).flatMap(r=>(r.events||[]).map(e=>({peer:r.id,kind:e.kind,at:e.at}))).sort((a,b)=>b.at-a.at).slice(0,12),reviewCount:(mind.networkReviewEvidence||[]).length};
}
export function bindPilotDiagnostics(app,signal){
 if(typeof BroadcastChannel!=='function'||signal.aborted)return;
 const channel=new BroadcastChannel(PILOT_DIAGNOSTICS_CHANNEL);
 let observer;
 if(typeof PerformanceObserver==='function'&&PerformanceObserver.supportedEntryTypes?.includes('longtask')){
  const metrics=app.networkLongTasks={count:0,totalMs:0,maxMs:0};
  observer=new PerformanceObserver(list=>{for(const entry of list.getEntries()){metrics.count++;metrics.totalMs+=entry.duration;metrics.maxMs=Math.max(metrics.maxMs,entry.duration);}});
  try{observer.observe({type:'longtask'});}catch{observer.disconnect();app.networkLongTasks=null;}
 }
 let last=0;
 channel.onmessage=({data})=>{
  if(data?.type!=='request'||typeof data.id!=='string'||! /^[a-f0-9-]{36}$/.test(data.id)||Date.now()-last<500||signal.aborted)return;
  const report=pilotReport(app);if(!report)return;last=Date.now();channel.postMessage({type:'report',id:data.id,report});
 };
 signal.addEventListener('abort',()=>{observer?.disconnect();channel.close();},{once:true});
}
