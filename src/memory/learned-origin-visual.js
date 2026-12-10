// Presentation only; verified origin does not establish factual truth.
export const isLearned=node=>node?.kind==='memory'&&Boolean(node.raw?.exchangeOrigin);
export function learnedRadius(node,zoom){
 const natural=node.r*zoom;
 return zoom<.35?Math.max(natural,3):Math.max(natural,Math.min(14,7+7*zoom));
}
export function drawLearnedNode(ctx,node,zoom,lit=false){
 const r=learnedRadius(node,zoom),small=r<8;
 ctx.save();ctx.translate(node.x,node.y);ctx.scale(1/zoom,1/zoom);
 const halo=ctx.createRadialGradient(0,0,r*.45,0,0,r*1.95);
 halo.addColorStop(0,'rgba(39,241,199,0)');halo.addColorStop(.48,lit?'rgba(26,230,188,.40)':'rgba(26,230,188,.25)');halo.addColorStop(1,'rgba(26,230,188,0)');
 ctx.fillStyle=halo;ctx.beginPath();ctx.arc(0,0,r*1.95,0,Math.PI*2);ctx.fill();
 const core=ctx.createRadialGradient(0,-r*.25,0,0,0,r);core.addColorStop(0,'#183b36');core.addColorStop(1,'#071715');
 ctx.fillStyle=core;ctx.beginPath();ctx.arc(0,0,r,0,Math.PI*2);ctx.fill();
 ctx.strokeStyle='#37f4cd';ctx.lineWidth=small?1:lit?2.2:1.7;ctx.shadowColor='#19f6c6';ctx.shadowBlur=small?3:lit?14:9;ctx.stroke();
 ctx.shadowBlur=0;ctx.strokeStyle='rgba(69,240,204,.27)';ctx.lineWidth=1;ctx.beginPath();ctx.arc(0,0,r+Math.max(2,r*.3),0,Math.PI*2);ctx.stroke();
 if(!small){
  ctx.rotate(-Math.PI/4);const scale=r/14;ctx.scale(scale,scale);ctx.strokeStyle='#effff9';ctx.lineWidth=1.8;ctx.lineCap='round';ctx.lineJoin='round';
  ctx.beginPath();ctx.moveTo(-2,-3.3);ctx.lineTo(-5.3,-3.3);ctx.arc(-5.3,0,3.3,-Math.PI/2,Math.PI/2,true);ctx.lineTo(-2,3.3);ctx.stroke();
  ctx.beginPath();ctx.moveTo(2,-3.3);ctx.lineTo(5.3,-3.3);ctx.arc(5.3,0,3.3,-Math.PI/2,Math.PI/2);ctx.lineTo(2,3.3);ctx.stroke();
  ctx.beginPath();ctx.moveTo(-4,0);ctx.lineTo(4,0);ctx.stroke();
 }else{ctx.fillStyle='#b9ffeb';ctx.beginPath();ctx.arc(0,0,Math.max(1,r*.25),0,Math.PI*2);ctx.fill();}
 ctx.restore();
}
export function originCardPosition({x,y,r,width,height,cardWidth,cardHeight,bottomInset=66,obstacles=[]}){
 const pad=10,gap=32,bottom=Math.max(pad,height-bottomInset-cardHeight);
 const clamp=(n,lo,hi)=>Math.max(lo,Math.min(Math.max(lo,hi),n));
 if(x<0||y<0||x>width||y>height||width<cardWidth+2*pad||height<cardHeight+bottomInset+pad)return null;
 const choices=[];
 const add=(left,top,side)=>{
  if(left<pad||left+cardWidth>width-pad)return;
  top=clamp(top,pad,bottom);
  if(x+r+4>left&&x-r-4<left+cardWidth&&y+r+4>top&&y-r-4<top+cardHeight)return;
  const overlap=obstacles.reduce((sum,o)=>sum+Math.max(0,Math.min(left+cardWidth,o.right)-Math.max(left,o.left))*Math.max(0,Math.min(top+cardHeight,o.bottom)-Math.max(top,o.top))*(o.weight||1),0);
  choices.push({left,top,side,overlap});
 };
 add(x+r+gap,y-cardHeight*.72,'right');
 add(x-r-gap-cardWidth,y-cardHeight*.72,'left');
 const centered=clamp(x-cardWidth/2,pad,width-cardWidth-pad);
 if(y-r-gap-cardHeight>=pad)add(centered,y-r-gap-cardHeight,'above');
 if(y+r+gap<=bottom)add(centered,y+r+gap,'below');
 choices.sort((a,b)=>a.overlap-b.overlap);
 if(!choices.length)return null;
 const {left,top,side}=choices[0];
 const end=side==='right'?[left,top+cardHeight/2]:side==='left'?[left+cardWidth,top+cardHeight/2]:[clamp(x,left+10,left+cardWidth-10),side==='above'?top+cardHeight:top];
 const dx=end[0]-x,dy=end[1]-y,len=Math.hypot(dx,dy)||1;
 const start=[x+dx/len*r,y+dy/len*r],bend=side==='right'?[end[0]-12,end[1]]:side==='left'?[end[0]+12,end[1]]:[end[0],end[1]+(side==='above'?12:-12)];
 return {left,top,side,path:'M '+start.join(' ')+' L '+bend.join(' ')+' L '+end.join(' ')};
}
export function originEvidenceKey(memory){return JSON.stringify([memory?.content,memory?.exchangeOrigin,memory?.exchangeRelay,memory?.exchangePropagation]);}
export function originStatus(result){
 if(!result)return {tone:'pending',label:'Verifying origin…'};
 if(!result.valid)return {tone:'invalid',label:'Origin verification failed'};
 return result.contentMatches?{tone:'verified',label:'Origin verified'}:{tone:'revised',label:'Origin verified · content revised'};
}
