"""Offline production Dashboard, real IndexedDB, mocked payment and AI APIs."""
import base64
import hashlib
import json
import os
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
BASE = 'https://mindling.test'
ADDRESS = 'So11111111111111111111111111111111111111112'
MINT = '4FP2GRQS3WYPsZSE2dwaVzqkajrBpHcXyVSTVt83pump'
# Rounded from the observed GeckoTerminal response in the pricing regression.
UNITS = '139018540950'
AMOUNT = '139018.540950'
SESSION = 'a' * 48
POINT = 12 * 60 * 1000
BOOT = """
const {MindlingApp}=await import('/src/app/app.js');
const app=window.fixtureApp=new MindlingApp();
app.forceCanvas=true;
await app.start();
window.fixtureReady=true;
"""
SEED = """
async()=>{
  const {MindlingDatabase}=await import('/src/storage/database.js');
  const {createLocalIdentity}=await import('/src/identity/identity.js');
  const {createSandbox,newMindling}=await import('/src/preview/sandbox/engine.js');
  const db=await new MindlingDatabase().open();
  const identity=await createLocalIdentity();
  await db.changeGameplay(()=>newMindling(createSandbox(Date.now()),{
    id:identity.mindlingId,name:'Payment fixture',confirmed:true
  }),{identity});
  db.close();
}
"""


def run(browser, width):
    context = browser.new_context(viewport={'width': width, 'height': 820}, reduced_motion='reduce')
    page = context.new_page()
    seen, errors = [], []
    payment_live = True
    checked = 0
    verified_receipt = None
    account_prepared = False

    def route_request(route):
        nonlocal checked, verified_receipt, account_prepared
        url = urlparse(route.request.url)
        if url.hostname != 'mindling.test':
            raise AssertionError(route.request.url)
        if url.path == '/fixture':
            return route.fulfill(content_type='text/html', body='<html><body></body></html>')
        if url.path == '/js/bootstrap.js':
            return route.fulfill(content_type='application/javascript', body=BOOT)
        if url.path == '/api/mindling/energy':
            body = route.request.post_data_json
            action = body['action']
            seen.append(action)
            if not payment_live:
                return route.fulfill(status=503, json={'error': {'code': 'PAYMENT_STORAGE_UNCONFIGURED'}})
            assert len(route.request.headers['x-mindling-signature']) == 128
            assert len(route.request.headers['x-mindling-nonce']) == 48
            assert abs(int(route.request.headers['x-mindling-time'])-now()) < 30000
            encoded=route.request.headers['x-mindling-key']
            owner=hashlib.sha256(base64.urlsafe_b64decode(encoded+'='*(-len(encoded)%4))).hexdigest()
            if action == 'payment-wallet':
                return route.fulfill(json={'wallet': {'address': ADDRESS, 'derivation': 'derived-v1', 'pending': None}})
            if action == 'payment-open':
                if body['recoverOnly']:
                    assert body['id'] == SESSION
                else:
                    assert body['address'] == ADDRESS
                    if not account_prepared:
                        account_prepared = True
                        return route.fulfill(status=409, json={'error': {'code': 'PAYMENT_ACCOUNT_PENDING'}})
                return route.fulfill(json={'session': {'id': SESSION, 'cluster': 'mainnet',
                    'address': ADDRESS, 'mint': MINT, 'units': UNITS, 'decimals': 6,
                    'expiresAt': now()+600000, 'reference': ADDRESS, 'payable': not body['recoverOnly']}})
            if action == 'payment-check':
                checked += 1
                if checked == 1:
                    return route.fulfill(status=409, json={'error': {'code': 'PAYMENT_PENDING'}})
                if checked == 2:
                    verified_receipt = {'id':SESSION,'version':2,'owner':owner,
                        'mint':MINT,'paymentSignature':'4'*88,'units':UNITS,'slot':123,
                        'finalizedAt':now(),'creditedAt':now()}
                    return route.abort('connectionreset')
                return route.fulfill(json={'receipt':verified_receipt,'sweep':'SUBMITTED' if checked==3 else 'FINALIZED'})
            raise AssertionError(action)
        if url.path == '/api/mindling/learn':
            seen.append('learn')
            assert 'x-mindling-signature' not in route.request.headers
            body = route.request.post_data_json
            topic = 'database transactions' if 'transaction' in body['input'] else 'cell membranes'
            assessment={'version':3,'operations':[{'statement':0,'targetPart':-1,'decision':{
                'version':2,'relationship':'NEW_MEMORY','operation':'CREATE_NEW','responseAction':'ACKNOWLEDGE',
                'kind':'claim','certainty':'asserted','concept':topic,'category':'Computer science' if 'transaction' in topic else 'Biology',
                'categoryId':'','topic':topic,'relatedMemoryId':'','confidence':0.95}}]}
            return route.fulfill(json={'service':'mindling-learning-service','assessment':assessment})
        if url.path.startswith('/api/'):
            raise AssertionError(url.path)
        path = ROOT / (url.path.lstrip('/') or 'index.html')
        return route.fulfill(path=path) if path.is_file() else route.fulfill(status=404)

    def now():
        import time
        return int(time.time()*1000) + elapsed

    def action(text, activity='TALK', identifier=None, target=None):
        return (target or page).evaluate("""([text,activity,id])=>
            fixtureApp.submitInput(text,activity,id||crypto.randomUUID())""", [text, activity, identifier])

    def fresh_clock(target):
        target.evaluate('offset=>{fixtureClock.offset=offset;}', elapsed)

    def advance(ms):
        nonlocal elapsed
        elapsed += ms
        fresh_clock(page)
        page.evaluate('fixtureApp.refreshState()')

    elapsed = 0
    context.add_init_script("""const clock=Date.now.bind(Date);
      window.fixtureClock={offset:0};Date.now=()=>clock()+window.fixtureClock.offset;""")
    context.route('**/*', route_request)
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(BASE+'/fixture')
    page.evaluate(SEED)
    page.goto(BASE+'/')
    page.wait_for_function('window.fixtureReady')
    button = page.locator('[data-energy-wallet]')
    expect(button).to_contain_text(ADDRESS[:5]+'…'+ADDRESS[-5:])
    expect(button).to_be_disabled()
    assert seen == ['payment-wallet']
    gallery = '[data-mobile-view' if width<600 else '[data-view'
    page.locator(gallery+'=development]').click()
    page.locator(gallery+'=dashboard]').click()
    start = len(seen)
    payment_live = False
    for level in range(10,0,-1):
        expect(page.locator('[data-energy-value]')).to_have_text(f'{level} / 10')
        assert action('I appreciate the way this conversation develops, round '+str(level))['accepted']
    expect(page.locator('[data-energy-value]')).to_have_text('0 / 10')
    assert action('This thoughtful question should wait until Energy regenerates')['reason']=='OUT_OF_ENERGY'
    assert seen[start:]==[]
    advance(POINT)
    expect(button).to_be_disabled()
    assert action('The fresh Energy point lets our conversation continue')['accepted']
    expect(page.locator('[data-energy-value]')).to_have_text('0 / 10')

    advance(2*POINT)
    expect(page.locator('[data-energy-value]')).to_have_text('2 / 10')
    teach='A database transaction uses atomicity to ensure that all changes commit or roll back together.'
    assert action(teach,'TEACH')['accepted']
    expect(page.locator('[data-energy-value]')).to_have_text('0 / 10')
    advance(3*POINT)
    deep='A membrane separates the cell interior from its environment.'
    assert action(deep,'DEEP_TRAINING')['accepted']
    expect(page.locator('[data-energy-value]')).to_have_text('0 / 10')
    assert seen[start:]==['learn','learn']

    # A second tab imports the same elapsed clock and races the same journal ID.
    other=context.new_page()
    other.goto(BASE+'/fixture')
    fresh_clock(other)
    other.add_init_script(f'window.addEventListener("DOMContentLoaded",()=>{{fixtureClock.offset={elapsed};}})')
    other.goto(BASE+'/')
    other.wait_for_function('window.fixtureReady')
    advance(POINT)
    fresh_clock(other)
    for tab in (page,other):
        tab.evaluate("""async()=>{const {talk}=await import('/src/preview/sandbox/engine.js');
          window.race=fixtureApp.change(state=>talk(state,'Both tabs are trying the same local action',{id:'two-tab-replay'}),
            {journal:{id:'two-tab-replay',type:'TALK'}}).then(()=>true,()=>false);}""")
    assert sum(tab.evaluate('window.race') for tab in (page,other))==1
    other.close()
    page.evaluate('fixtureApp.refreshState()')
    expect(page.locator('[data-energy-value]')).to_have_text('0 / 10')
    assert seen[start:]==['learn','learn']

    payment_live=True
    if not button.is_visible():
        page.locator('[data-mobile-view=dashboard]').click()
    expect(button).to_have_text('TOP UP')
    expect(button).to_be_enabled()
    expect(page.locator('.energy-top-up')).to_have_count(0)
    marker=len(seen)
    button.click()
    dialog=page.get_by_role('dialog', name='Energy Top-up')
    expect(dialog.get_by_text('$1.99',exact=True)).to_be_visible()
    expect(dialog.get_by_role('status')).to_have_text('The MIND token account is being prepared. Try again once it finalizes.')
    expect(dialog.locator('[data-qr] svg')).to_have_count(0)
    dialog.get_by_role('button', name='Try again').click()
    expect(dialog.get_by_text(f'{AMOUNT} MIND')).to_be_visible()
    expect(dialog.locator('[data-address]')).to_have_value(ADDRESS)
    expect(dialog.get_by_text('Sponsored network fee')).to_have_count(0)
    expect(dialog.locator('[data-qr] svg')).to_be_visible()
    transfer_uri = f'solana:{ADDRESS}?amount={AMOUNT}&spl-token={MINT}&reference={ADDRESS}'
    assert page.evaluate("""async payload=>{
      const {default:qrcode}=await import('/src/preview/vendor/qrcode.js');
      const expected=qrcode(0,'M'); expected.addData(payload); expected.make();
      const parsed=document.createElement('template');
      parsed.innerHTML=expected.createSvgTag({cellSize:3,margin:12,scalable:true});
      return document.querySelector('[data-qr] svg').isEqualNode(parsed.content.firstChild);
    }""", transfer_uri)
    assert seen[marker:]==['payment-open','payment-open'], seen[marker:]
    initial=dialog.locator('[data-time]').text_content()
    expect(dialog.locator('[data-time]')).not_to_have_text(initial)
    assert seen[marker:]==['payment-open','payment-open'], seen[marker:]
    if os.getenv('MINDLING_WALLET_SCREENSHOTS'):
        page.screenshot(path=str(Path(os.environ['MINDLING_WALLET_SCREENSHOTS'])/
                                 ('desktop.png' if width>=600 else 'mobile.png')))
    page.keyboard.press('Escape')
    expect(dialog).to_be_hidden()
    advance(POINT)
    expect(button).to_be_disabled()
    recovery=page.locator('[data-payment-recovery]')
    recovery.click()
    expect(dialog.locator('[data-address]')).to_have_value(ADDRESS)
    expect(dialog.locator('[data-qr] svg')).to_have_count(0)
    check=dialog.get_by_role('button',name='Check payment')
    check.click()
    expect(dialog.get_by_role('status')).to_have_text('No matching finalized payment yet. You can check again.')
    check.click()
    expect(check).to_be_enabled()
    expect(page.locator('[data-energy-value]')).to_have_text('1 / 10')
    marker=len(seen)
    page.add_init_script(f'window.addEventListener("DOMContentLoaded",()=>{{fixtureClock.offset={elapsed};}})')
    page.reload()
    page.wait_for_function('window.fixtureReady')
    assert seen[marker:]==[]
    if not recovery.is_visible():
        page.locator('[data-mobile-view=dashboard]').click()
    recovery.click()
    expect(dialog.locator('[data-address]')).to_have_value(ADDRESS)
    check.click()
    expect(dialog).to_be_hidden()
    expect(page.locator('[data-energy-value]')).to_have_text('10 / 10')
    expect(recovery).to_be_visible()
    assert action('How are you developing after that last conversation?')['accepted']
    expect(page.locator('[data-energy-value]')).to_have_text('9 / 10')
    page.evaluate("fixtureApp.paymentClient.request({action:'payment-check',id:'a'.repeat(48)})")
    expect(page.locator('[data-energy-value]')).to_have_text('9 / 10')
    expect(recovery).to_be_hidden()
    marker=len(seen)
    page.add_init_script(f'window.addEventListener("DOMContentLoaded",()=>{{fixtureClock.offset={elapsed};}})')
    page.reload()
    page.wait_for_function('window.fixtureReady')
    expect(button).to_be_disabled()
    expect(page.locator('[data-energy-value]')).to_have_text('9 / 10')
    expect(button).to_contain_text(ADDRESS[:5]+'…'+ADDRESS[-5:])
    assert seen[marker:]==[]
    assert not errors, errors
    context.close()
    print(f'{width}px: local regeneration, concurrent tabs, lost payment response, receipt replay and reload passed')
    if width>=600:
        offline=browser.new_context(viewport={'width': width, 'height': 820})
        offline.route('**/*',route_request)
        payment_live=False
        elapsed=0
        unconfigured=offline.new_page()
        unconfigured.goto(BASE+'/fixture')
        unconfigured.evaluate(SEED)
        unconfigured.goto(BASE+'/')
        unconfigured.wait_for_function('window.fixtureReady')
        expect(unconfigured.locator('[data-energy-wallet]')).to_have_text('Wallet unavailable')
        assert action('Natural Energy still works when nothing is configured',target=unconfigured)['accepted']
        expect(unconfigured.locator('[data-energy-value]')).to_have_text('9 / 10')
        offline.close()
        print('Fresh profile starts and can use Energy when the payment configuration fails.')


if __name__=='__main__':
    with sync_playwright() as playwright:
        browser=playwright.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
        run(browser,1280)
        run(browser,390)
        browser.close()
