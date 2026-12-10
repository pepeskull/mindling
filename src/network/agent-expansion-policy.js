// Signed discovery hints; a hint never substitutes for a peer certificate.
const HEX96=/^[a-f0-9]{96}$/,HEX32=/^[a-f0-9]{32}$/;
export const EXPANSION_GRACE=90000;
export function validExpansion(h){
 return !!h&&Object.keys(h).sort().join(',')==='anchor,degree,slots'&&Number.isInteger(h.degree)&&h.degree>=0&&h.degree<=16&&Number.isInteger(h.slots)&&h.slots>=0&&h.slots<=16&&h.degree+h.slots<=16&&(h.anchor===null||h.anchor&&Object.keys(h.anchor).sort().join(',')==='fingerprint,session'&&typeof h.anchor.fingerprint==='string'&&HEX96.test(h.anchor.fingerprint)&&typeof h.anchor.session==='string'&&HEX32.test(h.anchor.session));
}
export function parseExpansion(s){
 if(s==='')return null;
 if(typeof s!=='string'||s.length>512)throw Error('Invalid expansion hint');
 const h=JSON.parse(s);if(!validExpansion(h)||JSON.stringify({degree:h.degree,slots:h.slots,anchor:h.anchor===null?null:{fingerprint:h.anchor.fingerprint,session:h.anchor.session}})!==s)throw Error('Invalid expansion hint');return h;
}
export const membership=(m)=>({fingerprint:m.fingerprint,session:m.session});
export const sameAnchor=(a,b)=>a&&b&&a.fingerprint===b.fingerprint&&a.session===b.session;
export function chooseAnchor(members,own){
 return [...members].filter(m=>m.fingerprint!==own&&m.expansion?.degree>0&&m.expansion.slots>0).sort((a,b)=>b.expansion.degree-a.expansion.degree||a.fingerprint.localeCompare(b.fingerprint))[0]||null;
}
// At cold start (no established hints) retain the proven full bootstrap.
// In a live mesh, a newcomer chooses ONE anchor for the grace interval.
export function expansionDecision({own,connected,anchor,anchorAt=0,member,seenAt=0,now=Date.now(),route=false}){
 if(route)return 'mesh';
 if(anchor&&now-anchorAt<EXPANSION_GRACE&&!sameAnchor(anchor,member))return 'defer';
 if(member.expansion&&now-seenAt<EXPANSION_GRACE){
  if(member.expansion.anchor)return sameAnchor(member.expansion.anchor,own)?'mail':'defer';
  if(connected>0&&member.expansion.degree===0)return 'await-anchor';
 }
 return 'mail';
}
