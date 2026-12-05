// Original DNA scene by Yoichi Kobayashi (MIT). Adapted for a panel lifecycle.
import { QuantumHelix as CanvasFallback } from './quantum-helix-fallback.js';
import { verificationFlow } from './quantum-verification-flow.js';
export class QuantumHelix {
 constructor(canvas,signal){
  this.canvas=canvas;this.signal=signal;this.state='idle';this.tint=0;this.visible=false;this.frame=null;this.motion=matchMedia('(prefers-reduced-motion: reduce)');
  canvas.dataset.motion='paused';canvas.dataset.phase='idle';
  this.ready=this.init().catch(()=>{if(signal.aborted)return; if(!this.renderer){try{this.fallback=new CanvasFallback(canvas,signal);this.fallback.setState(this.state,this.results);this.fallback.setVisible(this.visible);}catch{canvas.dataset.motion='unavailable';}}else{this.dispose();canvas.dataset.motion='unavailable';}});
  signal.addEventListener('abort',()=>this.dispose(),{once:true});
 }
 async init(){
  const [T,{default:DnaHelix},{default:PostEffect}]=await Promise.all([import('https://cdn.jsdelivr.net/npm/three@0.180.0/build/three.module.min.js'),import('./ykob-dna/DnaHelix.js'),import('./ykob-dna/PostEffect.js')]);
  if(this.signal.aborted)return;
  this.renderer=new T.WebGLRenderer({canvas:this.canvas,alpha:true,antialias:true});
  this.renderer.setClearColor(0x000000,0);
  this.scene=new T.Scene();this.camera=new T.PerspectiveCamera();this.camera.aspect=1.5;this.camera.far=1000;
  this.camera.position.set(-110,-75,45);this.camera.lookAt(0,0,0);
  this.spherical=new T.Spherical().setFromVector3(this.camera.position);
  this.dna=new DnaHelix();this.dna.frustumCulled=false;this.scene.add(this.dna);
  this.target=new T.WebGLRenderTarget();this.scenePE=new T.Scene();this.cameraPE=new T.OrthographicCamera(-1,1,1,-1,1,2);
  this.post=new PostEffect(this.target.texture);this.post.createObj();this.post.obj.frustumCulled=false;this.scenePE.add(this.post.obj);
  const c=this.canvas,s=this.signal;
  this.observer=new ResizeObserver(()=>this.resize());
  this.motion.addEventListener('change',()=>this.sync(),{signal:s});document.addEventListener('visibilitychange',()=>this.sync(),{signal:s});
  c.style.touchAction='none';
  c.addEventListener('pointerdown',e=>{if(e.button!==0)return;this.drag={id:e.pointerId,x:e.clientX,y:e.clientY};c.setPointerCapture(e.pointerId);},{signal:s});
  c.addEventListener('pointermove',e=>{if(this.drag?.id!==e.pointerId)return;this.spherical.theta-=(e.clientX-this.drag.x)*.006;this.spherical.phi=Math.max(.08,Math.min(Math.PI-.08,this.spherical.phi+(e.clientY-this.drag.y)*.006));this.drag.x=e.clientX;this.drag.y=e.clientY;this.updateCamera();},{signal:s});
  for(const name of ['pointerup','pointercancel','lostpointercapture'])c.addEventListener(name,()=>{this.drag=null;},{signal:s});
  c.addEventListener('wheel',e=>{e.preventDefault();this.spherical.radius=Math.max(45,Math.min(650,this.spherical.radius*Math.exp(e.deltaY*.001)));this.updateCamera();},{passive:false,signal:s});
  c.addEventListener('webglcontextlost',e=>{e.preventDefault();this.lost=true;this.sync();},{signal:s});c.addEventListener('webglcontextrestored',()=>{this.lost=false;this.resize();},{signal:s});
  this.setVisible(this.visible);
 }
 cameraAction(action){if(!this.spherical||this.lost)throw Error('3D camera unavailable.'); if(action==='reset')this.spherical.setFromVector3(this.camera.position.clone().set(-110,-75,45));else this.spherical.radius=Math.max(45,Math.min(650,this.spherical.radius*(action==='in'?.8:1.25)));this.updateCamera();}
 togglePause(){if(!this.renderer||this.lost)throw Error('3D animation unavailable.');this.paused=!this.paused;this.sync();return this.paused;}
 async capture(){if(!this.renderer||this.lost||!this.visible)throw Error('3D capture unavailable.');this.paint(0,false);const url=this.canvas.toDataURL('image/png');if(url==='data:,')throw Error('Capture unavailable.');const a=document.createElement('a');a.href=url;a.download='mindling-dna.png';a.click();}
 updateCamera(){this.camera.position.setFromSpherical(this.spherical);this.camera.lookAt(0,0,0);this.sync();}
 resize(){if(!this.renderer||!this.visible||this.lost)return;const {width,height}=this.canvas.getBoundingClientRect();const w=Math.round(width),h=Math.round(height);if(!w||!h)return;
  this.camera.setFocalLength(50);this.camera.setViewOffset(1200,800,(w-1200)/-2,(h-800)/-2,w,h);this.camera.updateProjectionMatrix();
  this.renderer.setSize(w,h,false);this.target.setSize(w,h);this.post.resize(w,h);this.sync();
 }
 setVisible(v){this.visible=v;if(this.fallback)return this.fallback.setVisible(v);if(!this.observer)return;if(v){this.observer.observe(this.canvas);this.resize();}else{this.observer.disconnect();this.sync();}}
 setState(state,results={}){if(state==='verified'&&this.state!=='verified')this.flowStarted=performance.now(); if(state!=='verified')this.flowStarted=null;this.state=state;this.results=results;this.canvas.dataset.phase=state;if(this.fallback)return this.fallback.setState(state,results);if(state!=='verified')this.setTrustedMatch(false);this.sync();}
 setTrustedMatch(v){if(this.fallback)return this.fallback.setTrustedMatch(v);this.canvas.toggleAttribute('data-trusted-match',Boolean(v&&this.state==='verified'));}
 verificationStep(step){if(this.fallback)return this.fallback.verificationStep(step);this.canvas.dataset.phase=step.phase;}
 sync(){if(!this.renderer||!this.post)return;const ready=this.visible&&!document.hidden&&!this.lost&&!this.signal.aborted&&this.canvas.width>0&&this.canvas.height>0;if(!ready||this.motion.matches||this.paused){cancelAnimationFrame(this.frame);this.frame=null;this.last=null;this.canvas.dataset.motion=ready?'still':'paused';if(ready)this.paint(0,true);return;}this.canvas.dataset.motion='running';if(this.frame===null)this.frame=requestAnimationFrame(this.tick);}
 tick=now=>{this.frame=requestAnimationFrame(this.tick);const dt=this.last==null?0:Math.min(.05,(now-this.last)/1000);this.last=now;this.paint(dt,false);};
 paint(dt,still){const flow=verificationFlow(this.state==='verified'&&this.flowStarted!=null?(performance.now()-this.flowStarted)/1000:-1,still);this.dna.material.uniforms.flowProgress.value=flow.progress;this.dna.material.uniforms.flowStrength.value=flow.strength;this.dna.material.uniforms.flowPulse.value=flow.pulse;this.post.uniforms.verificationTint.value=0;this.dna.render(dt);this.post.render(dt);this.renderer.setRenderTarget(this.target);this.renderer.render(this.scene,this.camera);this.renderer.setRenderTarget(null);this.renderer.render(this.scenePE,this.cameraPE);}
 dispose(){cancelAnimationFrame(this.frame);this.frame=null;this.observer?.disconnect();this.dna?.geometry.dispose();this.dna?.material.dispose();this.post?.obj.geometry.dispose();this.post?.obj.material.dispose();this.target?.dispose();this.renderer?.dispose();}
}
