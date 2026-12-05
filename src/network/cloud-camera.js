// View-only camera transform. Default pose exactly matches the original projection.
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
export const defaultCloudCamera=()=>({yaw:0,pitch:0,zoom:1});
export function moveCloudCamera(camera,{dx=0,dy=0,scale=1}={}){
  return {yaw:((camera.yaw+dx*.008+Math.PI)%(Math.PI*2)+Math.PI*2)%(Math.PI*2)-Math.PI,
    pitch:clamp(camera.pitch+dy*.006,-.7,.7),
    zoom:clamp(camera.zoom*scale,.55,2.4)};
}
export function cloudRotation(camera){
  return [Math.cos(camera.yaw),Math.sin(camera.yaw),Math.cos(camera.pitch),Math.sin(camera.pitch)];
}
export function projectCloudPoint(u,height,z,w,h,rotation,zoom=1){
  const [cy,sy,cp,sp]=rotation;
  const x=u-.5,depth=z-.5,y=(height-.35)*.57;
  const rx=cy*x-sy*depth,rz=sy*x+cy*depth;
  const rh=(cp*y-sp*rz)/.57+.35;
  const rd=sp*y+cp*rz+.5;
  const s=1/Math.max(.45,1+1.7*rd);
  const px=w*.5+rx*w*.96*s;
  const py=h*.90-(1-s)/(1-1/2.7)*h*.66-rh*h*.57*s;
  return [w*.5+(px-w*.5)*zoom,h*.5+(py-h*.5)*zoom];
}
