export function displayMemoryOrigin(value){
  const key=typeof value==='string'?value.trim().toLowerCase():'';
  const labels={teach:'Teach',teaching:'Teach',deep:'Deep Learning','deep-learning':'Deep Learning',deep_learning:'Deep Learning',autonomous:'Autonomous Learning','autonomous-learning':'Autonomous Learning',autonomous_learning:'Autonomous Learning',research:'Research',talk:'Talk',conversation:'Talk',manual:'Manual',agent_exchange:'Agent Exchange',sandbox_fixture:'Sandbox Fixture'};
  return Object.prototype.hasOwnProperty.call(labels,key)?labels[key]:'Not recorded';
}
const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
export const sealLabel=status=>({'quantum-sealed':'Quantum Sealed','legacy-sealed':'Legacy Sealed','unsealed':'Unsealed','integrity-failed':'Integrity Failed'})[status]||'Verification required';
export function renderSealDetail(host,finding) {
  const key=JSON.stringify(finding?[finding.memoryId,finding.status,displayMemoryOrigin(finding.origin),finding.revisions,finding.history?.map(r=>[r.number,r.classification,r.signedAt,r.contentDigest])]:null);
  if(host.sealRenderKey===key&&host.childElementCount)return;
  const sameMemory=Boolean(finding&&host.sealMemoryId===finding.memoryId);
  const oldHistory=host.querySelector('.seal-revisions');
  const wasOpen=sameMemory&&oldHistory?.open;
  const oldRevision=sameMemory?oldHistory?.querySelector('select')?.value:null;
  const wasInfoOpen=sameMemory&&host.querySelector('.seal-info')?.open;
  host.sealRenderKey=key;host.sealMemoryId=finding?.memoryId;
  host.replaceChildren();
  if(!finding){host.append(node('p','Verification required.','seal-detail-note'));return;}
  const heading=node('strong',sealLabel(finding.status),'seal-detail-heading');
  heading.dataset.tone=finding.status;
  const header=node('div',undefined,'seal-detail-header');
  const info=node('details',undefined,'seal-info');
  const infoToggle=node('summary');infoToggle.setAttribute('aria-label','About memory seals');
  const svgNS='http://www.w3.org/2000/svg',icon=document.createElementNS(svgNS,'svg');
  for(const [key,value] of Object.entries({viewBox:'0 0 24 24','aria-hidden':'true',focusable:'false'}))icon.setAttribute(key,value);
  const circle=document.createElementNS(svgNS,'circle');circle.setAttribute('cx','12');circle.setAttribute('cy','12');circle.setAttribute('r','9');
  const path=document.createElementNS(svgNS,'path');path.setAttribute('d','M12 11v5 M12 8h.01');
  icon.append(circle,path);infoToggle.append(icon);
  info.append(infoToggle,node('p',"Seals verify integrity and origin, not factual accuracy. Signing times are self-reported. Legacy seals attest to the stored memory at sealing time, not its original creation date.",'seal-info-copy'));info.open=Boolean(wasInfoOpen);
  header.append(heading,info);host.append(header);
  const fields=node('dl',undefined,'seal-detail-facts');
  const verified=['quantum-sealed','legacy-sealed'].includes(finding.status);
  const field=(label,value)=>{const row=node('div');row.append(node('dt',label),node('dd',value));fields.append(row);};
  field('Origin',displayMemoryOrigin(finding.origin));
  field('Integrity',verified?'Verified':finding.status==='integrity-failed'?'Current record missing or changed':'Not verified');
  field('Signatures',finding.history?.length?'2 of 2 valid':'No verified seal');
  field('Revision',finding.revisions?String(finding.revisions).padStart(2,'0'):'—');
  host.append(fields);
  if(!finding.history?.length)return;
  const detail=node('details',undefined,'seal-revisions');
  detail.append(node('summary','Memory history ('+finding.history.length+')'));
  const select=node('select');select.setAttribute('aria-label','Signed memory revision');
  for(const revision of [...finding.history].reverse()){
    const option=node('option','Revision '+String(revision.number).padStart(2,'0'));
    option.value=String(revision.number);select.append(option);
  }
  const receipt=node('div',undefined,'seal-revision-receipt');
  const draw=()=>{
    const r=finding.history.find(x=>String(x.number)===select.value);if(!r)return;
    const labels={created:'Memory created',revised:'Memory evolved',legacy:'Existing memory sealed'};
    const label=Object.prototype.hasOwnProperty.call(labels,r.classification)?labels[r.classification]:'Memory sealed';
    const date=new Date(r.signedAt);
    const mark=node('span','✓','seal-revision-mark');mark.setAttribute('aria-hidden','true');
    const copy=node('div',undefined,'seal-revision-copy');
    copy.append(node('span',label),node('small',Number.isFinite(date.getTime())?date.toLocaleString():'Date not recorded'));
    receipt.replaceChildren(mark,copy);
  };
  if(oldRevision&&[...select.options].some(o=>o.value===oldRevision))select.value=oldRevision;
  detail.open=Boolean(wasOpen);select.addEventListener('change',draw);detail.append(select,receipt);draw();
  host.append(detail);
}
