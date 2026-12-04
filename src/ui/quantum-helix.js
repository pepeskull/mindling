// Particle geometry and shader concept adapted from Yoichi Kobayashi's
// sketch-threejs DNA (MIT); see third_party/ykob-dna-LICENSE.txt.
import { QuantumHelix as CanvasFallback } from './quantum-helix-fallback.js';
const vertex = `
attribute vec3 position;
attribute float radian, radius, delay;
uniform float time, aspect, scale, tint, failure, pulse;
varying vec3 vColor;
void main(){
  float wobble=sin(time*4.0+delay);
  vec3 p=position+vec3(wobble,sin(radian+time*.4)*(radius+wobble),cos(radian+time*.4)*(radius+wobble));
  // Original longitudinal helix, rotated upright and viewed obliquely.
  float x=p.y*.94+p.z*.34;
  float y=p.x*.98+p.z*.18;
  float z=p.z*.94-p.y*.34;
  float depth=1.0/(1.0-z/210.0);
  gl_Position=vec4(x*scale*depth/aspect,y*scale*depth,0.0,1.0);
  gl_PointSize=clamp(3.2*depth,1.0,8.0);
  vec3 original=vec3(.8-delay*.1,.6,.6);
  float wave=exp(-pow((p.x/300.0+.5-pulse)*9.0,2.0));
  vColor=mix(original,vec3(.24,.95,.48),clamp(tint+wave*.65*step(0.0,pulse),0.0,1.0));
  vColor=mix(vColor,vec3(1.0,.22,.25),failure);
}`;
const fragment = `
precision mediump float;
varying vec3 vColor;
void main(){
  float r=length(gl_PointCoord*2.0-1.0);
  float a=1.0-smoothstep(.5,.7,r);
  float b=smoothstep(.8,1.0,r)*(1.0-smoothstep(1.0,1.2,r));
  gl_FragColor=vec4(vColor,(a+b)*.5);
}`;
function geometry(){
  const data=new Float32Array(12000*6);
  const put=(i,x,r,a,spread)=>{
    const random=Math.random(), jitter=()=> (Math.random()*2-1)*random*spread;
    data.set([x+jitter(),jitter(),jitter(),a,r,Math.random()*Math.PI*2],i*6);
  };
  for(let i=0;i<6000;i++) put(i,(i/6000*2-1)*150,18,(i/6000*5+i%2)*Math.PI,6);
  for(let j=0;j<60;j++) for(let k=0;k<100;k++) put(6000+j*100+k,(j/60*2-1)*150,(k/100*2-1)*18,j/60*5*Math.PI,1);
  return data;
}
export class QuantumHelix {
  constructor(canvas,signal){
    this.canvas=canvas; this.signal=signal; this.time=0; this.state='idle'; this.tint=0; this.failure=0; this.pulse=-1; this.frame=null;
    this.motion=matchMedia('(prefers-reduced-motion: reduce)');
    const gl=canvas.getContext('webgl',{alpha:true,antialias:true,premultipliedAlpha:false});
    if(!gl){this.fallback=new CanvasFallback(canvas,signal);return;}
    this.gl=gl;
    this.init();
    this.observer=new ResizeObserver(()=>this.resize());
    this.motion.addEventListener('change',()=>this.sync(),{signal});
    document.addEventListener('visibilitychange',()=>this.sync(),{signal});
    canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();this.lost=true;this.sync();},{signal});
    canvas.addEventListener('webglcontextrestored',()=>{this.lost=false;this.init();this.resize();},{signal});
    signal.addEventListener('abort',()=>{this.setVisible(false);gl.deleteBuffer(this.buffer);gl.deleteProgram(this.program);},{once:true});
    canvas.dataset.motion='paused';canvas.dataset.phase='idle';
  }
  init(){
    const g=this.gl;
    const compile=(type,source)=>{const s=g.createShader(type);g.shaderSource(s,source);g.compileShader(s);if(!g.getShaderParameter(s,g.COMPILE_STATUS))throw Error(g.getShaderInfoLog(s));return s;};
    const v=compile(g.VERTEX_SHADER,vertex),f=compile(g.FRAGMENT_SHADER,fragment);
    this.program=g.createProgram();g.attachShader(this.program,v);g.attachShader(this.program,f);g.linkProgram(this.program);g.deleteShader(v);g.deleteShader(f);
    if(!g.getProgramParameter(this.program,g.LINK_STATUS))throw Error(g.getProgramInfoLog(this.program));
    g.useProgram(this.program);this.buffer=g.createBuffer();g.bindBuffer(g.ARRAY_BUFFER,this.buffer);g.bufferData(g.ARRAY_BUFFER,geometry(),g.STATIC_DRAW);
    for(const [name,size,offset] of [['position',3,0],['radian',1,12],['radius',1,16],['delay',1,20]]){const a=g.getAttribLocation(this.program,name);g.enableVertexAttribArray(a);g.vertexAttribPointer(a,size,g.FLOAT,false,24,offset);}
    this.uniforms=Object.fromEntries(['time','aspect','scale','tint','failure','pulse'].map(n=>[n,g.getUniformLocation(this.program,n)]));
    g.enable(g.BLEND);g.blendFunc(g.SRC_ALPHA,g.ONE);g.clearColor(0,0,0,0);
  }
  setVisible(v){if(this.fallback)return this.fallback.setVisible(v);this.visible=v;if(v){this.observer.observe(this.canvas);this.resize();}else{this.observer.disconnect();this.sync();}}
  resize(){if(!this.visible||this.lost)return;const {width,height}=this.canvas.getBoundingClientRect();const dpr=Math.min(devicePixelRatio||1,1.75);this.canvas.width=Math.round(width*dpr);this.canvas.height=Math.round(height*dpr);this.gl.viewport(0,0,this.canvas.width,this.canvas.height);this.sync();}
  setState(state,results={}){if(this.fallback)return this.fallback.setState(state,results);this.state=state;this.canvas.dataset.phase=state;this.changed=this.time;if(state==='loading')this.pulse=0;else if(state==='idle'||state==='error')this.pulse=-1;if(state!=='verified')this.setTrustedMatch(false);this.sync();}
  setTrustedMatch(v){if(this.fallback)return this.fallback.setTrustedMatch(v);this.canvas.toggleAttribute('data-trusted-match',Boolean(v&&this.state==='verified'));}
  verificationStep(step){if(this.fallback)return this.fallback.verificationStep(step);this.canvas.dataset.phase=step.phase;if(step.valid===undefined){this.pulse=0;this.sync();}}
  sync(){const ready=this.visible&&!document.hidden&&!this.lost&&this.canvas.width>0&&this.canvas.height>0;if(!ready||this.motion.matches){cancelAnimationFrame(this.frame);this.frame=null;this.last=null;this.canvas.dataset.motion=ready?'still':'paused';if(ready)this.paint(0,true);return;}this.canvas.dataset.motion='running';if(this.frame===null)this.frame=requestAnimationFrame(this.tick);}
  tick=now=>{this.frame=requestAnimationFrame(this.tick);const dt=this.last==null?0:Math.min(.05,(now-this.last)/1000);this.last=now;this.time+=dt;this.paint(dt,false);};
  paint(dt,still){const g=this.gl;const age=this.time-(this.changed??0);const target=this.state==='verified'&&(still||age<2.5)?.85:this.state==='loading'?.15:0;const fail=this.state==='error'&&(still||age<1.5)?.7:0;const ease=still?1:Math.min(1,dt*4);this.tint+=(target-this.tint)*ease;this.failure+=(fail-this.failure)*ease;if(this.pulse>=0&&!still){this.pulse+=dt*.85;if(this.pulse>1.3)this.pulse=-1;}const aspect=this.canvas.width/this.canvas.height;g.clear(g.COLOR_BUFFER_BIT);for(const [n,v] of Object.entries({time:this.time,aspect,scale:Math.min(.0056,aspect*.018),tint:this.tint,failure:this.failure,pulse:still?-1:this.pulse}))g.uniform1f(this.uniforms[n],v);g.drawArrays(g.POINTS,0,12000);}
}
