import { acquireWebGL, releaseWebGL } from '../renderer/shared-webgl.js';
import { BrainIdentities, brainSeed, brainBounds } from '../network/brain-identity.js';
import { SceneInteraction } from "../renderer/scene-interaction.js";
import { NEURAL_SEED_MORPHOLOGY, seededValue } from "../renderer/neural-morphology.js";
import { BUDGET, generateStage, Morphology, smooth } from "./evolution-model.js";
import { previewFraming, morphologyRadius } from '../renderer/scene-framing.js';

const COLORS = [0x9bd5c5, 0x7daebe, 0xb7c9de, 0x9abfcb, 0xc0b3d2, 0x9bd1ba];
export const REMOTE_SCALE = .32;
export const REMOTE_CENTERS = [[-3.05, .45, 0], [2.85, 1.15, -.4], [2.65, -1.4, .2]];
export function remoteCentersForCount(count){
  const n=Math.max(0,Math.min(BUDGET.liveRemoteBrains,count));
  if(n<=3)return REMOTE_CENTERS.slice(0,n).map(p=>[...p]);
  const radius=Math.max(3.2,1.08/Math.sin(Math.PI/n));
  return Array.from({length:n},(_,i)=>{const a=Math.PI/2+2*Math.PI*i/n;return [radius*Math.cos(a),radius*Math.sin(a),.16*Math.sin(a*2)];});
}
const FULL_SEGMENTS = BUDGET.edges * BUDGET.curveSteps + BUDGET.neurons * 18 + 1024;
// During a trip the outgoing center and one incoming full-detail brain coexist.
const MAX_SEGMENTS = FULL_SEGMENTS * 2 + BUDGET.liveRemoteBrains * BUDGET.remoteSegments;
export function networkZoomFit(fit,zoom,maxZoom=1.48){
  const progress=maxZoom>1?smooth((zoom-1)/(maxZoom-1)):1;
  return fit+(1-fit)*progress;
}
const MAX_NODES = BUDGET.neurons + BUDGET.liveRemoteBrains * BUDGET.remoteNeurons;

function curve(out, offset, ax, ay, az, bx, by, bz, t, bend) {
  const arc = 4 * t * (1 - t);
  out[offset] = ax + (bx - ax) * t;
  out[offset + 1] = ay + (by - ay) * t + arc * bend;
  out[offset + 2] = az + (bz - az) * t + arc * bend * .5;
}

// Bounded shared render buffers: both backends display the same morphology and protocol.
export class RenderBuffers {
  positions = new Float32Array(MAX_NODES * 3);
  radii = new Float32Array(MAX_NODES);
  regions = new Uint8Array(MAX_NODES);
  lines = new Float32Array(MAX_SEGMENTS * 6);
  networkLines = new Float32Array(BUDGET.liveRemoteBrains * 32 * 6);
  pulses = new Float32Array(BUDGET.impulses * 3);
  pulseCount = 0; segmentCount = 0; networkCount = 0;
  identities=new BrainIdentities();
  remote=REMOTE_CENTERS.map(center=>({center}));
  focusedId=null;
  detailed=new Map();
  prepareDetailed(id){
    let detail=this.detailed.get(id);if(detail)return detail;
    const seed=brainSeed(id),target=generateStage(7,seed),positions=new Float32Array(target.nodes.flatMap(n=>n.position)),radii=new Float32Array(target.nodes.map(n=>n.radius));
    const morph={target,positions,radii,count:target.nodes.length,stage:7,progress:1};
    detail=this.snapshotMorph(morph,seed);detail.morph=morph;
    if(this.detailed.size>=4)this.detailed.delete(this.detailed.keys().next().value);
    this.detailed.set(id,detail);return detail;
  }
  snapshotMorph(morph,seed=17){
    const scratch=new RenderBuffers();scratch.rebuild(morph);
    const positions=morph.positions.slice(),radii=morph.radii.slice(),regions=scratch.regions.slice(0,morph.count),lines=scratch.lines.slice(0,scratch.segmentCount*6);
    return {seed,positions,radii,regions,lines,edges:morph.target.edges,bounds:brainBounds(positions),morph};
  }
  prepareHome(id,morph){
    this.ownerId=id;this.homeDetail=this.snapshotMorph(morph);
    // Keep the same home topology in the satellite view, with bounded fibers.
    const full=this.homeDetail;this.homeSatellite={...full,lines:full.lines.slice(Math.max(0,full.lines.length-BUDGET.remoteSegments*6))};
  }
  satellite(id){return id===this.ownerId&&this.homeSatellite?this.homeSatellite:this.identities.get(id);}
  setRemoteLayout(count){
    const n=Math.max(BUDGET.remoteBrains,Math.min(BUDGET.liveRemoteBrains,count));
    if(this.remote.length===n)return;
    this.remote=remoteCentersForCount(n).map(center=>({center}));
    this.radii.fill(0,BUDGET.neurons);
  }
  scratch = new Float32Array(6);

  rebuild(morph) {
    this.renderedFocus=null;
    this.positions.set(morph.positions); this.radii.set(morph.radii);
    this.segmentCount = 0;
    const nodes = morph.target.nodes;
    for (let i = 0; i < morph.count; i++) {
      this.regions[i] = nodes[i]?.region || 0;
      const x = this.positions[i * 3], y = this.positions[i * 3 + 1], z = this.positions[i * 3 + 2];
      const length = this.radii[i] * (3 + morph.stage * .17);
      for (let branch = 0; branch < NEURAL_SEED_MORPHOLOGY.primaryDendrites; branch++) {
        const angle = branch / 6 * Math.PI * 2 + seededValue(i * 31 + branch);
        const dx = Math.cos(angle) * length, dy = Math.sin(angle) * length, dz = (seededValue(i + branch * 7) - .5) * length;
        this.segment(x, y, z, x + dx, y + dy, z + dz);
        if (morph.stage >= 3) {
          this.segment(x + dx * .6, y + dy * .6, z + dz * .6, x + dx - dy * .35, y + dy + dx * .35, z + dz);
          if (morph.stage >= 5) this.segment(x + dx * .75, y + dy * .75, z + dz * .75, x + dx + dy * .25, y + dy - dx * .25, z + dz * 1.3);
        }
      }
    }
    for (const contour of morph.target.contours || []) {
      const growth = smooth(morph.progress);
      for (let i = 1; i < contour.length; i++) {
        const a = contour[i - 1], b = contour[i];
        this.segment(a[0], a[1], a[2], a[0] + (b[0] - a[0]) * growth, a[1] + (b[1] - a[1]) * growth, a[2] + (b[2] - a[2]) * growth);
      }
    }
    for (const [a, b] of morph.target.edges) {
      const k = a * 3, j = b * 3;
      const grow = morph.progress === 1 ? 1 : smooth(morph.progress * 1.8 - .3);
      this.path(this.positions[k], this.positions[k + 1], this.positions[k + 2], this.positions[j], this.positions[j + 1], this.positions[j + 2], .13 + (a % 4) * .055, grow);
    }
  }
  segment(ax, ay, az, bx, by, bz) {
    if(this.segmentCount>=MAX_SEGMENTS)return;
    const k = this.segmentCount++ * 6;
    this.lines[k] = ax; this.lines[k + 1] = ay; this.lines[k + 2] = az; this.lines[k + 3] = bx; this.lines[k + 4] = by; this.lines[k + 5] = bz;
  }
  path(ax, ay, az, bx, by, bz, bend, grow = 1) {
    for (let j = 0; j < BUDGET.curveSteps; j++) {
      curve(this.scratch, 0, ax, ay, az, bx, by, bz, j / BUDGET.curveSteps * grow, bend);
      curve(this.scratch, 3, ax, ay, az, bx, by, bz, (j + 1) / BUDGET.curveSteps * grow, bend);
      this.segment(...this.scratch);
    }
  }
  writeBrain(brain,start,center,scale,visibility,elapsed,reduced,detail=null,mix=0,staticRadius=false){
    for(let i=0;i<brain.radii.length;i++){
      const k=(start+i)*3,j=i*3;
      for(let axis=0;axis<3;axis++)this.positions[k+axis]=center[axis]+brain.positions[j+axis]*scale;
      const breath=reduced||staticRadius?1:1+.04*(1-mix)*Math.sin(elapsed+i+brain.seed%100);
      this.radii[start+i]=brain.radii[i]*scale*visibility*breath;this.regions[start+i]=brain.regions[i];
    }
    if(detail){this.writeLines(brain,center,scale,visibility*(1-mix));this.writeLines(detail,center,scale,visibility*mix);}
    else this.writeLines(brain,center,scale,visibility);
  }
  writeLines(brain,center,scale,visibility){
    if(!visibility)return;
    const lines=brain.lines;
    for(let k=0;k<lines.length;k+=6)this.segment(center[0]+lines[k]*scale,center[1]+lines[k+1]*scale,center[2]+lines[k+2]*scale,
      center[0]+(lines[k]+(lines[k+3]-lines[k])*visibility)*scale,center[1]+(lines[k+1]+(lines[k+4]-lines[k+1])*visibility)*scale,center[2]+(lines[k+2]+(lines[k+5]-lines[k+2])*visibility)*scale);
  }
  animate(morph, network, elapsed, reduced, hideCenter = false) {
    this.pulseCount=0;this.networkCount=0;this.setRemoteLayout(network.peers.length);
    const fullFocus=network.liveMode&&this.focusedId;
    const focused=this.focusedId&&!fullFocus?this.identities.get(this.focusedId):null;
    if(fullFocus){
      // A visited identity uses the full Stage 7 morphology, not the small peer LOD.
      // Build once per perspective, using only the public identity as seed.
      if(this.renderedFocus!==fullFocus){
        const detail=this.preparedFocus?.id===fullFocus?this.preparedFocus.detail:this.prepareDetailed(fullFocus);
        this.focusedDetail=detail;this.focusedMorph=detail.morph;
        this.positions.set(detail.positions);this.radii.set(detail.radii);this.regions.set(detail.regions);
        this.lines.set(detail.lines);this.segmentCount=detail.lines.length/6;this.focusedSegments=this.segmentCount;this.renderedFocus=fullFocus;
      }else this.segmentCount=this.focusedSegments;
    }else if(focused){this.segmentCount=0;this.radii.fill(0,0,BUDGET.neurons);this.writeBrain(focused,0,[0,0,0],1,1,elapsed,reduced);}
    if(hideCenter&&!focused&&!fullFocus){this.segmentCount=0;this.radii.fill(0,0,BUDGET.neurons);}
    const travel=network.liveMode?this.travel:null,centerFade=travel?1-smooth(travel.progress/.85):1;
    if(travel&&travel.center){this.segmentCount=0;this.writeBrain(travel.center,0,[0,0,0],1,centerFade,elapsed,reduced,null,0,true);}
    else if(this.centerReveal!==undefined&&this.homeDetail){
      this.segmentCount=0;this.writeBrain(this.homeDetail,0,[0,0,0],1,smooth(this.centerReveal),elapsed,reduced,null,0,true);
      if(this.centerReveal===1)this.centerReveal=undefined;
    }
    const edges=fullFocus?this.focusedMorph.target.edges:focused?focused.edges:morph.target.edges;
    if(centerFade>.25&&!focused&&!reduced&&(!hideCenter||fullFocus)&&edges.length)for(let i=0;i<Math.min(24,morph.stage*3);i++){
      const [a,b,bend]=edges[(Math.floor(elapsed/3)*13+i*17)%edges.length],k=a*3,j=b*3;
      curve(this.pulses,this.pulseCount++*3,this.positions[k],this.positions[k+1],this.positions[k+2],this.positions[j],this.positions[j+1],this.positions[j+2],(elapsed/3+i/7)%1,bend??(.13+(a%4)*.055));
    }
    this.remote.forEach(({center},index)=>{
      const peer=network.peers[index],selected=Boolean(travel&&peer?.id===travel.id),reveal=travel?(selected?1:centerFade):(this.peerReveal??1),visibility=morph.stage===7&&peer?.stage===7?peer.visibility*network.fade*reveal:0,start=BUDGET.neurons+index*BUDGET.remoteNeurons;
      if(!peer?.id||!visibility){this.radii.fill(0,start,start+BUDGET.remoteNeurons);return;}
      const mix=selected?smooth(travel.progress):0,detail=selected?travel.detail:null;
      this.writeBrain(this.satellite(peer.id),start,center,REMOTE_SCALE,visibility,elapsed,reduced,detail,mix);
      if(detail&&mix>.4&&!reduced){for(let i=0;i<Math.min(21,detail.edges.length)&&this.pulseCount<BUDGET.impulses;i++){
        const [a,b]=detail.edges[(Math.floor(elapsed/3)*13+i*17)%detail.edges.length],k=(start+a)*3,j=(start+b)*3;
        curve(this.pulses,this.pulseCount++*3,this.positions[k],this.positions[k+1],this.positions[k+2],this.positions[j],this.positions[j+1],this.positions[j+2],(elapsed/3+i/7)%1,(.13+(a%4)*.055)*REMOTE_SCALE);
      }}
      if(!reduced&&(peer.reaction>0||peer.localReaction>0)&&this.pulseCount<BUDGET.impulses){const k=this.pulseCount++*3;this.pulses.set(peer.localReaction>0?[0,0,0]:center,k);}
      const length=peer.link*network.fade*(travel?centerFade:reveal);
      for(let s=0;s<32&&length>0;s++){const k=this.networkCount++*6;curve(this.networkLines,k,0,0,0,...center,s/32*length,.7);curve(this.networkLines,k+3,0,0,0,...center,(s+1)/32*length,.7);}
      if(!reduced&&length>.2)for(const progress of [peer.outgoing,peer.incoming])if(progress>=0&&this.pulseCount<BUDGET.impulses)curve(this.pulses,this.pulseCount++*3,0,0,0,...center,progress,.7);
    });
  }

}

export class EvolutionScene {
  constructor({ three = null, interaction = new SceneInteraction(), reduced = false, provider = generateStage, fitDashboard = false, originalFraming = false, shareContext = false, allowZoomOverflow = false } = {}) {
    this.shareContext=shareContext;this.allowZoomOverflow=allowZoomOverflow;
    this.focus=[0,0,0];this.focusScale=1;
    this.fitDashboard = fitDashboard; this.three = three; this.interaction = interaction; this.reduced = reduced;
    this.useSharedFraming = fitDashboard && !originalFraming;
    this.morph = new Morphology(17, provider); this.buffers = new RenderBuffers(); this.centralSegments = 0;
    // One envelope covers all seven stages, avoiding camera jumps during morphs.
    this.framingRadius = Math.max(...Array.from({length:7},(_,i)=>morphologyRadius(provider(i+1))));
  }
  mount(host) {
    this.host = host;
    if (this.three) this.mountThree();
    else { this.canvas = document.createElement('canvas'); this.context = this.canvas.getContext('2d'); if (!this.context) throw new Error('Canvas unavailable'); host.append(this.canvas); }
    this.canvas.dataset.previewBackend = this.three ? 'three' : 'canvas';
    this.canvas.setAttribute('aria-hidden', 'true'); this.buffers.rebuild(this.morph); this.centralSegments = this.buffers.segmentCount;
  }
  mountThree() {
    const T = this.three;
    this.renderer = this.shareContext?acquireWebGL(T):new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75)); this.canvas = this.renderer.domElement; this.host.append(this.canvas);
    this.scene = new T.Scene(); this.root = new T.Group(); this.scene.add(this.root);
    this.camera = this.useSharedFraming ? new T.OrthographicCamera(-1,1,1,-1,.1,40) : new T.PerspectiveCamera(36, 1, .1, 40); this.camera.position.z = 9;
    this.scene.add(new T.AmbientLight(0xd5eee8, 2)); const light = new T.DirectionalLight(0xffffff, 2.5); light.position.set(-2, 3, 5); this.scene.add(light);
    this.soma = new T.InstancedMesh(new T.IcosahedronGeometry(1, 1), new T.MeshStandardMaterial({ color: 0xffffff, roughness: .38, metalness: .1, emissive: 0x29423c, emissiveIntensity: .5 }), MAX_NODES);
    this.soma.instanceMatrix.setUsage(T.DynamicDrawUsage); this.soma.frustumCulled = false; this.root.add(this.soma);
    this.matrix = new T.Object3D(); this.color = new T.Color();
    this.fibers = this.lineObject(this.buffers.lines, 0x8fc9bb, .26);
    this.links = this.lineObject(this.buffers.networkLines, 0x91c7df, .7);
    const geometry = new T.BufferGeometry(); geometry.setAttribute('position', new T.BufferAttribute(this.buffers.pulses, 3).setUsage(T.DynamicDrawUsage));
    this.pulses = new T.Points(geometry, new T.PointsMaterial({ color: 0xe1fff4, size: .075, transparent: true, opacity: .9, depthWrite: false })); this.pulses.frustumCulled = false; this.root.add(this.pulses);
    this.discovery = new T.Mesh(new T.RingGeometry(.98, 1, 80), new T.MeshBasicMaterial({ color: 0x8ccbbd, transparent: true, opacity: 0, side: T.DoubleSide, depthWrite: false })); this.root.add(this.discovery);
  }
  lineObject(array, color, opacity) {
    const T = this.three, geometry = new T.BufferGeometry(); geometry.setAttribute('position', new T.BufferAttribute(array, 3).setUsage(T.DynamicDrawUsage));
    const object = new T.LineSegments(geometry, new T.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false })); object.frustumCulled = false; this.root.add(object); return object;
  }
  setCanonicalNetwork(network, projection, animateGrowth = false) {
    const previous = new Set((this.canonicalNetwork?.synapses || []).map(edge=>edge.id));
    const signature = JSON.stringify([network.nodes.map(node=>node.id),network.synapses.map(edge=>[edge.id,edge.from,edge.to])]);
    this.canonicalNetwork=network;this.canonicalProjection=projection;
    if(signature!==this.canonicalSignature){
      this.canonicalSignature=signature;
      this.canonicalIndices=new Map(network.nodes.map((node,i)=>[node.id,i]));
      this.canonicalPositions=new Float32Array(network.nodes.length*3);
      this.canonicalLines=new Float32Array(network.synapses.length*6);
      if(this.three){
        const T=this.three;
        for(const object of [this.canonicalCores,this.canonicalFibers])if(object){this.root.remove(object);object.geometry.dispose();object.material.dispose();}
        const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.BufferAttribute(this.canonicalPositions,3).setUsage(T.DynamicDrawUsage));
        geometry.setAttribute('color',new T.BufferAttribute(new Float32Array(network.nodes.length*3),3).setUsage(T.DynamicDrawUsage));
        this.canonicalCores=new T.Points(geometry,new T.PointsMaterial({size:.065,vertexColors:true,transparent:true,opacity:.95,depthTest:false,depthWrite:false}));
        this.canonicalCores.frustumCulled=false;this.canonicalCores.renderOrder=2;this.root.add(this.canonicalCores);
        this.canonicalFibers=this.lineObject(this.canonicalLines,0xcbe8e1,.65);this.canonicalFibers.renderOrder=1;
      }
      const added=network.synapses.find(edge=>!previous.has(edge.id));
      if(animateGrowth&&added)this.signalCanonical({source:added.from,destination:added.to,synapse:added.id,outcome:'MEMORY_FORMATION'});
    }
    this.canonicalDirty=true;this.updateCanonicalBuffers();
  }
  updateCanonicalBuffers() {
    if(!this.canonicalNetwork)return;
    if(!this.canonicalDirty&&this.morph.progress===1)return;
    this.canonicalDirty=this.morph.progress<1;this.canonicalUpload=true;
    const indices=this.canonicalIndices;
    this.canonicalProjection.forEach((node,i)=>{
      const position=node.visualIndex===null?node.position:this.morph.positions.subarray(node.visualIndex*3,node.visualIndex*3+3);
      this.canonicalPositions.set(position,i*3);
    });
    this.canonicalNetwork.synapses.forEach((edge,i)=>{
      this.canonicalLines.set(this.canonicalPositions.subarray(indices.get(edge.from)*3,indices.get(edge.from)*3+3),i*6);
      this.canonicalLines.set(this.canonicalPositions.subarray(indices.get(edge.to)*3,indices.get(edge.to)*3+3),i*6+3);
    });
  }
  signalCanonical(route){
    if(!this.canonicalNetwork?.synapses.some(edge=>edge.id===route.synapse))return;
    this.canonicalSignal={...route,startedAt:performance.now()/1000};
  }
  canonicalVisible(){return Boolean(this.canonicalNetwork)&&!this.buffers.focusedId&&!this.buffers.travel&&this.focusScale===1;}
  canonicalPoint(index,out){
    if(this.three){const v=new this.three.Vector3().fromArray(this.canonicalPositions,index*3).applyMatrix4(this.root.matrixWorld).project(this.camera);out[0]=(v.x+1)*this.width/2;out[1]=(1-v.y)*this.height/2;return v.z>=-1&&v.z<=1;}
    this.project(this.canonicalPositions,index*3,out);return true;
  }
  pickCanonicalElement(event){
    if(!event||!this.canonicalVisible()||!this.width||!this.height)return null;
    const rect=this.canvas.getBoundingClientRect(),x=(event.clientX-rect.left)*this.width/rect.width,y=(event.clientY-rect.top)*this.height/rect.height;
    const projected=new Map();let best=null,distance=13;
    this.canonicalNetwork.nodes.forEach((node,i)=>{
      const p=new Float32Array(2);if(!this.canonicalPoint(i,p))return;projected.set(node.id,p);
      const d=Math.hypot(x-p[0],y-p[1]);if(d<distance){distance=d;best={type:'neuron',id:node.id};}
    });
    if(best)return best;
    distance=4;
    for(const edge of this.canonicalNetwork.synapses){
      const a=projected.get(edge.from),b=projected.get(edge.to);if(!a||!b)continue;
      const dx=b[0]-a[0],dy=b[1]-a[1],length=dx*dx+dy*dy;if(!length)continue;
      const t=Math.max(0,Math.min(1,((x-a[0])*dx+(y-a[1])*dy)/length));
      const d=Math.hypot(x-a[0]-t*dx,y-a[1]-t*dy);if(d<distance){distance=d;best={type:'synapse',id:edge.id};}
    }
    return best;
  }
  drawCanonicalThree(elapsed){
    if(!this.canonicalCores)return;
    this.canonicalCores.visible=this.canonicalFibers.visible=this.canonicalVisible();
    const colors=this.canonicalCores.geometry.attributes.color;
    this.canonicalNetwork.nodes.forEach((node,i)=>{
      const selected=node.id===this.selectedCanonical||this.canonicalRoute?.neuronIds?.includes(node.id)||this.hoverCanonical?.id===node.id;
      colors.setXYZ(i,selected?1:.72,selected?1:.94,selected?1:.88);
    });
    colors.needsUpdate=true;if(this.canonicalUpload){this.canonicalCores.geometry.attributes.position.needsUpdate=true;this.canonicalFibers.geometry.attributes.position.needsUpdate=true;this.canonicalUpload=false;}
    if(this.canonicalSignal&&this.canonicalVisible()&&!this.reduced){
      const t=(elapsed-this.canonicalSignal.startedAt)/2.4;
      const a=this.canonicalIndices.get(this.canonicalSignal.source),b=this.canonicalIndices.get(this.canonicalSignal.destination);
      if(t>=0&&t<1&&a!==undefined&&b!==undefined&&this.buffers.pulseCount<BUDGET.impulses){
        const offset=this.buffers.pulseCount++*3;
        for(let axis=0;axis<3;axis++)this.buffers.pulses[offset+axis]=this.canonicalPositions[a*3+axis]*(1-t)+this.canonicalPositions[b*3+axis]*t;
      }else if(t>=1)this.canonicalSignal=null;
    }
  }
  drawCanonicalCanvas(elapsed){
    if(!this.canonicalVisible())return;
    const c=this.context,points=new Map();
    this.canonicalNetwork.nodes.forEach((node,i)=>{const p=new Float32Array(2);this.canonicalPoint(i,p);points.set(node.id,p);});
    for(const edge of this.canonicalNetwork.synapses){
      const a=points.get(edge.from),b=points.get(edge.to);if(!a||!b)continue;
      c.strokeStyle=this.selectedCanonicalEdge===edge.id||this.canonicalRoute?.synapseIds?.includes(edge.id)?'#ffffff':'rgba(203,232,225,.65)';c.lineWidth=1;c.beginPath();c.moveTo(...a);c.lineTo(...b);c.stroke();
    }
    for(const [id,p] of points){const selected=id===this.selectedCanonical||this.canonicalRoute?.neuronIds?.includes(id)||this.hoverCanonical?.id===id;c.fillStyle=selected?'#ffffff':'#b8efdf';c.beginPath();c.arc(...p,selected?3.5:2.5,0,Math.PI*2);c.fill();c.strokeStyle='rgba(225,255,249,.65)';c.beginPath();c.arc(...p,selected?6:4.5,0,Math.PI*2);c.stroke();}
    if(this.canonicalSignal&&!this.reduced){
      const t=(elapsed-this.canonicalSignal.startedAt)/2.4,a=points.get(this.canonicalSignal.source),b=points.get(this.canonicalSignal.destination);
      if(t>=0&&t<1&&a&&b){c.fillStyle='#ffffff';c.beginPath();c.arc(a[0]*(1-t)+b[0]*t,a[1]*(1-t)+b[1]*t,3,0,Math.PI*2);c.fill();}else if(t>=1)this.canonicalSignal=null;
    }
  }
  claimRenderer(){
    if(this.three&&this.canvas.parentElement!==this.host){this.host.append(this.canvas);if(this.width&&this.height)this.renderer.setSize(this.width,this.height,false);}
  }
  prepareHome(id){this.buffers.prepareHome(id,this.morph);}
  beginTravel(id){
    const b=this.buffers,detail=id===null?null:id===b.ownerId?b.homeDetail:b.prepareDetailed(id);
    b.travel={id,detail,progress:0,center:b.focusedDetail||b.homeDetail||b.snapshotMorph(this.morph)};
    b.preparedFocus={id,detail};b.peerReveal=1;
  }
  travelProgress(progress){if(this.buffers.travel)this.buffers.travel.progress=progress;}
  endTravel(){
    const b=this.buffers,travel=b.travel;
    if(travel?.id===null&&!this.reduced)b.centerReveal=0;
    b.travel=null;b.preparedFocus=b.focusedId?b.preparedFocus:null;b.peerReveal=this.reduced||travel?.reversing?1:0;this.liveFitOverride=null;
  }
  focusBrain(id){
    if(id)this.buffers.identities.get(id);
    this.buffers.focusedId=id;
    this.buffers.renderedFocus=null;
    if(!id){this.buffers.focusedMorph=null;this.buffers.focusedDetail=null;}
    if(!id){this.buffers.rebuild(this.morph);this.centralSegments=this.buffers.segmentCount;}
  }
  select(stage) { this.morph.select(stage, this.reduced); this.buffers.rebuild(this.morph); this.centralSegments = this.buffers.segmentCount; }
  resize(width, height) {
    if (!width || !height) return; this.width = width; this.height = height;
    if (this.useSharedFraming) this.updateFraming();
    if (this.three) { if(!this.shareContext||this.canvas.parentElement===this.host)this.renderer.setSize(width, height, false); this.camera.aspect = width / height;
      if(this.fitDashboard&&!this.useSharedFraming){
        // Original preview perspective/portrait framing, before Life System 2.0.
        const framing=width<height?Math.min(1,width/height*1.3):1;
        this.camera.position.z=Math.max(9,4.2*framing/(Math.tan(Math.PI/10)*this.camera.aspect));
      }
      this.camera.updateProjectionMatrix(); }
    else { const dpr = Math.min(devicePixelRatio, 1.5); this.canvas.width = width * dpr; this.canvas.height = height * dpr; this.context.setTransform(dpr, 0, 0, dpr, 0, 0); }
  }
  fitForPeers(peers,zoom=this.interaction.zoom){
    if(this.useSharedFraming||!peers.some(p=>p.id&&(p.link??1)>0)||!this.width||!this.height)return 1;
    const centers=remoteCentersForCount(Math.max(BUDGET.remoteBrains,peers.length)),radius=Math.max(2,...centers.filter((_,i)=>peers[i]?.id).map(c=>Math.hypot(...c)+.8));
    const portrait=this.width<this.height?Math.min(1,this.width/this.height*1.3):1;
    let fit;if(this.three){const angle=Math.tan(Math.PI/10)*Math.min(1,this.width/this.height)*.68;fit=Math.min(1,this.camera.position.z*angle/(radius*(1+angle)*portrait));}
    else{const base=Math.min(this.width/7.8,this.height/5.3);fit=Math.min(1,Math.min(this.width*.41,this.height*.33)/(radius*base));}
    return networkZoomFit(fit,zoom,this.interaction.maxZoom);
  }
  render(elapsed, delta, network, appearance) {
    this.liveNetworkMode=Boolean(network.liveMode);
    if(this.buffers.peerReveal!==undefined&&this.buffers.peerReveal<1)this.buffers.peerReveal=this.reduced?1:Math.min(1,this.buffers.peerReveal+delta/.35);
    if(this.buffers.centerReveal!==undefined)this.buffers.centerReveal=this.reduced?1:Math.min(1,this.buffers.centerReveal+delta/.35);
    if (this.morph.progress < 1) { this.morph.tick(delta); this.buffers.rebuild(this.morph); this.centralSegments = this.buffers.segmentCount; }
    this.buffers.segmentCount = this.centralSegments; this.buffers.animate(this.morph, network, elapsed, this.reduced, this.hideCanonicalCenter);
    this.updateCanonicalBuffers();
    if(this.useSharedFraming)this.updateFraming(network);
    this.liveFit=this.liveFitOverride??(network.liveMode?this.fitForPeers(network.peers):1);
    if (this.three) this.renderThree(elapsed, network, appearance); else this.renderCanvas(elapsed, network);
    this.remoteProjectionCache=new Map();this.overlayRect=null;this.renderedPeers=network.peers;this.labelFrame=(this.labelFrame||0)+1;this.labelDelta=delta;
    this.positionLabels();
  }
  renderThree(elapsed, network, appearance) {
    this.claimRenderer();
    const b = this.buffers;
    this.root.rotation.set(this.interaction.rotation.x, this.interaction.rotation.y, 0);
    const framing = this.width < this.height ? Math.min(1, this.width / this.height * 1.3) : 1;
    this.root.scale.setScalar(this.focusScale*(this.useSharedFraming?this.framing.zoom:this.interaction.zoom*framing*(this.liveFit||1)) * (this.reduced ? 1 : 1 + .008 * Math.sin(elapsed)));
    const shift=new this.three.Vector3(...this.focus).applyEuler(this.root.rotation).multiplyScalar(-this.root.scale.x);this.root.position.copy(shift);
    let last=network.peers.length;while(last>0&&!network.peers[last-1]?.id)last--;this.soma.count=BUDGET.neurons+Math.min(last,b.remote.length)*BUDGET.remoteNeurons;
    const regions=this.uploadedRegions||(this.uploadedRegions=new Int16Array(MAX_NODES).fill(-1));let changedColor=false;
    for (let i = 0; i < this.soma.count; i++) {
      this.matrix.position.fromArray(b.positions, i * 3); this.matrix.scale.setScalar(b.radii[i]); this.matrix.updateMatrix(); this.soma.setMatrixAt(i, this.matrix.matrix);
      if(regions[i]!==b.regions[i]){regions[i]=b.regions[i];this.color.setHex(COLORS[b.regions[i]]);this.soma.setColorAt(i,this.color);changedColor=true;}
    }
    this.drawCanonicalThree(elapsed);
    // Upload only live instances/vertices, not the full reserved 16-peer capacity.
    const upload=(attr,count)=>{if(!attr||count<=0)return;attr.clearUpdateRanges?.();attr.addUpdateRange?.(0,count);attr.needsUpdate=true;};
    upload(this.soma.instanceMatrix,this.soma.count*16);if(changedColor)upload(this.soma.instanceColor,this.soma.count*3);
    for (const [object, count] of [[this.fibers, b.segmentCount * 2], [this.links, b.networkCount * 2], [this.pulses, b.pulseCount]]) { object.geometry.setDrawRange(0, count);upload(object.geometry.attributes.position,count*3); }
    this.discovery.visible = network.state === 'DISCOVERING' && !this.reduced;
    this.discovery.scale.setScalar(1 + network.elapsed * 1.6); this.discovery.material.opacity = Math.max(0, .35 - network.elapsed * .16);
    appearance?.drawThree(this.scene,this.renderer);
    this.renderer.render(this.scene, this.camera);
  }
  project(array, k, out, offset = 0) {
    const ry = this.interaction.rotation.y, rx = this.interaction.rotation.x;
    const ax=array[k]-this.focus[0],ay=array[k+1]-this.focus[1],az=array[k+2]-this.focus[2];
    const x = ax * Math.cos(ry) + az * Math.sin(ry), z = -ax * Math.sin(ry) + az * Math.cos(ry);
    const y = ay * Math.cos(rx) - z * Math.sin(rx);
    const scale = this.focusScale*(this.useSharedFraming ? this.framing.unit * this.framing.zoom : Math.min(this.width / 7.8, this.height / 5.3) * this.interaction.zoom*(this.liveFit||1));
    out[offset] = this.width / 2 + x * scale; out[offset + 1] = this.height / 2 - y * scale;
    return scale;
  }
  updateFraming(network) {
    const networkWeight=network ? (network.liveMode?1:smooth(network.elapsed/1.2))*network.fade : 0;
    const remoteRadius=Math.max(4.2,...this.buffers.remote.map(p=>Math.hypot(...p.center)+1.2));
    const radius=this.framingRadius+(remoteRadius-this.framingRadius)*networkWeight;
    this.framing=previewFraming(this.width,this.height,(document.querySelector('#app')?.clientHeight||this.height),radius,this.interaction.zoom,{allowZoomOverflow:this.allowZoomOverflow});
    if(this.three){this.camera.left=-this.width/(2*this.framing.unit);this.camera.right=-this.camera.left;this.camera.top=this.height/(2*this.framing.unit);this.camera.bottom=-this.camera.top;this.camera.updateProjectionMatrix();}
  }
  projected = new Float32Array(4);
  renderCanvas(elapsed, network) {
    const c = this.context, b = this.buffers, p = this.projected;
    c.clearRect(0, 0, this.width, this.height); c.lineWidth = .7;
    for (const [array, count, color] of [[b.lines, b.segmentCount, 'rgba(143,201,187,.34)'], [b.networkLines, b.networkCount, 'rgba(145,199,223,.75)']]) {
      c.strokeStyle = color; c.beginPath();
      for (let i = 0; i < count; i++) { this.project(array, i * 6, p); this.project(array, i * 6 + 3, p, 2); c.moveTo(p[0], p[1]); c.lineTo(p[2], p[3]); } c.stroke();
    }
    for (let i = 0; i < MAX_NODES; i++) if (b.radii[i] > .001) {
      const scale = this.project(b.positions, i * 3, p); c.fillStyle = `#${COLORS[b.regions[i]].toString(16)}`;
      const breath = this.reduced || b.focusedId || i>=BUDGET.neurons ? 1 : 1 + .04 * Math.sin(elapsed + i);
      c.beginPath(); c.arc(p[0], p[1], Math.max(.5, b.radii[i] * scale * breath), 0, Math.PI * 2); c.fill();
      c.strokeStyle = 'rgba(170,225,210,.15)'; c.beginPath(); c.arc(p[0], p[1], b.radii[i] * scale * 1.7, 0, Math.PI * 2); c.stroke();
    }
    c.fillStyle = '#e1fff4'; for (let i = 0; i < b.pulseCount; i++) { this.project(b.pulses, i * 3, p); c.beginPath(); c.arc(p[0], p[1], 2.2, 0, Math.PI * 2); c.fill(); }
    this.drawCanonicalCanvas(elapsed);
    if (network.state === 'DISCOVERING' && !this.reduced) { c.strokeStyle = `rgba(145,199,223,${Math.max(0,.4-network.elapsed*.2)})`; c.beginPath(); c.arc(this.width / 2, this.height / 2, (1 + network.elapsed) * Math.min(this.width, this.height) * .18, 0, Math.PI * 2); c.stroke(); }
  }
  pickCanonical(event) { const hit=this.pickCanonicalElement(event);return hit?.type==='neuron'?hit.id:null; }
  // Project the same remote geometry used for rendering, including camera/root transforms.
  projectCenter(){
    const point=new Float32Array(2);let x,y,visible=true;if(this.three){const v=new this.three.Vector3(0,0,0).applyMatrix4(this.root.matrixWorld).project(this.camera);x=(v.x+1)*this.width/2;y=(1-v.y)*this.height/2;visible=v.z>=-1&&v.z<=1;}else{this.project([0,0,0],0,point);[x,y]=point;}
    return {x,y:y-Math.min(this.height*.19,95),visible};
  }
  projectRemote(index) {
    const cached=this.remoteProjectionCache?.get(index);if(cached)return cached;
    const remote = this.buffers.remote[index], point = new Float32Array(2);
    if(!remote)return {x:0,y:0,centerY:0,radius:0,visible:false};
    const vector=this.three?new this.three.Vector3():null;
    const project = position => {
      if (this.three) {
        const v = vector.fromArray(position).applyMatrix4(this.root.matrixWorld).project(this.camera);
        return { x: (v.x + 1) * this.width / 2, y: (1 - v.y) * this.height / 2, visible: v.z >= -1 && v.z <= 1 };
      }
      this.project(position, 0, point); return { x: point[0], y: point[1], visible: true };
    };
    const center = project(remote.center);
    let top = center.y;
    const id=this.renderedPeers?.[index]?.id;
    if(this.liveNetworkMode&&id){
      // Project eight cached bounding corners rather than all 240 somas.
      const {min,max}=this.buffers.satellite(id).bounds;
      for(const x of [min[0],max[0]])for(const y of [min[1],max[1]])for(const z of [min[2],max[2]])top=Math.min(top,project([remote.center[0]+x*REMOTE_SCALE,remote.center[1]+y*REMOTE_SCALE,remote.center[2]+z*REMOTE_SCALE]).y);
    }else if(!this.liveNetworkMode){for(let i=0;i<BUDGET.remoteNeurons;i++){
      const k=(BUDGET.neurons+index*BUDGET.remoteNeurons+i)*3;top=Math.min(top,project(this.buffers.positions.subarray(k,k+3)).y);
    }}
    const result={x:center.x,y:top-9,centerY:center.y,radius:Math.max(18,center.y-top),visible:center.visible};this.remoteProjectionCache?.set(index,result);return result;
  }
  // CSS size can differ from the logical renderer resolution. Always anchor
  // DOM overlays to the actual painted canvas, not the backing buffer.
  projectToHost(point){const {rect,host}=this.overlayRect||(this.overlayRect={rect:this.canvas.getBoundingClientRect(),host:this.host.getBoundingClientRect()});return {...point,x:rect.left-host.left+point.x*rect.width/this.width,y:rect.top-host.top+point.y*rect.height/this.height};}
  pickPeer(event) {
    const rect=this.canvas.getBoundingClientRect(),x=(event.clientX-rect.left)*this.width/rect.width,y=(event.clientY-rect.top)*this.height/rect.height;
    return this.labelPeers?.find((peer,index)=>{
      if(!peer.connected||peer.visibility<.99||this.buffers.travel||(this.buffers.peerReveal??1)<.9)return false;
      const p=this.projectRemote(index);return p.visible&&Math.hypot(x-p.x,y-p.centerY)<=p.radius;
    })?.id || null;
  }
  updateLabels(peers) {
    const previous=this.labelPeers||[],changed=previous.length!==peers.length||peers.some((peer,i)=>peer.id!==previous[i]?.id||peer.visibility!==previous[i]?.visibility||peer.name!==previous[i]?.name);
    this.labelPeers=peers;this.buffers.setRemoteLayout(peers.length);
    this.labels ||= [];
    while(this.labels.length>this.buffers.remote.length)this.labels.pop().remove();
    while(this.labels.length<this.buffers.remote.length){const index=this.labels.length;
      const label=document.createElement('button');label.type='button';label.className='preview-peer-label';
      label.addEventListener('click',event=>{event.stopPropagation();const peer=this.labelPeers[index];if(peer?.connected)this.onVisit?.(peer.id);});
      label.hidden=true;this.host.append(label);this.labels.push(label);
    }
    this.labels.forEach((label,index)=>{
      const peer=peers[index],text=peer?peer.name+(peer.demo?' · Demo':''):'';
      if(label.peerId!==peer?.id||label.textContent!==text){label.peerId=peer?.id;label.textContent=text;label.measuredWidth=null;label.measuredHeight=null;label.collisionOffset=0;}
      const disabled=!peer?.connected||Boolean(this.interaction.locked);if(label.disabled!==disabled)label.disabled=disabled;
      const aria='Visit '+(peer?.name||'Mindling')+' — Agent Mind, '+BUDGET.remoteNeurons+' visual neurons'+(peer?.demo?', demo network':'');if(label.getAttribute('aria-label')!==aria)label.setAttribute('aria-label',aria);
    });
    this.positionLabels(changed);
  }
  positionLabels(force=false){
    if(!this.labels?.length||!this.renderedPeers||!this.width||!this.height||!force&&this.labelsPositionedFrame===this.labelFrame)return;
    this.labelsPositionedFrame=this.labelFrame;
    const peers=this.labelPeers||[],placed=[];this.labelBounds=new Map();
    const travel=this.buffers.travel,reveal=this.buffers.peerReveal??1;
    const width=this.host.clientWidth,height=this.host.clientHeight,entries=[];
    // Read geometry and dimensions before writing positions to avoid layout thrash.
    this.labels.forEach((label,index)=>{
      const peer=peers[index],matches=peer?.id&&peer.id===this.renderedPeers[index]?.id;
      const opacity=matches?peer.visibility*(travel?(peer.id===travel.id?1-smooth(travel.progress):1-smooth(travel.progress/.85)):reveal):0;
      const anchor=opacity>.01?this.projectToHost(this.projectRemote(index)):null;
      const hidden=!anchor||!anchor.visible||anchor.x<0||anchor.x>width||anchor.y<0||anchor.y>height;
      if(label.hidden!==hidden)label.hidden=hidden;
      if(!hidden)entries.push({label,peer,anchor,opacity});
    });
    for(const entry of entries){const {label}=entry;entry.half=(label.measuredWidth||(label.measuredWidth=label.offsetWidth))/2;entry.height=label.measuredHeight||(label.measuredHeight=label.offsetHeight);}
    for(const {label,peer,anchor,opacity,half,height:labelHeight} of entries){
      const x=Math.max(half,Math.min(width-half,anchor.x)),baseY=Math.max(20,anchor.y);let targetY=baseY;
      for(const other of placed)if(Math.abs(x-other.x)<half+other.half+4&&Math.abs(targetY-other.y)<22)targetY=other.y-22;
      const offset=targetY-baseY,blend=this.reduced||!this.liveNetworkMode?1:1-Math.exp(-Math.max(0,this.labelDelta||.016)*20);
      label.collisionOffset=(label.collisionOffset||0)+(offset-(label.collisionOffset||0))*blend;
      const y=Math.max(labelHeight,baseY+label.collisionOffset);
      placed.push({x,y,half});this.labelBounds.set(peer.id,{x,y,half,top:y-labelHeight});
      const alpha=String(opacity);
      if(this.liveNetworkMode){
        const transform='translate3d('+x.toFixed(2)+'px,'+y.toFixed(2)+'px,0) translate(-50%,-100%)';
        if(label.style.left!=='0px')label.style.left='0px';if(label.style.top!=='0px')label.style.top='0px';
        if(label.style.transform!==transform)label.style.transform=transform;if(label.style.willChange!=='transform, opacity')label.style.willChange='transform, opacity';
      }else{
        const left=Math.round(x)+'px',top=Math.round(y)+'px';if(label.style.left!==left)label.style.left=left;if(label.style.top!==top)label.style.top=top;
        if(label.style.transform)label.style.transform='';if(label.style.willChange)label.style.willChange='';
      }
      if(label.style.opacity!==alpha)label.style.opacity=alpha;
    }
  }
  destroy() {
    if(this.disposed)return;this.disposed=true;
    if (this.scene) { this.scene.traverse(object => { if(object.isInstancedMesh)object.dispose(); object.geometry?.dispose(); if (object.material) object.material.dispose(); }); if(this.shareContext)releaseWebGL(this.renderer);else{this.renderer?.dispose(); this.renderer?.forceContextLoss();} }
    this.buffers.identities.clear();this.buffers.detailed.clear();this.buffers.homeDetail=null;this.buffers.homeSatellite=null;this.buffers.travel=null;
    this.labels?.forEach(label => label.remove()); this.labels = null;
    if(this.canvas?.parentElement===this.host)this.canvas.remove();
  }
}
