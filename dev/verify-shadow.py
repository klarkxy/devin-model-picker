# Shadow-DOM picker verification against dev/shadow-harness.html.
import sys, threading, http.server, functools, os, glob
from playwright.sync_api import sync_playwright

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

def chromium_launch_kwargs():
    override = os.environ.get('DMP_CHROMIUM')
    if override:
        return {'executable_path': override}
    cand = sorted(glob.glob(r'T:/Caches/Playwright/chromium_headless_shell-*/chrome-headless-shell-win64/chrome-headless-shell.exe')
        + glob.glob(r'C:/Users/27837/AppData/Local/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-win64/chrome-headless-shell.exe'))
    if cand:
        return {'executable_path': cand[-1]}
    return {}

PORT = 8936
os.chdir(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))  # repo root
handler = functools.partial(http.server.SimpleHTTPRequestHandler)
server = http.server.HTTPServer(('127.0.0.1', PORT), handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
BASE = 'http://127.0.0.1:%d/dev/shadow-harness.html' % PORT
SHOTS = 'dev/screenshots'
os.makedirs(SHOTS, exist_ok=True)
errors = []
results = []

def check(name, cond, extra=''):
    results.append((name, bool(cond), extra))
    print(('PASS' if cond else 'FAIL'), name, extra)

with sync_playwright() as pw:
    browser = pw.chromium.launch(**chromium_launch_kwargs())
    ctx = browser.new_context(viewport={'width': 1000, 'height': 820})
    page = ctx.new_page()
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(BASE)
    page.wait_for_timeout(300)
    page.evaluate("localStorage.clear()")
    page.reload()
    page.wait_for_timeout(600)

    trigger = '#shadow-trigger'
    panel = '.dmp-panel'
    menu = '[data-native-menu]'

    bound = page.evaluate("""document.getElementById('shadow-host').shadowRoot
      .querySelector('#shadow-trigger').hasAttribute('data-dmp-bound')""")
    check('trigger inside late shadow root gets data-dmp-bound', bound)

    page.click(trigger)
    page.wait_for_selector(panel + '.dmp-open', timeout=3000)
    check('clicking shadow trigger opens card panel', page.locator(panel + '.dmp-open').count() == 1)
    check('native menu did not open', page.locator(menu).count() == 0)
    check('panel is dark with dark shadow host', page.locator(panel + '.dmp-dark').count() == 1)
    page.wait_for_timeout(300)
    check('panel still open 300ms after click', page.locator(panel + '.dmp-open').count() == 1)
    page.screenshot(path=SHOTS + '/shadow-panel.png', clip=page.locator(panel).bounding_box())

    page.mouse.click(20, 200)
    page.wait_for_timeout(300)
    check('clicking outside closes panel', page.locator(panel).count() == 0,
        str(page.locator(panel).count()))

    page.click(trigger)
    page.wait_for_selector(panel + '.dmp-open', timeout=3000)
    page.click(trigger)
    page.wait_for_timeout(300)
    check('second trigger click closes panel without reopening', page.locator(panel).count() == 0,
        str(page.locator(panel).count()))
    check('second trigger click does not open native menu', page.locator(menu).count() == 0)

    page.click(trigger)
    page.wait_for_selector(panel + '.dmp-open', timeout=3000)
    page.click('#composer', position={'x': 5, 'y': 5})
    page.wait_for_timeout(300)
    check('clicking the composer inside the shadow root closes panel', page.locator(panel).count() == 0,
        str(page.locator(panel).count()))

    page.click('#trigger-icon')
    page.wait_for_timeout(300)
    check('clicking the nested-shadow icon in the trigger opens card panel', page.locator(panel + '.dmp-open').count() == 1)
    check('nested-shadow icon click does not open native menu', page.locator(menu).count() == 0)
    page.click('#trigger-icon')
    page.wait_for_timeout(300)
    check('second icon click closes panel without reopening', page.locator(panel).count() == 0,
        str(page.locator(panel).count()))
    check('second icon click does not open native menu', page.locator(menu).count() == 0)

    page.click(trigger, modifiers=['Alt'])
    page.wait_for_selector(menu, timeout=3000)
    menu_in_root = page.evaluate("""!!document.getElementById('shadow-host').shadowRoot
      .querySelector('[data-native-menu]')""")
    check('Alt+click opens native menu inside same root', menu_in_root)
    check('Alt+click does not open panel', page.locator(panel).count() == 0)
    page.locator(menu + ' [role=menuitem]').first.click()
    page.wait_for_timeout(300)

    page.click(trigger)
    page.wait_for_selector(panel + '.dmp-open', timeout=3000)
    page.locator('.dmp-classic').click()
    page.wait_for_selector(menu, timeout=3000)
    page.wait_for_timeout(300)
    adjacent = page.evaluate("""(() => {
      const root = document.getElementById('shadow-host').shadowRoot;
      const trigger = root.querySelector('#shadow-trigger');
      const sw = root.querySelector('[data-dmp-native-switch]');
      return sw && (trigger.nextElementSibling === sw || trigger.previousElementSibling === sw) ? sw : null;
    })()""") is not None
    check('classic view inserts adjacent switch inside root', adjacent)
    font_size = page.evaluate("""(() => {
      const sw = document.getElementById('shadow-host').shadowRoot.querySelector('[data-dmp-native-switch]');
      return sw ? getComputedStyle(sw).fontSize : '';
    })()""")
    check('adopted stylesheet styles shadow switch', font_size == '10px', font_size)
    plain_sheets = page.evaluate("document.getElementById('plain-host').shadowRoot.adoptedStyleSheets.length")
    check('unrelated shadow root gets no picker CSS', plain_sheets == 0, str(plain_sheets))
    page.screenshot(path=SHOTS + '/shadow-classic-switch.png')

    page.evaluate("""document.getElementById('shadow-host').shadowRoot
      .querySelector('[data-dmp-native-switch]').click()""")
    page.wait_for_selector(panel + '.dmp-open', timeout=3000)
    check('adjacent switch restores cards panel', page.locator(panel + '.dmp-open').count() == 1)

    pre_bound = page.evaluate("""document.getElementById('pre-host').shadowRoot
      .querySelector('#pre-trigger').hasAttribute('data-dmp-bound')""")
    check('pre-existing shadow root trigger binds', pre_bound)
    page.mouse.click(20, 200)
    page.wait_for_timeout(300)
    page.click('#pre-trigger')
    page.wait_for_selector(panel + '.dmp-open', timeout=3000)
    check('clicking pre-existing root trigger opens card panel', page.locator(panel + '.dmp-open').count() == 1)
    check('pre-existing root trigger click does not open native menu', page.locator(menu).count() == 0)
    page.click('#pre-trigger')
    page.wait_for_timeout(300)
    check('second pre-existing root trigger click closes panel', page.locator(panel).count() == 0,
        str(page.locator(panel).count()))

    cdp = ctx.new_cdp_session(page)
    def live_shadow_roots():
        cdp.send('HeapProfiler.collectGarbage')
        proto = cdp.send('Runtime.evaluate', {'expression': 'ShadowRoot.prototype', 'objectGroup': 'dmp-gc'})
        found = cdp.send('Runtime.queryObjects', {'prototypeObjectId': proto['result']['objectId'], 'objectGroup': 'dmp-gc'})
        count = cdp.send('Runtime.callFunctionOn', {'objectId': found['objects']['objectId'],
            'functionDeclaration': 'function() { return this.length; }', 'returnByValue': True})['result']['value']
        cdp.send('Runtime.releaseObjectGroup', {'objectGroup': 'dmp-gc'})
        return count
    roots_before = live_shadow_roots()
    page.evaluate('''() => { for (let i = 0; i < 200; i++) {
      const host = document.createElement('div');
      document.body.appendChild(host);
      host.attachShadow({ mode: 'open' });
      host.remove();
    } }''')
    page.wait_for_timeout(300)
    roots_after = live_shadow_roots()
    check('200 dropped shadow roots are garbage collected', roots_after <= roots_before,
        '%d -> %d' % (roots_before, roots_after))

    check('no console errors', len(errors) == 0, '; '.join(errors[:5]))
    browser.close()

server.shutdown()
fails = [r for r in results if not r[1]]
print('\n%d/%d passed' % (len(results) - len(fails), len(results)))
sys.exit(1 if fails else 0)
