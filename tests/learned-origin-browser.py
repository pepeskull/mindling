"""Real canvas/DOM rendering with a hybrid-signed memory; no production API or Redis."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright, expect
ROOT=Path(__file__).resolve().parents[1]
OUT=Path('/tmp/learned-origin-screenshots')
OUT.mkdir(exist_ok=True)
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*_): pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(ROOT)))
Thread(target=server.serve_forever,daemon=True).start()
base='http://127.0.0.1:'+str(server.server_port)
HTML='''<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/css/tokens.css"><link rel="stylesheet" href="/css/base.css"><link rel="stylesheet" href="/css/glass.css"><link rel="stylesheet" href="/css/neural-memory.css"><style>body{background:#090c0d}#app{position:fixed;inset:0}.neural-memory-view{position:absolute;inset:0!important}</style><main id="app"><div id="memory-view" class="memory-view neural-memory-view"></div></main>'''
SETUP='''async()=>{
 const {NeuralMemoryView}=await import('/src/memory/neural-memory-view.js');
 const {createSandboxAgent}=await import('/src/network/agent-sandbox-db.js');
 const {signExchange,verifyExchange}=await import('/src/network/agent-knowledge-exchange.js');
 const {canonicalMemoryProof}=await import('/src/identity/qdna-portable-memory.js');
 const {receivedMemory,appendReceivedMemory,verifyReceivedOrigin}=await import('/src/network/agent-knowledge-policy.js');
 const [a,b]=await Promise.all([createSandboxAgent(1),createSandboxAgent(2)]);
 const proof=canonicalMemoryProof(a.seals[0],{fingerprint:a.record.fingerprint,mindlingId:a.identity.mindlingId,issuedAt:Date.now()});
 const wire=await signExchange({identity:a.identity,record:a.record,recipient:b.record.fingerprint,kind:'memory-offer',profile:{scope:'sandbox',topic:'Gaming',proof},guard:async()=>{}});
 const offer=await verifyExchange(wire,{scope:'sandbox',recipient:b.record.fingerprint});
 const received=receivedMemory(offer,wire,Date.now());
 const mind=b.state.mind;mind.memories=mind.memories.filter(m=>m.content!==received.content).slice(0,2);appendReceivedMemory(mind,received);
 window.testState=mind;window.receivedId=received.id;window.originId=offer.mindlingId;
 window.view=new NeuralMemoryView(document.querySelector('#memory-view'));
 view.update(mind);view.setVisible(true);
 return (await verifyReceivedOrigin(received)).valid;
}'''
SELECT='''()=>{const n=[...view.positions.values()].find(n=>n.recordId===receivedId);view.select(n.id,true);view.setZoom(1);view.focus(n.id);view.draw();return n.id;}'''
with sync_playwright() as p:
    browser=p.chromium.launch(headless=True,args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':1700,'height':1000},reduced_motion='reduce')
    errors=[]
    page.on('pageerror',lambda e: errors.append(str(e)))
    page.route(base+'/fixture',lambda r:r.fulfill(body=HTML,content_type='text/html'))
    page.goto(base+'/fixture')
    assert page.evaluate(SETUP)
    page.wait_for_function("view.layout && !view.loadingView && view.positions.size>0")
    selected=page.evaluate(SELECT)
    card=page.locator('.memory-origin-card')
    expect(card).to_be_visible()
    expect(card.locator('[data-origin-status]')).to_have_text('Origin verified')
    expect(card.locator('[data-origin-sender]')).to_have_text('Learned from '+page.evaluate('originId'))
    expect(card.locator('[data-origin-check]')).to_be_visible()
    expect(page.locator('.memory-origin-leader')).to_be_visible()
    assert page.evaluate("view.flowPaths.some(e=>e.learned&&e.b.recordId===receivedId)")
    # The actual canvas, not a decorative HTML substitute, contains the white
    # link and teal ring. Sample an annulus and center from the painted pixels.
    pixels=page.evaluate('''()=>{const n=view.positions.get(view.selected),x=n.x*view.zoom+view.pan.x,y=n.y*view.zoom+view.pan.y,dpr=view.canvas.width/view.stage.clientWidth,ctx=view.ctx;const r=14;let white=0,teal=0;for(let i=-16;i<=16;i++)for(let j=-16;j<=16;j++){const [red,g,b,a]=ctx.getImageData(Math.round((x+i)*dpr),Math.round((y+j)*dpr),1,1).data;const d=Math.hypot(i,j);if(d<9&&red>175&&g>175&&b>175&&a>150)white++;if(d>=r-2&&d<=r+2&&g>130&&g>red*1.3&&b>90&&a>130)teal++;}return {white,teal};}''')
    assert pixels['white']>3 and pixels['teal']>10,pixels
    page.locator('.knowledge-explore').screenshot(path=str(OUT/'verified.png'))
    # Pan and zoom: the leader is reprojected, and the card remains in bounds.
    old=page.locator('.memory-origin-leader path').get_attribute('d')
    page.evaluate("view.pan.x-=50;view.setZoom(1.15);view.draw()")
    expect(card).to_be_visible()
    assert page.locator('.memory-origin-leader path').get_attribute('d')!=old
    assert page.evaluate("()=>{const c=view.originCard.getBoundingClientRect(),s=view.stage.getBoundingClientRect();return c.left>=s.left&&c.right<=s.right&&c.top>=s.top&&c.bottom<=s.bottom;}")
    # Narrow viewport: test real card positioning, not just a math helper.
    page.set_viewport_size({'width':1280,'height':820})
    page.evaluate("view.focus(view.selected);view.draw()")
    expect(card).to_be_visible()
    assert page.evaluate('''()=>{const c=view.originCard.getBoundingClientRect(),s=view.stage.getBoundingClientRect();return view.layout.nodes.filter(n=>n.kind==='area').every(n=>{const x=s.left+n.x*view.zoom+view.pan.x,y=s.top+n.y*view.zoom+view.pan.y,r=n.r*view.zoom;return c.right<=x-r||c.left>=x+r||c.bottom<=y-r||c.top>=y+r;});}''')
    page.locator('.knowledge-explore').screenshot(path=str(OUT/'compact.png'))
    # A bad proof cannot display a green check. Use a changed hash to force the
    # existing graph signature to rebuild, then reselect the real memory.
    page.evaluate('''()=>{const next=structuredClone(testState);next.memories.find(m=>m.id===receivedId).exchangeOrigin.proofHash='0'.repeat(96);view.update(next);}''')
    page.wait_for_function("!view.dirty")
    page.evaluate(SELECT)
    expect(card.locator('[data-origin-status]')).to_have_text('Origin verification failed')
    expect(card.locator('[data-origin-check]')).not_to_be_visible()
    page.locator('.knowledge-explore').screenshot(path=str(OUT/'invalid.png'))
    page.evaluate("view.setVisible(false)")
    expect(card).not_to_be_visible()
    assert not errors,errors
    browser.close()
    print('PASS: real canvas glyph and halo, hybrid origin, leader, pan/zoom, compact card, failed proof and cleanup')
server.shutdown()
