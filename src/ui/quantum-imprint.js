// The single visual fingerprint generator used by Identity, Passport and Network.
export function drawQuantumImprint(svg,fingerprint){
 svg.replaceChildren();if(typeof fingerprint!=='string'||! /^[a-f0-9]{96}$/i.test(fingerprint))return false;
 for(let i=0;i<16;i++){const n=parseInt(fingerprint.slice(i*6,i*6+6),16),c=document.createElementNS('http://www.w3.org/2000/svg','circle');for(const [k,val] of Object.entries({cx:60,cy:60,r:8+i*3,fill:'none',stroke:'currentColor','stroke-width':1+n%2,'stroke-opacity':.3+(n%50)/100,'stroke-dasharray':(2+n%17)+' '+(3+(n>>5)%13),transform:'rotate('+(n%360)+' 60 60)'}))c.setAttribute(k,val);svg.append(c);}return true;
}
export function quantumImprint(fingerprint){
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 120 120');svg.setAttribute('aria-hidden','true');svg.classList.add('agent-discovery-imprint');drawQuantumImprint(svg,fingerprint);return svg;
}
