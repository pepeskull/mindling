import {areaColor,NEUTRAL_COLOR} from '../memory/area-colors.js';
import { pathwayProfile } from './pathways.js';
const el=(tag,text,cls)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(cls)node.className=cls;return node;};
const percent=new Intl.NumberFormat(undefined,{style:'percent',maximumFractionDigits:1});
const icon=path=>{const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),p=document.createElementNS(ns,'path');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');svg.setAttribute('focusable','false');p.setAttribute('d',path);svg.append(p);return svg;};
const info=(title,text)=>{const details=el('details',undefined,'development-info'),summary=el('summary');summary.setAttribute('aria-label','About '+title);summary.append(icon('M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18 M12 11v5 M12 8h.01'));details.append(summary,el('p',text,'development-info-copy'));return details;};
const heading=(title,text)=>{const row=el('div',undefined,'development-section-heading');row.append(el('h4',title),info(title,text));return row;};
const bar=(share)=>{const p=el('progress',undefined,'development-direction-bar');p.max=1;p.value=Math.min(1,Math.max(0,Number.isFinite(share)?share:0));p.setAttribute('aria-label','Share of current knowledge');return p;};
export class AdaptivePathwaysView {
  constructor(root){
    this.root=root;
    this.live=el('section');this.origin=el('section',undefined,'development-origin-dna');this.specializations=el('section',undefined,'development-specialization-progress');
    root.replaceChildren(this.live,this.origin,this.specializations);
  }
  update(state={},pathways=[]){
    const profile=pathwayProfile(state),identity=state.id||state.mindlingId;
    const liveSignature=JSON.stringify([identity,pathways]);
    if(liveSignature!==this.liveSignature){this.liveSignature=liveSignature;this.renderLive(pathways);}
    const originSignature=JSON.stringify([identity,profile.origin]);
    if(originSignature!==this.originSignature){
      
      this.originSignature=originSignature;this.renderOrigin(profile.origin);
    }
    const sameIdentity=this.identity===identity;this.identity=identity;
    const signature=JSON.stringify([identity,profile.pathways,profile.ignoredEvidence,profile.unassigned,profile.lastUpdate,profile.specializations,profile.unrecorded,profile.contested,profile.evidence.map(item=>[item.id,item.pathwayId,item.units,item.recordedAt,item.attribution])]);
    if(signature===this.signature)return;this.signature=signature;
    this.renderSpecializations(profile,sameIdentity);
  }
  renderLive(pathways){
    this.live.replaceChildren(heading('Live Pathways','Knowledge titles require distinct retained claims, topic breadth and recorded support. Origin interests fill unformed directions. Titles are orientations, not verified qualifications.'));
    const list=el('ul',undefined,'development-live-pathways');list.setAttribute('aria-label','Current live pathways');
    for(let index=0;index<3;index++){
      const pathway=pathways[index],row=el('li');
      if(pathway&&pathway.source==='knowledge'){
        row.append(el('strong',pathway.title,'development-live-title'),el('span',percent.format(pathway.share),'development-live-share'));
        const areas=el('span',undefined,'development-live-area');
        for(const area of pathway.areas||[]){const marker=el('span',`${area.path?.join(' › ')||area.label}`);marker.style.display='inline-block';marker.style.marginRight='10px';marker.style.borderLeft=`2px solid ${area.label==='Uncategorized'?NEUTRAL_COLOR:areaColor(area.id)}`;marker.style.paddingLeft='6px';marker.dataset.areaId=area.id;areas.append(marker);}
        if(!areas.childNodes.length)areas.textContent=pathway.area;
        row.append(bar(pathway.share),areas,el('span',`${pathway.count.toLocaleString()} ${pathway.count===1?'memory':'memories'}`,'development-live-count'));

      }else if(pathway?.source==='origin'){
        row.append(el('strong',pathway.title,'development-live-title'),el('span','Origin interest','development-live-area'));
      }else{
        row.className='development-live-emerging';
        row.append(el('strong','Emerging Pathway','development-live-title'),el('span','Develops through learning.','development-live-area'));
      }
      list.append(row);
    }
    this.live.append(list);
  }
  renderOrigin(origin){
    const explanation=(origin.choices.length?`${origin.source==='recorded-origin'?'Recorded at origin':'Preserved legacy selections'} · historical onboarding choices, separate from current knowledge.`:'Original pathway choices are unavailable. None have been assigned automatically.')+(origin.unsupported.length?` ${origin.unsupported.length} legacy choices have no current policy mapping; they remain preserved.`:'');
    this.origin.replaceChildren(heading('Origin DNA',explanation));
    const origins=el('div',undefined,'development-pathway-list');for(const id of origin.choices)origins.append(el('span',id));if(!origin.choices.length)origins.append(el('p','No recorded choices','development-muted'));this.origin.append(origins);
  }
  renderSpecializations(profile,sameIdentity){
    const wasOpen=sameIdentity&&Boolean(this.specializations.querySelector('.development-evidence-details')?.open);
    this.specializations.replaceChildren(heading('Specialization progress','One distinct claim contributes at most one unit, attributed once to its canonical domain. Repeated claims and reinforcement add no units. Evidence units are not skill levels or intelligence. Supported orientations require all eligibility thresholds.'));
    const developed=profile.pathways.filter(item=>item.evidenceUnits),domains=new Map((profile.domains||[]).map(item=>[item.id,item]));
    if(!developed.length)this.specializations.append(el('p','No attributed evidence yet.','development-muted'));
    const list=el('ul',undefined,'development-specialization-list');
    for(const item of developed){
      const row=el('li'),copy=el('div',undefined,'development-specialization-copy'),supported=domains.get(item.id)?.ready===true;
      copy.append(el('strong',item.title||item.id),el('small',supported?'Orientation supported':'Evidence candidate',supported?'development-supported':'development-candidate'));
      row.append(copy,el('span',`${Number(item.evidenceUnits.toFixed(3))} evidence ${item.evidenceUnits===1?'unit':'units'}`,'development-evidence-units'));list.append(row);
    }
    for(const item of profile.specializations||[]){
      const row=el('li'),copy=el('div',undefined,'development-specialization-copy');
      copy.append(el('strong',item.title),el('small',item.ready?'Orientation supported':'Evidence candidate',item.ready?'development-supported':'development-candidate'));
      row.append(copy,el('span',`${item.count} claims`,'development-evidence-units'));list.append(row);
    }
    this.specializations.append(list);
    const details=el('details',undefined,'development-evidence-details'),summary=el('summary','Evidence details');details.append(summary);details.open=wasOpen;
    if(profile.ignoredEvidence)details.append(el('p',`${profile.ignoredEvidence} duplicate, malformed, historical or no-longer-matching evidence records excluded; no progress guessed.`,'development-muted'));
    details.append(el('p',`One distinct claim contributes at most one unit, attributed once to its canonical domain, with controlled structured subtopics. ${profile.evidence.length} retained claim evidence records; ${profile.unassigned} unassigned. Repeated claims and reinforcement add no units. These are knowledge-evidence units, not skill levels or intelligence.`,'development-muted'));
    for(const domain of profile.domains||[])details.append(el('p',`${domain.title}: ${domain.reason}${domain.ready?'':'. More evidence required.'}`,'development-muted'));
    const reasons=[...new Set(profile.evidence.filter(item=>!item.pathwayId).map(item=>item.attribution?.reason).filter(Boolean))];for(const reason of reasons)details.append(el('p',`Unassigned: ${reason}.`,'development-muted'));
    for(const item of profile.specializations||[])details.append(el('p',`${item.title}: ${item.count} distinct claims · ${item.topics} subtopics · ${item.relationships} recorded relationships · ${item.ready?'orientation supported':'more evidence needed'}`,'development-muted'));
    if(profile.unrecorded||profile.contested)details.append(el('p',`${profile.unrecorded} current claims have no matching recorded learning event; ${profile.contested} contested claims are excluded from supported orientations.`,'development-muted'));
    details.append(el('p',profile.lastUpdate===null?'No meaningful pathway evidence update recorded.':`Last recorded evidence: ${new Date(profile.lastUpdate).toLocaleString()}`,'development-muted'));
    this.specializations.append(details);
  }
  destroy(){this.root.replaceChildren();}
}
