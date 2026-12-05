const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
export const sealLabel=status=>({'quantum-sealed':'Quantum Sealed','legacy-sealed':'Legacy Sealed','unsealed':'Unsealed','integrity-failed':'Integrity Failed'})[status]||'Verification required';
export function renderSealDetail(host,finding) {
  host.replaceChildren();
  if(!finding){host.append(node('p','Verification required.','seal-detail-note'));return;}
  const heading=node('strong',sealLabel(finding.status),'seal-detail-heading');
  heading.dataset.tone=finding.status;
  host.append(heading);
  const fields=node('dl',undefined,'seal-detail-facts');
  const verified=['quantum-sealed','legacy-sealed'].includes(finding.status);
  const field=(label,value)=>{const row=node('div');row.append(node('dt',label),node('dd',value));fields.append(row);};
  field('Origin',finding.origin||'Not recorded');
  field('Integrity',verified?'Verified':finding.status==='integrity-failed'?'Current record missing or changed':'Not verified');
  field('Signatures',finding.history?.length?'2 of 2 valid per saved seal':'No verified seal');
  field('Revision',finding.revisions?String(finding.revisions).padStart(2,'0'):'—');
  host.append(fields);
  if(!finding.history?.length)return;
  if(finding.history[0].classification==='legacy')host.append(node('p','Legacy origin: attested at sealing time, not original creation.','seal-detail-note'));
  const detail=node('details',undefined,'seal-revisions');
  detail.append(node('summary','Memory history ('+finding.history.length+')'));
  const select=node('select');select.setAttribute('aria-label','Signed memory revision');
  for(const revision of [...finding.history].reverse()){
    const option=node('option','Revision '+String(revision.number).padStart(2,'0')+' · '+revision.classification);
    option.value=String(revision.number);select.append(option);
  }
  const receipt=node('div',undefined,'seal-revision-receipt');
  const draw=()=>{
    const r=finding.history.find(x=>String(x.number)===select.value);if(!r)return;
    receipt.replaceChildren(node('small',new Date(r.signedAt).toLocaleString()+' · Self-reported signing time'),
      node('p',r.content,'seal-revision-content'));
    const digest=node('details');digest.append(node('summary','SHA-384 digest'),node('code',r.contentDigest));receipt.append(digest);
  };
  select.addEventListener('change',draw);detail.append(select,receipt);draw();host.append(detail);
}
