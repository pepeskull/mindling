const exchangeLabels=["Redis connectivity","Hybrid memory offer and proof","Exchange requires completed conversation","Recipient-bound knowledge transport","Autonomous decision and duplicate policy","Local memory seal and origin proof","Signed receipt and replay protection","Scope, tamper and expiry protection","Isolated cleanup"];
const discoveryLabels=['Redis connectivity','Hybrid signature verification','Local eligibility guards','Agent registration','Mutual discovery','Replay and tamper protection','Presence expiration (advanced test clock)','Public data only','Test registry cleanup'];
const handshakeLabels=['Redis connectivity','Hybrid handshake signatures','One-sided intent stays pending','Reciprocal consent establishes connection','Recipient binding and tamper protection','Replay protection','Autonomous selection policy','Lease and presence expiration (advanced clock)','Isolated cleanup'];
const conversationLabels=["Redis connectivity","Hybrid message signatures","Communication requires mutual handshake","Autonomous greeting and observation","Verified reply and completion","Recipient and sequence binding","Replay and tamper protection","Expired connection blocks communication","Isolated cleanup"];
const form=document.querySelector('form'),input=document.querySelector('#token'),button=form.querySelector('button'),status=document.querySelector('#status'),list=document.querySelector('#checks'),score=document.querySelector('#score');
const suite=document.querySelector('#suite');let labels=discoveryLabels,rows=[];
function reset(){labels=suite.value==='exchange'?exchangeLabels:suite.value==='conversation'?conversationLabels:suite.value==='handshake'?handshakeLabels:discoveryLabels;list.replaceChildren();rows=labels.map(label=>{const row=document.createElement('li'),name=document.createElement('span'),value=document.createElement('span');name.textContent=label;value.textContent='Awaiting test';row.append(name,value);list.append(row);return {row,value};});score.textContent='0 / '+labels.length;status.textContent='Awaiting test. No gameplay or payment data is accessed.';}
suite.addEventListener('change',reset);reset();
function display(i,state){const {row,value}=rows[i];row.dataset.status=state;value.textContent=({passed:'Passed',failed:'Failed',skipped:'Not run',running:'Testing…'})[state]||'Awaiting test';}
form.addEventListener('submit',async event=>{
 event.preventDefault();
 let token=input.value;input.value='';button.disabled=true;input.disabled=true;suite.disabled=true;score.textContent='0 / 9';
 rows.forEach((_,i)=>display(i,'running'));status.textContent='Running isolated server diagnostics…';
 try{
  const response=await fetch('/api/mindling/network-diagnostics',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({mode:suite.value}),cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(65000)});
  token='';
  if(response.status===429)throw Error('Too many access attempts. Try again in about one minute.');
  if(response.status===401)throw Error('Access denied. Check the diagnostics token and deployment configuration.');
  if(!response.ok)throw Error('Diagnostics unavailable. Check the network Redis configuration.');
  const result=await response.json();
  if(!Array.isArray(result.checks)||result.checks.length!==labels.length||result.checks.some((check,i)=>check.label!==labels[i]||!['passed','failed','skipped'].includes(check.status)))throw Error('Unexpected diagnostic result.');
  result.checks.forEach((check,i)=>display(i,check.status));
  const passed=result.checks.filter(check=>check.status==='passed').length;
  score.textContent=passed+' / '+labels.length;
  status.textContent=passed===labels.length&&result.passed===true?'All server diagnostics passed. Real browser testing remains.':'Some checks failed or could not run. Review the results below.';
 }catch(error){rows.forEach((_,i)=>display(i,'skipped'));status.textContent=error instanceof Error?error.message:'Diagnostics unavailable.';}
 finally{token='';button.disabled=false;input.disabled=false;suite.disabled=false;}
});

// Reports are explicitly requested from running local pilot tabs, never
// collected automatically. Keep the isolated server suite independent.
import {PILOT_DIAGNOSTICS_CHANNEL} from '/src/network/pilot-diagnostics-channel.js';
const requestPilot=document.querySelector('#request-pilot'),pilotStatus=document.querySelector('#pilot-status'),pilotReports=document.querySelector('#pilot-reports');
let channel=null,requestId=null,replyTimer=null,count=0;
requestPilot.addEventListener('click',()=>{
 clearTimeout(replyTimer);channel?.close();pilotReports.replaceChildren();count=0;
 if(typeof BroadcastChannel!=='function'){pilotStatus.textContent='Local browser reporting is unavailable.';return;}
 requestId=crypto.randomUUID();channel=new BroadcastChannel(PILOT_DIAGNOSTICS_CHANNEL);pilotStatus.textContent='Requesting snapshots from local pilot tabs…';requestPilot.disabled=true;
 channel.onmessage=({data})=>{
  if(data?.type!=='report'||data.id!==requestId||!data.report||typeof data.report.mindling!=='string')return;
  count++;const item=document.createElement('section'),title=document.createElement('h3'),pre=document.createElement('pre'),copy=document.createElement('button');
  title.textContent=data.report.mindling+' · '+data.report.connected+' connected';pre.textContent=JSON.stringify(data.report,null,2);copy.type='button';copy.textContent='Copy network report';copy.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(pre.textContent);copy.textContent='Copied';}catch{copy.textContent='Clipboard unavailable';}});
  item.append(title,copy,pre);pilotReports.append(item);pilotStatus.textContent=count+' local report(s) received.';
 };
 channel.postMessage({type:'request',id:requestId});
 replyTimer=setTimeout(()=>{channel?.close();channel=null;requestPilot.disabled=false;if(!count)pilotStatus.textContent='No running authorized pilot responded. Open the pilot in another tab of the same browser profile and origin.';},2500);
});
window.addEventListener('pagehide',()=>{clearTimeout(replyTimer);channel?.close();});
