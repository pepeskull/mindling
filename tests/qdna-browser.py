"""Focused Q-DNA storage, product and local verifier smoke tests. --serve runs the local static routes."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
import sys
from threading import Thread
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parents[1]
VERIFY = next(route for route in json.loads((ROOT / 'vercel.json').read_text())['routes']
              if re.fullmatch(route['src'], '/verify'))


class StaticRoutes(SimpleHTTPRequestHandler):
    def do_GET(self):
        self.verify_response = bool(re.fullmatch(VERIFY['src'], urlsplit(self.path).path))
        if self.verify_response:
            self.path = VERIFY['dest']
        super().do_GET()

    def end_headers(self):
        if self.verify_response:
            for name, value in VERIFY.get('headers', {}).items():
                self.send_header(name, value)
        super().end_headers()

    def log_message(self, *_):
        pass


V3_FIXTURE = '''async version => {
  version ??= 3;
  const {createLocalIdentity} = await import('/src/identity/identity.js');
  const {databaseConfig} = await import('/src/storage/database.js');
  const {createGameplayMindling, dashboardLife} = await import('/src/app/gameplay-state.js');
  const {createSandbox, learn} = await import('/src/preview/sandbox/engine.js');
  const identity = await createLocalIdentity();
  const state = learn(createGameplayMindling(createSandbox(Date.now()), {
    name:'Q-DNA fixture', pathways:['Developer','Researcher','Social'], traits:{}
  }, identity), {id:'fixture-memory', text:'Earth orbits the Sun.'});
  const wallet = '1'.repeat(32);
  state.mind.paymentWalletVersion = 1;
  state.mind.paymentWalletAddress = wallet;
  const stores = databaseConfig.stores.filter(name => name !== 'qdnaEvents' && (version === 4 || name !== 'qdnaIdentity'));
  const qdna = version === 4 ? await (await import('/src/identity/qdna-local.js')).prepareLocalQdna(identity,state.mind,'genesis') : null;
  const db = await new Promise((resolve,reject) => {
    const r = indexedDB.open(databaseConfig.name, version);
    r.onupgradeneeded = () => stores.forEach(name => r.result.createObjectStore(name,{keyPath:'id'}));
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  await new Promise((resolve,reject) => {
    const tx = db.transaction(['gameplay','identity','memories','life','meta',...(qdna?['qdnaIdentity']:[])],'readwrite');
    tx.objectStore('gameplay').put({id:'primary',state});
    tx.objectStore('identity').put(identity); // legacy alias only
    tx.objectStore('memories').put(state.mind.memories[0]);
    tx.objectStore('life').put(dashboardLife(state));
    tx.objectStore('meta').put({id:'schema',version});
    if(qdna){
      tx.objectStore('qdnaIdentity').put(qdna);
      tx.objectStore('meta').put({id:'qdna:'+identity.mindlingId,fingerprint:qdna.fingerprint});
    }
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
  db.close();
  const {crv,kty,x,y} = identity.publicKey;
  const fingerprint = [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({crv,kty,x,y}))))]
    .map(byte => byte.toString(16).padStart(2,'0')).join('');
  return {id:identity.mindlingId, wallet, fingerprint, memory:state.mind.memories[0].content, qdna:qdna?.fingerprint, certificate:qdna?.certificate};
}'''

RACE = '''async () => {
  const {MindlingDatabase} = await import('/src/storage/database.js');
  const {ensureLocalQdna} = await import('/src/identity/qdna-local.js');
  const db = await new MindlingDatabase().open();
  const {state} = await db.get('gameplay','primary');
  const wait = new Promise(resolve => { window.release = resolve; });
  const held = {
    async readQdna(id) {
      const current = await db.readQdna(id);
      window.waiting = !current.marker && !current.record;
      await wait;
      return current;
    },
    commitQdnaMigration: db.commitQdnaMigration.bind(db)
  };
  window.migration = ensureLocalQdna(held,state.mind,()=>true)
    .then(status => ({state:status.state, fingerprint:status.result?.manifest.qdnaFingerprint}), () => ({state:'blocked'}))
    .finally(() => db.close());
}'''

SAVED = '''async id => {
  const {MindlingDatabase} = await import('/src/storage/database.js');
  const db = await new MindlingDatabase().open();
  const [{state}, qdna, archive, schema] = await Promise.all([
    db.get('gameplay','primary'), db.readQdna(id), db.get('memorials','life-v2:'+id), db.get('meta','schema')
  ]);
  db.close();
  const active = state.mind;
  return {id:active.id,wallet:active.paymentWalletAddress,memory:active.memories[0]?.content, schema:schema.version,
    archive:archive?.memories[0]?.content, privateKey:!!qdna.identity?.privateKey?.d,
    fingerprint:qdna.marker?.fingerprint, certificate:qdna.record?.certificate};
}'''

KILL = '''async () => {
  const {MindlingDatabase} = await import('/src/storage/database.js');
  const {advanceGameplay} = await import('/src/app/gameplay-state.js');
  const db = await new MindlingDatabase().open();
  await db.changeGameplay(state => {
    state.mind.life.attributes.health = 0;
    return advanceGameplay(state);
  });
  db.close();
}'''


def setup(browser, base, reduced_motion='reduce'):
    context = browser.new_context(reduced_motion=reduced_motion)
    def route_assets(route):
        url = route.request.url
        if url == base + '/fixture':
            route.fulfill(body='<body></body>', content_type='text/html')
        elif url == base + '/api/mindling/energy':
            route.fulfill(json={'wallet': {'address': '1' * 32, 'derivation': 'derived-v1'}})
        elif url.startswith(base + '/') and '/api/' not in url:
            route.continue_()
        else:
            route.abort()
    context.route('**/*', route_assets)
    page = context.new_page()
    page.goto(base + '/fixture')
    return context, page


def main(browser, base, expect):
    context, page = setup(browser, base)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    fixture = page.evaluate(V3_FIXTURE)
    second = context.new_page()
    second.goto(base + '/fixture')
    for tab in [page, second]:
        tab.evaluate(RACE)
        tab.wait_for_function('window.waiting')
    for tab in [page, second]:
        tab.evaluate('window.release()')
    first, other = (tab.evaluate('window.migration') for tab in [page, second])
    assert first == other and first['state'] == 'verified'
    second.close()
    saved = page.evaluate(SAVED, fixture['id'])
    manifest = json.loads(saved['certificate'])['manifest']
    assert saved['schema'] == 5 and saved['privateKey'] and manifest['activation'] == 'migration'
    assert saved['id'] == fixture['id'] and saved['wallet'] == fixture['wallet'] and saved['memory'] == fixture['memory']
    assert manifest['classicalFingerprint'] == fixture['fingerprint']

    # Schema-v4-compatible rollback uses the old gameplay call shape with Q-DNA code inactive.
    page.evaluate('''async () => {
      const {MindlingDatabase} = await import('/src/storage/database.js');
      const db = await new MindlingDatabase().open();
      await db.changeGameplay(state => state);
      db.close();
    }''')
    assert page.evaluate(SAVED, fixture['id']) == saved

    page.goto(base + '/')
    page.get_by_role('link', name='Open Quantum DNA for ' + fixture['id']).click()
    expect(page.locator('[data-qdna-status]')).to_have_attribute('data-state', 'verified')
    expect(page.locator('#qdna-fingerprint')).to_have_text(first['fingerprint'])
    expect(page.locator('[data-qdna-helix]')).to_have_attribute('data-motion', 'still')
    assert page.evaluate("!document.querySelector('[data-qdna-panel], [data-qdna-open]')")
    with page.expect_download() as downloading:
        page.get_by_role('button', name='Export Certificate').click()
    certificate = downloading.value.path().read_bytes()
    assert certificate.decode().strip() == saved['certificate']
    expect(page.locator('[data-qdna-details]')).not_to_have_attribute('open', '')
    expect(page.locator('[data-qdna-short]')).to_have_text(first['fingerprint'][:12] + '…' + first['fingerprint'][-8:])
    page.locator('#qdna-import-file').set_input_files({
        'name':'qdna.json','mimeType':'application/json','buffer':certificate
    })
    expect(page.locator('#qdna-identity-panel')).to_be_hidden()
    expect(page.locator('#qdna-certificate-panel')).to_be_visible()
    expect(page.locator('[data-verify-status]')).to_have_text('Valid self-signed certificate')
    page.locator('#qdna-import-trusted').fill(first['fingerprint'])
    expect(page.locator('[data-comparison]')).to_have_text('Fingerprint matched')
    expect(page.locator('[data-qdna-helix]')).to_have_attribute('data-trusted-match', '')
    for viewport in [{'width':1280,'height':720}, {'width':390,'height':800}]:
        page.set_viewport_size(viewport)
        page.evaluate('() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
        height, content = page.locator('#qdna-view').evaluate('view => [view.clientHeight, view.scrollHeight]')
        assert content <= height, (viewport, height, content)
    page.get_by_role('button', name='My identity').click()
    expect(page.locator('#qdna-certificate-panel')).to_be_hidden()
    expect(page.locator('#qdna-identity-panel')).to_be_visible()
    expect(page.locator('[data-qdna-helix]')).not_to_have_attribute('data-trusted-match', '')
    page.set_viewport_size({'width':1280,'height':720})

    page.evaluate(KILL)
    page.reload()
    expect(page.locator('[data-memorial]')).to_be_visible()
    expect(page.locator('[data-qdna-gateway]')).to_be_hidden()
    assert page.evaluate('''async previous => {
      const {MindlingDatabase} = await import('/src/storage/database.js');
      const {createLocalIdentity} = await import('/src/identity/identity.js');
      const {prepareLocalQdna} = await import('/src/identity/qdna-local.js');
      const {createGameplayMindling} = await import('/src/app/gameplay-state.js');
      const db = await new MindlingDatabase().open();
      const identity = await createLocalIdentity();
      const draft = {name:'Should roll back',pathways:['Developer','Researcher','Social'],traits:{}};
      const qdna = await prepareLocalQdna(identity,{originPathways:draft.pathways},'genesis');
      await db.put('meta',{id:'qdna:'+identity.mindlingId,fingerprint:qdna.fingerprint});
      let failed = false;
      try { await db.changeGameplay(state=>createGameplayMindling(state,draft,identity),{identity,qdna}); }
      catch { failed = true; }
      const current = await db.get('gameplay','primary');
      const newIdentity = await db.get('identity','mindling:'+identity.mindlingId);
      const record = await db.get('qdnaIdentity',identity.mindlingId);
      db.close();
      return failed && current.state.mind.id === previous && !newIdentity && !record;
    }''', fixture['id'])
    page.get_by_role('button', name='Raise a new Mindling').click()
    page.locator('[data-next]').click()
    for name in ['Developer', 'Researcher', 'Social']:
        page.locator(f'[data-pathway="{name}"]').click()
    page.locator('[data-next]').click()
    page.locator('[data-next]').click()
    page.locator('#mindling-name').fill('Q-DNA successor')
    page.locator('[data-next]').click()
    page.locator('[data-create]').click()
    expect(page.locator('#onboarding')).to_be_hidden()
    previous = page.evaluate(SAVED, fixture['id'])
    assert previous['archive'] == fixture['memory'] and previous['certificate'] == saved['certificate'] and previous['privateKey']
    successor = previous['id']
    genesis = page.evaluate(SAVED, successor)
    assert genesis['fingerprint'] != saved['fingerprint'] and genesis['privateKey']
    assert json.loads(genesis['certificate'])['manifest']['activation'] == 'genesis'
    page.reload()
    expect(page.locator('[data-qdna-gateway]')).to_be_visible()
    assert page.evaluate(SAVED, successor)['certificate'] == genesis['certificate']

    page.evaluate('''async id => {
      const {MindlingDatabase} = await import('/src/storage/database.js');
      const db = await new MindlingDatabase().open();
      const record = await db.get('qdnaIdentity',id);
      new Uint8Array(record.envelope.ciphertext).fill(0);
      await db.put('qdnaIdentity',record);
      db.close();
    }''', successor)
    page.get_by_role('link', name='Open Quantum DNA for ' + successor).click()
    page.get_by_role('button', name='Verify Q-DNA').click()
    expect(page.locator('[data-qdna-status]')).to_contain_text('Local signing keys are unavailable')
    expect(page.locator('[data-qdna-export]')).to_be_disabled()
    page.evaluate('''async id => {
      const request = indexedDB.open('mindling-db');
      const db = await new Promise(resolve => request.onsuccess = () => resolve(request.result));
      const tx = db.transaction('qdnaIdentity','readwrite');
      tx.objectStore('qdnaIdentity').delete(id);
      await new Promise(resolve => tx.oncomplete = resolve);
      db.close();
    }''', successor)
    page.get_by_role('button', name='Verify Q-DNA').click()
    expect(page.locator('[data-qdna-status]')).to_contain_text('Previously established Q-DNA is missing')
    missing = page.evaluate(SAVED, successor)
    assert missing['certificate'] is None and missing['fingerprint'] == genesis['fingerprint']
    assert not errors, errors
    context.close()
    print('PASS v3 upgrade, concurrent migration, v4 rollback, Genesis, reload, damaged/missing keys and Neural Legacy')
    return certificate, saved['fingerprint']


def stopped_migration_and_preview(browser, base, expect):
    context, page = setup(browser, base)
    fixture = page.evaluate(V3_FIXTURE)
    page.evaluate(RACE)
    page.wait_for_function('window.waiting')
    page.evaluate(KILL)
    page.evaluate('window.release()')
    assert page.evaluate('window.migration') == {'state':'blocked'}
    saved = page.evaluate(SAVED, fixture['id'])
    assert saved['fingerprint'] is None and saved['privateKey'] and saved['archive'] == fixture['memory']
    page.add_init_script('''(() => {
      window.qdnaTouches = 0;
      window.productionOpens = 0;
      const open = indexedDB.open.bind(indexedDB);
      indexedDB.open = (name, ...options) => {
        if (name === 'mindling-db') window.productionOpens++;
        return open(name, ...options);
      };
      const objectStore = IDBTransaction.prototype.objectStore;
      IDBTransaction.prototype.objectStore = function(name) {
        if (['qdnaIdentity','qdnaEvents'].includes(name)) { window.qdnaTouches++; throw Error('Stage Preview accessed Q-DNA'); }
        return objectStore.call(this,name);
      };
    })()''')
    page.goto(base + '/?stage-preview=1')
    expect(page.locator('[data-sandbox="new"]')).to_be_visible()
    assert page.evaluate('window.qdnaTouches') == 0
    assert page.evaluate('window.productionOpens') == 0
    page.goto(base + '/?stage-preview=1&preview-mode=demo')
    expect(page.locator('[data-memorial]')).to_be_visible()
    assert page.evaluate('window.qdnaTouches') == 0
    context.close()
    print('PASS deceased migration guard and isolated Stage Preview/demo')


def automatic_migration(browser, base, expect):
    context, page = setup(browser, base, reduced_motion='no-preference')
    fixture = page.evaluate(V3_FIXTURE)
    page.goto(base + '/')
    page.get_by_role('link', name='Open Quantum DNA for ' + fixture['id']).click()
    expect(page).to_have_url(re.compile(r'#quantum-dna$'))
    expect(page.get_by_role('heading', name='Quantum DNA')).to_be_visible()
    expect(page.locator('#dashboard')).to_be_hidden()
    expect(page.locator('[data-qdna-status]')).to_have_attribute('data-state', 'verified')
    helix = page.locator('[data-qdna-helix]')
    expect(helix).to_have_attribute('data-motion', 'running')
    page.evaluate('''() => {
      window.phases = [];
      const helix = document.querySelector('[data-qdna-helix]');
      new MutationObserver(changes => window.phases.push(...changes.map(change => change.oldValue)))
        .observe(helix, { attributes:true, attributeFilter:['data-phase'], attributeOldValue:true });
    }''')
    page.get_by_role('button', name='Verify Q-DNA').click()
    expect(page.locator('[data-qdna-status]')).to_have_attribute('data-state', 'verified')
    assert page.evaluate('["classical","postQuantum","binding"].every(value => window.phases.includes(value))')
    page.evaluate('''() => {
      Object.defineProperty(document,'hidden',{configurable:true,value:true});
      document.dispatchEvent(new Event('visibilitychange'));
    }''')
    expect(helix).to_have_attribute('data-motion', 'paused')
    page.evaluate("delete document.hidden; document.dispatchEvent(new Event('visibilitychange'));")
    expect(helix).to_have_attribute('data-motion', 'running')
    page.go_back()
    expect(page.locator('#qdna-view')).to_be_hidden()
    expect(helix).to_have_attribute('data-motion', 'paused')
    assert helix.evaluate('canvas => canvas.width === 0 && canvas.height === 0')
    page.go_forward()
    expect(helix).to_have_attribute('data-motion', 'running')
    page.set_viewport_size({'width':390,'height':750})
    page.get_by_role('button', name='Export Certificate').scroll_into_view_if_needed()
    assert page.locator('#qdna-view').evaluate('view => view.scrollWidth <= view.clientWidth')
    saved = page.evaluate(SAVED, fixture['id'])
    assert json.loads(saved['certificate'])['manifest']['activation'] == 'migration'
    assert saved['id'] == fixture['id'] and saved['wallet'] == fixture['wallet']
    context.close()
    print('PASS automatic migration, Q-DNA navigation, real verification stages, responsive view and Canvas lifecycle')


def verifier(browser, base, expect, certificate, fingerprint):
    context = browser.new_context(viewport={'width':390,'height':750}, is_mobile=True, has_touch=True)
    page = context.new_page()
    requests, errors = [], []
    page.on('request', lambda request: requests.append(request))
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.add_init_script("indexedDB.open = () => { throw Error('Verifier must not open IndexedDB'); };")
    response = page.goto(base + '/verify/')
    assert response.headers['content-security-policy'] == "frame-ancestors 'none'"
    page.reload()
    expect(page.get_by_role('heading', name='Quantum DNA')).to_be_visible()
    expect(page.locator('[data-cert-signatures]')).to_be_hidden()
    page.wait_for_load_state('networkidle')
    context.set_offline(True)
    count = len(requests)
    payload = {'name':'qdna.json','mimeType':'application/json','buffer':certificate}
    page.locator('#qdna-file').set_input_files(payload)
    expect(page.locator('[data-verify-status]')).to_have_text('Valid self-signed certificate')
    expect(page.locator('[data-qdna-helix]')).to_have_attribute('data-phase', 'verified')
    page.get_by_text('Compare trusted fingerprint', exact=True).click()
    page.locator('#trusted-fingerprint').fill('a' * 96)
    expect(page.locator('[data-comparison]')).to_contain_text('Does not match')
    page.locator('#trusted-fingerprint').fill(fingerprint.upper())
    expect(page.locator('[data-comparison]')).to_contain_text('Matches the trusted fingerprint')
    page.evaluate('''text => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([text],'qdna.json',{type:'application/json'}));
      document.querySelector('[data-drop]').dispatchEvent(new DragEvent('drop',{dataTransfer,bubbles:true,cancelable:true}));
    }''', certificate.decode().replace('"activation":"migration"', '"activation":"genesis"'))
    expect(page.locator('[data-verify-status]')).to_contain_text('Invalid certificate')
    expect(page.locator('[data-qdna-helix]')).to_have_attribute('data-phase', 'error')
    expect(page.locator('[data-certificate-details]')).to_be_hidden()
    page.locator('#qdna-file').set_input_files(payload)
    expect(page.locator('[data-verify-status]')).to_have_text('Valid self-signed certificate')
    assert page.evaluate('document.body.scrollWidth <= document.body.clientWidth')
    assert len(requests) == count and not errors, errors
    context.close()
    print('PASS independent /verify routing, reload, offline file selection/drop and fingerprint comparison')


def living_v2(browser, base, expect):
    context, page = setup(browser, base)
    fixture = page.evaluate(V3_FIXTURE, 4)
    page.goto(base + '/#quantum-dna')
    expect(page.locator('[data-qdna-status]')).to_have_attribute('data-state', 'verified')
    saved = page.evaluate(SAVED, fixture['id'])
    assert saved['schema'] == 5 and saved['certificate'] == fixture['certificate']
    assert saved['id'] == fixture['id'] and saved['wallet'] == fixture['wallet'] and saved['memory'] == fixture['memory']
    assert saved['fingerprint'] == fixture['qdna'] and saved['privateKey']

    def review_content(tab, text, purpose):
        tab.get_by_role('button', name='Sign content', exact=True).click()
        panel = tab.locator('#qdna-sign')
        panel.get_by_label('Exact text').fill(text)
        panel.get_by_label('Signing purpose').fill(purpose)
        panel.get_by_role('button', name='Review', exact=True).click()
        expect(panel.locator('[data-reviewed-material]')).to_have_text(text)
        return panel

    content = review_content(page, 'Exact bytes for verification', 'Document review')
    content.get_by_label('Signing purpose').fill('Edited purpose')
    expect(content.get_by_role('button', name='Approve and sign')).to_be_hidden()
    content.get_by_role('button', name='Review', exact=True).click()
    content.locator('[data-approve-sign]').evaluate('button => button.click()')
    expect(content.locator('[data-signing-status]')).to_contain_text('fresh inline approval')
    expect(content.locator('[data-exchange]')).to_be_hidden()
    content.get_by_role('button', name='Review', exact=True).click()
    content.get_by_role('button', name='Approve and sign').click()
    expect(content.locator('[data-signing-status]')).to_contain_text('Both signatures saved')
    signature = content.locator('[data-exchange-value]').input_value()
    assert 'Exact bytes for verification' not in signature
    assert json.loads(signature)['payload']['purpose'] == 'Edited purpose'

    read_only = context.new_page()
    read_only.add_init_script("indexedDB.open = () => { throw Error('Verifier accessed IndexedDB'); };")
    read_only.goto(base + '/verify')
    read_only.get_by_role('button', name='Signature', exact=True).click()
    verification = read_only.locator('#verify-signature')
    verification.locator('[data-artifact-file]').set_input_files({
        'name':'signature.json', 'mimeType':'application/json', 'buffer':signature.encode()
    })
    verification.get_by_label('Exact original text').fill('Modified bytes')
    verification.get_by_role('button', name='Verify signature').click()
    expect(verification.locator('[role="status"]')).to_contain_text('differs from')
    verification.get_by_label('Exact original text').fill('Exact bytes for verification')
    verification.get_by_role('button', name='Verify signature').click()
    expect(verification.locator('[role="status"]')).to_contain_text('Both signatures valid')

    other = context.new_page()
    other.goto(base + '/#quantum-dna')
    expect(other.locator('[data-qdna-status]')).to_have_attribute('data-state', 'verified')
    read_only.get_by_role('button', name='Proof of Life').click()
    issuer = read_only.locator('#verify-proof')
    issuer.get_by_label('Previously trusted fingerprint').fill(fixture['qdna'])
    issuer.get_by_label('Challenge purpose').fill('Local proof test')
    issuer.get_by_role('button', name='Create challenge').click()
    challenge = issuer.locator('[data-exchange-value]').input_value()

    def review_challenge(tab):
        tab.get_by_role('button', name='Proof of Life', exact=True).click()
        panel = tab.locator('#qdna-proof')
        panel.locator('[data-proof-import] summary').click()
        panel.locator('[data-proof-import] [data-artifact-paste]').fill(challenge)
        panel.locator('[data-proof-import] [data-artifact-use]').click()
        expect(panel.locator('[data-reviewed-purpose]')).to_have_text('Local proof test')
        return panel

    first = review_challenge(page)
    duplicate = review_challenge(other)
    first.get_by_role('button', name='Approve and sign').click()
    duplicate.get_by_role('button', name='Approve and sign').click()
    expect(first.locator('[data-signing-status]')).to_contain_text('Both signatures saved')
    expect(duplicate.locator('[data-signing-status]')).to_contain_text('already been signed')
    assert not duplicate.locator('[data-exchange-value]').first.input_value()
    response = first.locator('[data-exchange-value]').first.input_value()
    response_file = {'name':'proof.json', 'mimeType':'application/json', 'buffer':response.encode()}
    issuer.locator('[data-artifact-file]').set_input_files(response_file)
    expect(issuer.locator('[role="status"]')).to_contain_text('Current key possession verified')
    issuer.locator('[data-artifact-file]').set_input_files(response_file)
    expect(issuer.locator('[role="status"]')).to_contain_text('no matching pending challenge')
    read_only.reload()
    read_only.get_by_role('button', name='Proof of Life').click()
    issuer.locator('[data-artifact-file]').set_input_files(response_file)
    expect(issuer.locator('[role="status"]')).to_contain_text('no matching pending challenge')
    read_only.close()

    content = review_content(page, 'Failure fixture', 'Failed persistence')
    page.evaluate('''async () => {
      const {MindlingDatabase}=await import('/src/storage/database.js');
      window.originalAppend = MindlingDatabase.prototype.appendQdnaEvent;
      MindlingDatabase.prototype.appendQdnaEvent = async () => { throw Error('Injected persistence failure'); };
    }''')
    content.get_by_role('button', name='Approve and sign').click()
    expect(content.locator('[data-signing-status]')).to_have_text('Injected persistence failure')
    expect(content.locator('[data-exchange]')).to_be_hidden()
    page.evaluate('''async () => {
      const {MindlingDatabase}=await import('/src/storage/database.js');
      MindlingDatabase.prototype.appendQdnaEvent = window.originalAppend;
    }''')

    left = review_content(page, 'Left tab message', 'Left approval')
    other.get_by_role('button', name='Sign content', exact=True).click()
    right = other.locator('#qdna-sign')
    right.get_by_label('What are you signing?').select_option('document')
    right.get_by_label('Document', exact=True).set_input_files({
        'name':'fixture.txt', 'mimeType':'text/plain', 'buffer':b'Exact document bytes\r\n'
    })
    right.get_by_label('Signing purpose').fill('Right approval')
    right.get_by_role('button', name='Review', exact=True).click()
    expect(right.locator('[data-reviewed-material]')).to_contain_text('fixture.txt')
    left.get_by_role('button', name='Approve and sign').click()
    right.get_by_role('button', name='Approve and sign').click()
    expect(left.locator('[data-signing-status]')).to_contain_text('Both signatures saved')
    expect(right.locator('[data-signing-status]')).to_contain_text('Both signatures saved')
    assert json.loads(right.locator('[data-exchange-value]').input_value())['payload']['contentType'] == 'document'
    page.get_by_role('button', name='Timeline', exact=True).click()
    expect(page.locator('[data-timeline-status]')).to_have_text('Signed history verified')
    expect(page.locator('[data-timeline-events] li')).to_have_count(6)

    queued = review_content(page, 'Queued approval', 'Death race')
    other.evaluate('''() => {
      navigator.locks.request('mindling-qdna-lifecycle', async () => {
        await new Promise(resolve => { window.releaseLifecycle = resolve; });
      });
    }''')
    other.wait_for_function('() => typeof window.releaseLifecycle === "function"')
    other.evaluate(f'() => {{ window.queuedDeath = ({KILL})(); }}')
    other.wait_for_function("async () => (await navigator.locks.query()).pending.some(lock => lock.name === 'mindling-qdna-lifecycle')")
    queued.get_by_role('button', name='Approve and sign').click()
    page.wait_for_function("async () => (await navigator.locks.query()).pending.filter(lock => lock.name === 'mindling-qdna-lifecycle').length >= 2")
    other.evaluate('window.releaseLifecycle()')
    other.evaluate('window.queuedDeath')
    expect(queued.locator('[data-signing-status]')).to_contain_text('no longer available')
    expect(queued.locator('[data-exchange]')).to_be_hidden()
    page.reload()
    expect(page.locator('[data-memorial]')).to_be_visible()
    result = page.evaluate('''async fingerprint => {
      const {MindlingDatabase} = await import('/src/storage/database.js');
      const {verifyTimeline} = await import('/src/identity/qdna-timeline.js');
      const db = await new MindlingDatabase().open();
      const timeline = await verifyTimeline(await db.readQdnaTimeline(fingerprint));
      db.close();
      return { signed: timeline.signed.map(event => event.kind), local: timeline.observations.map(event => event.kind) };
    }''', fixture['qdna'])
    assert result['signed'] == ['quantum-signature', 'proof-of-life', 'quantum-signature', 'quantum-signature']
    assert 'neural-legacy' in result['local']
    archived = page.evaluate(SAVED, fixture['id'])
    assert archived['certificate'] == fixture['certificate'] and archived['archive'] == fixture['memory']
    assert page.evaluate('''async ({id, qdna, certificate}) => {
      const {MindlingDatabase} = await import('/src/storage/database.js');
      const {dashboardLife} = await import('/src/app/gameplay-state.js');
      const {verifyTimeline} = await import('/src/identity/qdna-timeline.js');
      const db = await new MindlingDatabase().open();
      const {state} = await db.get('gameplay','primary');
      await db.archiveDeceasedMindling({mindling:state.mind,life:dashboardLife(state),memories:state.mind.memories});
      const timeline = await verifyTimeline(await db.readQdnaTimeline(qdna));
      const saved = await db.get('qdnaIdentity',id);
      db.close();
      return timeline.signed.length === 4 && timeline.observations.filter(event => event.kind === 'neural-legacy').length === 1 &&
        timeline.anchor.certificate === certificate && saved.certificate === certificate;
    }''', fixture)
    context.close()
    print('PASS v4→v5, inline approval, replay protection, cross-tab timeline, persistence failure, death race and standalone V2 verification')


if __name__ == '__main__':
    serving = '--serve' in sys.argv
    with ThreadingHTTPServer(('127.0.0.1', 8899 if serving else 0), partial(StaticRoutes, directory=ROOT)) as server:
        base = f'http://127.0.0.1:{server.server_port}'
        if serving:
            print(base, flush=True)
            server.serve_forever()
        else:
            from playwright.sync_api import expect, sync_playwright
            Thread(target=server.serve_forever, daemon=True).start()
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
                automatic_migration(browser, base, expect)
                certificate, fingerprint = main(browser, base, expect)
                stopped_migration_and_preview(browser, base, expect)
                verifier(browser, base, expect, certificate, fingerprint)
                living_v2(browser, base, expect)
                browser.close()
            server.shutdown()
