"""Verify the production memorial and isolated preview with disposable local data."""
import os
from datetime import datetime, timezone
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


BASE = os.environ.get('MINDLING_TEST_URL', 'http://127.0.0.1:8897')
ARTIFACTS = os.environ.get('MINDLING_SCREENSHOTS')
BOOTSTRAP = '''
const {MindlingApp} = await import('/src/app/app.js');
const app = window.fixtureApp = new MindlingApp();
app.forceCanvas = true;
await app.start();
window.fixtureReady = true;
'''
FIXTURE = '''async (deceased) => {
  const {MindlingDatabase} = await import('/src/storage/database.js');
  const {createLocalIdentity} = await import('/src/identity/identity.js');
  const {createGameplayMindling} = await import('/src/app/gameplay-state.js');
  const {createSandbox, learn} = await import('/src/preview/sandbox/engine.js');
  const birth = Date.UTC(2026, 10, 29, 9);
  const death = Date.UTC(2026, 11, 2, 15);
  const identity = await createLocalIdentity();
  const draft = {name: 'Fixture Mindling', pathways: ['Developer', 'Social', 'Researcher'], traits: {}};
  let state = createGameplayMindling(createSandbox(birth), draft, identity);
  state = learn(state, {id: 'legacy-fixture-memory', text: 'Earth orbits the Sun.'});
  state.now = Date.now();
  state.mind.life.lastAt = state.now;
  state.mind.paymentWalletVersion = 1;
  state.mind.paymentWalletAddress = '1'.repeat(32);
  if (deceased) {
    state.mind.life.lifeState = 'DECEASED';
    state.mind.life.deathAt = death;
    state.tombstones.push({id: identity.mindlingId, at: death, reason: 'NEURAL_COLLAPSE'});
  }
  const db = await new MindlingDatabase().open();
  const saved = await db.changeGameplay(() => state, {identity});
  db.close();
  return {id: identity.mindlingId, key: identity.publicKey, memory: saved.mind.memories[0]};
}'''
ARCHIVE = '''async (id) => {
  const {MindlingDatabase} = await import('/src/storage/database.js');
  const db = await new MindlingDatabase().open();
  const [record, identity, primary] = await Promise.all([
    db.get('memorials', 'life-v2:' + id),
    db.get('identity', 'mindling:' + id),
    db.get('gameplay', 'primary')
  ]);
  db.close();
  return {id: record.mindling.id, memories: record.memories, death: record.life.deathTimestamp,
    publicKey: identity.publicKey, hasPrivateKey: Boolean(identity.privateKey?.d), activeId: primary.state.mind.id};
}'''


def new_page(browser, *, viewport, reduced_motion='no-preference', harness=False):
    context = browser.new_context(viewport=viewport, reduced_motion=reduced_motion, timezone_id='Europe/Stockholm')

    def assets(route):
        url = route.request.url
        if url == BASE + '/fixture':
            route.fulfill(body='<body></body>', content_type='text/html')
        elif url.startswith(BASE + '/api/'):
            route.fulfill(status=503, content_type='application/json', body='{}')
        elif url.startswith(BASE + '/'):
            route.continue_()
        else:
            route.abort()

    context.route('**/*', assets)
    if harness:
        context.route('**/js/bootstrap.js', lambda route: route.fulfill(
            body=BOOTSTRAP, content_type='application/javascript'))
    page = context.new_page()
    page.clock.set_fixed_time(datetime(2026, 12, 3, 10, tzinfo=timezone.utc))
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('console', lambda message: errors.append(message.text)
            if message.type == 'error' and 'Failed to load resource' not in message.text else None)
    page.goto(BASE + '/fixture')
    return context, page, errors


def assert_legacy(page):
    expect(page.get_by_role('heading', name='Every mind leaves a trace.')).to_be_visible()
    expect(page.locator('[data-new-mindling]')).to_be_enabled()
    assert page.evaluate('''() => [...document.querySelector('#app').children]
        .every(node => node.matches('[data-memorial]') || getComputedStyle(node).display === 'none')''')
    assert page.evaluate('''() => {
        document.querySelector('#mindling-input').focus();
        return document.activeElement.id === 'legacy-title';
    }''')
    page.keyboard.press('Tab')
    expect(page.locator('[data-new-mindling]')).to_be_focused()
    page.evaluate("document.querySelector('#legacy-title').focus({preventScroll: true})")


def capture(page, name):
    if ARTIFACTS:
        output = Path(ARTIFACTS)
        output.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(output / name), animations='disabled')


def production(browser):
    context, page, errors = new_page(browser, viewport={'width': 1440, 'height': 900}, harness=True)
    fixture = page.evaluate(FIXTURE, False)
    page.goto(BASE + '/')
    page.wait_for_function('window.fixtureReady')
    expect(page.locator('.topbar')).to_be_visible()
    expect(page.locator('#scene canvas').first).to_be_visible()
    expect(page.locator('[data-memorial]')).to_be_hidden()
    page.get_by_role('button', name='Notifications').click()
    expect(page.get_by_role('region', name='Notifications')).to_be_visible()
    fading = page.evaluate('''async () => {
      await fixtureApp.change(state => {
        state.mind.life.attributes.health = 0;
        return state;
      }, {preserveGameplay: true});
      await fixtureApp.refreshState();
      const {inert} = document.querySelector('.dashboard-chrome');
      return inert && fixtureApp.frame === null &&
        document.querySelector('#app').classList.contains('neural-legacy-entering');
    }''')
    assert fading, 'Death should synchronously suspend rendering and disable Dashboard focus'
    assert_legacy(page)
    expect(page.locator('[data-legacy-preserved]')).to_be_visible()
    assert page.evaluate('''async () => {
      location.hash = 'development';
      fixtureApp.schedule();
      await new Promise(resolve => requestAnimationFrame(resolve));
      return fixtureApp.primaryView === 'legacy' && fixtureApp.frame === null;
    }''')
    archive = page.evaluate(ARCHIVE, fixture['id'])
    assert archive['hasPrivateKey'] and archive['publicKey'] == fixture['key']
    assert archive['memories'] == [fixture['memory']]
    assert archive['id'] == archive['activeId'] == fixture['id']

    # Reload through the real bootstrap. Watch for Dashboard reveal even for one frame.
    context.unroute('**/js/bootstrap.js')
    page.add_init_script('''() => {
      window.dashboardRevealed = false;
      new MutationObserver(records => {
        if (records.some(({target}) => target.matches?.('.dashboard-chrome') &&
          !target.classList.contains('is-hidden'))) window.dashboardRevealed = true;
      }).observe(document, {subtree:true, attributes:true, attributeFilter:['class']});
    }''')
    page.reload()
    assert_legacy(page)
    assert not page.evaluate('window.dashboardRevealed')
    expect(page.locator('[data-memorial]')).to_have_css('animation-name', 'none')
    page.keyboard.press('Tab')
    page.keyboard.press('Enter')
    expect(page.locator('#onboarding')).to_be_visible()
    expect(page.locator('[data-memorial]')).to_be_hidden()
    page.locator('[data-next]').click()
    for pathway in ['Developer', 'Social', 'Researcher']:
        page.locator(f'[data-pathway="{pathway}"]').click()
    page.locator('[data-next]').click()
    page.locator('[data-next]').click()
    page.locator('#mindling-name').fill('Next Mindling')
    page.locator('[data-next]').click()
    page.locator('[data-create]').click()
    expect(page.locator('#onboarding')).to_be_hidden(timeout=15000)
    expect(page.locator('.topbar')).to_be_visible()
    after = page.evaluate(ARCHIVE, fixture['id'])
    assert after['activeId'] != fixture['id'] and after['id'] == fixture['id']
    assert after['publicKey'] == archive['publicKey'] and after['hasPrivateKey']
    assert after['memories'] == archive['memories'] and after['death'] == archive['death']
    assert not errors, errors
    print('PASS live death, hidden controls, paused rendering, reload, keyboard onboarding, and retained identity/memory')
    context.close()


def layout(browser, name, viewport):
    context, page, errors = new_page(browser, viewport=viewport, reduced_motion='reduce')
    page.evaluate(FIXTURE, True)
    page.goto(BASE + '/')
    assert_legacy(page)
    expect(page.locator('[data-memorial-age]')).to_have_text('NC 0004')
    expect(page.locator('[data-memorial-span]')).to_have_text('3 days')
    expect(page.locator('[data-memorial-dates] time').first).to_have_attribute('datetime', '2026-11-29')
    expect(page.locator('[data-memorial-dates] time').last).to_have_attribute('datetime', '2026-12-02')
    expect(page.locator('[data-memorial]')).to_have_css('animation-name', 'none')
    assert page.evaluate('''() => {
      const root = document.querySelector('[data-memorial]');
      return root.scrollWidth === root.clientWidth;
    }''')
    if name != 'tablet':
        capture(page, f'neural-legacy-{name}.png')
    if name == 'mobile':
        page.set_viewport_size({'width': 320, 'height': 420})
        page.wait_for_function('''() => {
            const root = document.querySelector('[data-memorial]');
            return root.scrollHeight > root.clientHeight;
        }''')
        page.locator('[data-new-mindling]').scroll_into_view_if_needed()
        expect(page.locator('[data-new-mindling]')).to_be_in_viewport()
    assert not errors, errors
    print(f'PASS {name} layout, persisted dates and age, reduced motion')
    context.close()


def sandbox(browser):
    context, page, errors = new_page(browser, viewport={'width': 1150, 'height': 800}, reduced_motion='reduce')
    page.on('dialog', lambda dialog: dialog.accept())
    page.goto(BASE + '/?stage-preview=1')
    page.locator('[data-sandbox="new"]').click()
    expect(page.locator('.mindling-id')).not_to_be_empty()
    page.locator('.sandbox-controls > summary').click()
    page.locator('[data-hours="168"]').click()
    assert_legacy(page)
    expect(page.locator('.sandbox-controls')).to_be_hidden()
    expect(page.locator('[data-legacy-preserved]')).to_be_hidden()
    expect(page.locator('[data-memorial]')).to_have_css('animation-name', 'none')
    page.locator('[data-new-mindling]').click()
    expect(page.locator('[data-memorial]')).to_be_hidden()
    expect(page.locator('.topbar')).to_be_visible()
    assert not errors, errors
    print('PASS isolated Stage Preview death and replacement without an archive claim')
    context.close()


if __name__ == '__main__':
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
        production(browser)
        layout(browser, 'desktop', {'width': 1440, 'height': 900})
        layout(browser, 'tablet', {'width': 820, 'height': 850})
        layout(browser, 'mobile', {'width': 390, 'height': 844})
        sandbox(browser)
        browser.close()
