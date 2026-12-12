"""Real production DOM, Canvas and Explorer controller; injected transport
events isolate presentation from Redis. Crypto/network tests run separately."""
from functools import partial
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[1]
OUT=Path('/tmp/living-network-ui')
OUT.mkdir(exist_ok=True)
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*_): pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(ROOT)))
Thread(target=server.serve_forever,daemon=True).start()
base='http://127.0.0.1:'+str(server.server_port)
SETUP='''async()=>{
 const {MindlingApp}=await import('/src/app/app.js');
 const {EvolutionScene}=await import('/src/preview/evolution-scene.js');
 const {NetworkSimulation}=await import('/src/preview/evolution-model.js');
 const {ExternalView}=await import('/src/network/external-view.js');
 const {SceneInteraction}=await import('/src/renderer/scene-interaction.js');
 const {IntegrationView}=await import('/src/integration/integration-view.js');
 const {LiveNetworkBubbles}=await import('/src/ui/live-network-bubbles.js');
 const {drawQuantumImprint}=await import('/src/ui/quantum-imprint.js');
 const a=window.a=Object.create(MindlingApp.prototype),now=Date.now(),fp=i=>i.toString(16).repeat(96),mid=i=>'ML-0000-0000-000'+i;
 const own={id:mid(1),fingerprint:fp(1)},peers=[2,3,4,5].map(i=>({id:mid(i),fingerprint:fp(i),expiresAt:now+120000,pathways:['Gaming'],shared:['Gaming']}));
 a.liveAgentNetwork=true;a.listeners=new AbortController();a.agentNetworkStatus={context:own,label:'Ready'};
 a.state={mind:{id:own.id,name:'mindling1',stage:7,life:{lifeState:'ALIVE'},memories:[]}};
 a.agentDiscovery={peers,connections:peers,willing:peers.map(p=>p.fingerprint),state:'ready',traffic:[],bubbleTraffic:[],conversations:new Map(),topologyReports:[{sender:fp(2),createdAt:now,expiresAt:now+120000,neighbors:[peers[1],peers[2]]},{sender:fp(3),createdAt:now,expiresAt:now+120000,neighbors:[peers[0],peers[3]]}]};
 a.dashboard={locked:false};a.refreshState=async()=>{};a.primaryView='dashboard';a.motion=matchMedia('(prefers-reduced-motion: reduce)');
 document.querySelector('#app').classList.add('gameplay-mode','dashboard-preview','original-preview-framing');document.querySelector('.dashboard-chrome').classList.remove('is-hidden');
 a.host=document.querySelector('#scene');a.host.innerHTML='<div class="preview-layer preview-growth"></div>';a.host.style.cssText='left:260px!important;top:80px!important;width:calc(100% - 560px)!important;height:calc(100% - 170px)!important;';
 const layer=a.host.querySelector('.preview-growth');a.interaction=new SceneInteraction();a.view=new EvolutionScene({interaction:a.interaction,reduced:true,fitDashboard:true,originalFraming:true});a.view.mount(layer);a.view.select(7);a.view.resize(layer.clientWidth,layer.clientHeight);
 a.timeline={stage:7,network:new NetworkSimulation()};document.querySelector('[data-life-stage]').textContent='Agent Mind';document.querySelector('[data-energy-value]').textContent='32 / 32';document.querySelector('[data-profile-filename]').textContent='mindling1';
 a.external=new ExternalView(a);a.interaction.connect(a.host,{onTap:e=>a.external.tap(e)});
 a.integration=new IntegrationView(document.querySelector('#network-view'));
 a.mountNetworkDetails();a.bubbles=new LiveNetworkBubbles(a);a.renderDiscovery();a.refreshNetwork();
 a.view.render(1,.1,a.timeline.network);a.external.refresh();
 const expected=document.createElementNS('http://www.w3.org/2000/svg','svg');drawQuantumImprint(expected,fp(2));
 window.expectedImprint=expected.innerHTML;window.fp=fp;
 window.step=()=>{a.lastNetworkPaint=0;a.external.tick(.1);a.view.render(1,.1,a.timeline.network);a.refreshNetwork();};
 return true;
}'''
with sync_playwright() as p:
    browser=p.chromium.launch(headless=True,args=['--no-sandbox'])
    context=browser.new_context(viewport={'width':1500,'height':940},reduced_motion='reduce')
    page=context.new_page()
    errors=[]
    page.on('pageerror',lambda e: errors.append(str(e)))
    page.route(base+'/js/bootstrap.js',lambda r:r.fulfill(body='',content_type='application/javascript'))
    page.route('https://**/*',lambda r:r.abort())
    page.goto(base)
    assert page.evaluate(SETUP)
    expect(page.locator('.right-panel')).to_be_visible()
    assert page.evaluate("getComputedStyle(document.querySelector('#dashboard')).opacity==='1'")
    assert page.locator('.right-panel [data-agent-discovery] li[data-connected]').count()==2
    expect(page.locator('.right-panel .network-peer-more')).to_have_text('+2 others')
    assert page.locator('[data-network-details], [data-agent-network-details], [data-agent-conversations], [data-knowledge-history]').count()==0
    assert page.locator('#network-view [data-agent-knowledge] .agent-sharing').count()==1
    assert page.locator('#network-view .integration-panel').count()==1
    assert page.locator('.right-panel .agent-discovery-imprint').first.evaluate('(n)=>n.innerHTML===expectedImprint')
    assert page.locator('.preview-peer-imprint').count()==0
    assert page.evaluate('a.view.buffers.radii.slice(240).filter(r=>r>0).length===4*240')
    assert page.evaluate('''()=>{const p=document.querySelector('.right-panel'),r=p.getBoundingClientRect();return p.scrollHeight<=p.clientHeight+1&&r.bottom<innerHeight-30;}''')
    page.evaluate('''()=>{a.agentDiscovery.bubbleTraffic=[{id:'one',peer:fp(2),direction:'incoming',kind:'Investigation',text:'Learned: Behavior trees',at:Date.now(),until:Date.now()+7500}];step();}''')
    expect(page.locator('.live-neural-bubble')).to_be_visible()
    expect(page.locator('.live-neural-bubble p')).to_have_text('Learned: Behavior trees')
    assert page.evaluate('''()=>{const b=document.querySelector('.live-neural-bubble').getBoundingClientRect(),label=a.view.labels[0].getBoundingClientRect(),host=a.view.host.getBoundingClientRect();return b.left>=host.left&&b.top>=host.top&&b.right<=host.right&&b.bottom<=host.bottom&&(b.bottom<=label.top+2||b.top>=label.bottom-2||b.right<=label.left||b.left>=label.right);}''')
    expect(page.locator('.right-panel .control-hint')).to_be_visible()
    page.evaluate('''()=>{a.agentDiscovery.bubbleTraffic.push({id:'two',peer:fp(3),direction:'incoming',kind:'Memory received',text:'Learned: Input buffering',at:Date.now(),until:Date.now()+45000});step();}''')
    expect(page.locator('.live-neural-bubble p')).to_have_text('Learned: Behavior trees')
    assert page.locator('.live-neural-bubble').count()==1
    page.evaluate('''()=>{for(const b of a.bubbles.items.values())b.readUntil=0;step();a.bubbles.nextMessageAt=0;step();}''')
    expect(page.locator('.live-neural-bubble p')).to_have_text('Learned: Input buffering')
    assert page.locator('.live-neural-bubble').count()==1
    assert page.evaluate('''async()=>{const {newPostQuantumKey,signPostQuantum,verifyPostQuantumAsync,verificationPerformance}=await import('/src/identity/qdna-crypto.js');const key=newPostQuantumKey(),msg=new Uint8Array([1,2,3]);const sig=signPostQuantum(msg,key.secretKey);key.secretKey.fill(0);return await verifyPostQuantumAsync(sig,msg,key.publicKey)&&!await verifyPostQuantumAsync(sig,new Uint8Array([1,2,4]),key.publicKey)&&verificationPerformance().workerChecks>=2;}''')
    assert page.evaluate('''async()=>{const {newPostQuantumKey,sealPostQuantumKey,signSealedPostQuantum,verifyPostQuantumAsync,signingPerformance,base64url}=await import('/src/identity/qdna-crypto.js');const key=newPostQuantumKey(),msg=new Uint8Array([9,8,7]),manifest={mindlingId:'ML-0000-0000-0001',classicalFingerprint:'a'.repeat(64),qdnaFingerprint:'b'.repeat(96),keys:{postQuantum:base64url(key.publicKey)}};const envelope=await sealPostQuantumKey(key.secretKey,manifest);key.secretKey.fill(0);let calls=0;const sig=await signSealedPostQuantum(msg,envelope,manifest,async()=>{calls++});let denied=false;try{await signSealedPostQuantum(msg,envelope,manifest,async()=>{throw Error('Denied')});}catch{denied=true;}return calls>=2&&denied&&signingPerformance().workerSigns>=1&&await verifyPostQuantumAsync(sig,msg,key.publicKey)&&!await verifyPostQuantumAsync(sig,new Uint8Array([9,8,6]),key.publicKey);}''')
    assert page.evaluate('''()=>{const v=a.view,label=v.labels[0],before=label.style.transform;a.interaction.rotation.y+=.13;v.render(1,.016,a.timeline.network);const moved=label.style.transform!==before;a.interaction.rotation.y-=.13;step();return moved&&label.style.transform.startsWith('translate3d');}''')
    assert page.evaluate('''()=>{const v=a.view,z=a.interaction.maxZoom;return v.fitForPeers(a.timeline.network.peers,z)===v.fitForPeers([],z)&&v.fitForPeers(a.timeline.network.peers,1)<1;}''')
    page.screenshot(path=str(OUT/'dashboard.png'))
    # Label click and camera settlement use the actual controller, not a mock view.
    page.locator('.preview-peer-label').filter(has_text='ML-0000-0000-0002').click()
    page.evaluate('step()')
    expect(page.locator('.live-explorer-return')).to_be_visible()
    expect(page.locator('.live-explorer')).not_to_be_visible()
    expect(page.locator('#interaction-form')).not_to_be_visible()
    expect(page.locator('[data-explorer-target]')).to_contain_text('ML-0000-0000-0002')
    assert page.evaluate("a.external.locked && a.view.buffers.focusedId===fp(2)")
    assert page.evaluate('a.view.buffers.focusedSegments>2048 && a.view.buffers.radii.slice(0,240).filter(r=>r>0).length===240 && a.view.buffers.radii.slice(240).filter(r=>r>0).length===3*240')
    assert page.evaluate("a.timeline.network.peers.filter(p=>p.id).map(p=>p.id).join(',')===[fp(1),fp(3),fp(4)].join(',')")
    assert page.evaluate("(()=>{try{a.external.assertWritable();return false}catch{return true}})()")
    assert page.evaluate('''()=>{let v=a.view,point=new Float32Array(2);v.project([1,0,0],0,point);const before=point[0];a.interaction.zoomTo(1.35);step();v.project([1,0,0],0,point);const after=point[0];a.interaction.zoomTo(1);step();return Math.abs(after-v.width/2)>Math.abs(before-v.width/2)*1.2;}''')
    page.screenshot(path=str(OUT/'explorer.png'))
    page.locator('.preview-peer-label').filter(has_text='ML-0000-0000-0003').click()
    page.evaluate('step()')
    expect(page.locator('[data-explorer-target]')).to_contain_text('ML-0000-0000-0003')
    assert page.evaluate("a.timeline.network.peers.filter(p=>p.id).map(p=>p.id).join(',')===[fp(1),fp(2),fp(5)].join(',')")
    page.get_by_role('button',name='Return to My Mindling').click()
    page.evaluate('step()')
    expect(page.locator('.live-explorer-return')).not_to_be_visible()
    expect(page.locator('#interaction-form')).to_be_visible()
    assert page.evaluate("!a.external.locked && a.view.buffers.focusedId===null && a.timeline.network.peers.filter(p=>p.id).length===4")
    page.set_viewport_size({'width':1280,'height':720})
    page.evaluate('''()=>{a.view.resize(a.view.host.clientWidth,a.view.host.clientHeight);a.renderDiscovery();step();}''')
    assert page.locator('.right-panel [data-agent-discovery] li[data-connected]').count()==1
    assert page.evaluate('''()=>{const p=document.querySelector('.right-panel');return p.scrollHeight<=p.clientHeight+1&&p.getBoundingClientRect().bottom<innerHeight-25;}''')
    page.screenshot(path=str(OUT/'compact.png'))
    page.evaluate("a.agentDiscovery.bubbleTraffic=[];for(const b of a.bubbles.items.values())b.readUntil=0;step()")
    assert page.locator('.live-neural-bubble').count()==0
    # A same-origin diagnostics tab can read a synthetic pilot snapshot only on request.
    page.evaluate('''()=>{a.state.mind.networkPilot=true;a.pilotAccess='test-only';a.pilotDiscovery={connections:a.agentDiscovery.connections,discoveryMode:'auto-paused',discoveryDiagnostics:{pending:0,expected:4},meter:{snapshot:()=>({total:{redisRequests:3}})},stats:{deepTurns:2},links:[]};a.renderDiscovery();}''')
    assert page.locator('[data-pilot-access]').count()==0
    diagnostic=page.context.new_page();diagnostic.goto(base+'/public-network-diagnostics/index.html');diagnostic.locator('#request-pilot').click()
    expect(diagnostic.locator('#pilot-reports h3')).to_have_text('mindling1 · 4 connected')
    expect(diagnostic.locator('#pilot-reports pre')).to_contain_text('auto-paused')
    assert 'test-only' not in diagnostic.locator('#pilot-reports pre').inner_text()
    diagnostic.close()
    page.evaluate('''()=>{a.pilotAccess='';a.renderDiscovery();}''')
    expect(page.locator('[data-pilot-access]')).to_be_visible()
    assert not errors,errors
    browser.close()
    print('PASS: compact actual panel, exact Passport imprint, live bubble, read-only perspective changes and return')
server.shutdown()
