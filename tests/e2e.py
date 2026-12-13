"""End-to-end tests for Kratos Gym against a fake Firebase (no network, no real project).

Run:  pip install playwright && python -m playwright install chromium && python tests/e2e.py
Exits non-zero if any check fails. Used by .github/workflows/deploy.yml before every deploy.
"""
import asyncio, datetime as dt, functools, json, os, shutil, sys, tempfile, threading
from urllib.parse import unquote
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.async_api import async_playwright
sys.stdout.reconfigure(encoding='utf-8')  # names and ₹ in failure output

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = tempfile.mkdtemp(prefix='kratos-site-')
shutil.copytree(os.path.join(ROOT, 'public'), SITE, dirs_exist_ok=True)
# A theme accent different from the default CSS proves the theme is read from the env config.
TEST_ACCENT = '#C81D35'
def config_js(scan):
    return ("window.KRATOS_ENV={name:'test',firebase:{apiKey:'fake',authDomain:'fake',projectId:'fake',appId:'fake'},"
            f"theme:{{name:'Kratos Gym',accent:'{TEST_ACCENT}',accentDark:'#A61B2E',accentText:'#FF6B7D',logoText:'KRATOS'}},scan:{scan}}};")
SCAN_ON = "{enabled:true,recaptchaKey:'fake-site-key',model:'gemini-3.8-flash'}"
with open(os.path.join(SITE, 'config.js'), 'w') as f:
    f.write(config_js(SCAN_ON))
FAKE = {n: open(os.path.join(ROOT, 'tests', 'fake', n)).read() for n in os.listdir(os.path.join(ROOT, 'tests', 'fake'))}

_HDR = {h['key']: h['value'] for r in json.load(open(os.path.join(ROOT, 'firebase.json')))['hosting']['headers']
        if r['source'] == '/' for h in r['headers']}

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def end_headers(self):
        # same Content-Security-Policy as production, so a blocked script fails the tests
        if self.path.split('?')[0] in ('/', '/index.html', '/join.html') and 'Content-Security-Policy' in _HDR:
            self.send_header('Content-Security-Policy', _HDR['Content-Security-Policy'])
        super().end_headers()
srv = ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=SITE))
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{srv.server_address[1]}/'

async def fake_sdk(route):
    await route.fulfill(status=200, body=FAKE[route.request.url.rsplit('/', 1)[1]],
                        headers={'content-type': 'application/javascript', 'access-control-allow-origin': '*'})

RESULTS = []
def check(name, cond, extra=''):
    RESULTS.append((name, bool(cond)))
    print(('PASS ' if cond else 'FAIL ') + name + (f'  [{extra}]' if extra and not cond else ''))

async def new_page(b, sw=False, mobile=False, **kw):
    ctx = await b.new_context(viewport={'width': 412 if mobile else 1100, 'height': 900},
                              service_workers='allow' if sw else 'block', accept_downloads=True, **kw)
    await ctx.route('https://www.gstatic.com/firebasejs/**', fake_sdk)
    pg = await ctx.new_page()
    pg.dialogs = []
    def on_dialog(d):
        pg.dialogs.append(d.message)
        asyncio.ensure_future(d.accept('ERASE') if d.type == 'prompt' else d.accept())
    pg.on('dialog', on_dialog)
    pg.errors = []
    pg.on('pageerror', lambda e: pg.errors.append(str(e)))
    pg.on('console', lambda m: pg.errors.append(m.text) if m.type == 'error' and 'Content Security Policy' in m.text else None)
    return ctx, pg

async def sign_in(pg):
    await pg.goto(URL); await pg.wait_for_timeout(300)
    await pg.click('text=Sign in with Google'); await pg.wait_for_timeout(400)
    await pg.evaluate("window.__opened=[];window.open=u=>{window.__opened.push(u)};0")

async def signed_in_with_sample(pg):
    await sign_in(pg)
    await pg.click('text=Load sample data'); await pg.wait_for_timeout(300)

fs = lambda pg: pg.evaluate('JSON.parse(localStorage.fakefs||"{}")')
members = lambda d: {k.split('/')[-1]: v for k, v in d.items() if '/members/' in k}
payments = lambda d: {k.split('/')[-1]: v for k, v in d.items() if '/payments/' in k}
def member_named(d, name):
    return next((i, v) for i, v in members(d).items() if v['name'] == name)
opened = lambda pg: pg.evaluate('window.__opened')

async def core(b):
    ctx, pg = await new_page(b)
    await pg.goto(URL); await pg.wait_for_timeout(300)
    check('signed-out gate shown', await pg.locator('text=Sign in with Google').count() == 1)
    check('gate says Kratos Gym', await pg.locator('text=Welcome to Kratos Gym').count() == 1)
    check('nav hidden before sign-in', not await pg.locator('nav').is_visible())
    check('TEST tag in header', (await pg.inner_text('#envtag')) == 'TEST')
    check('title from theme', await pg.title() == 'Kratos Gym (test)', await pg.title())
    acc = await pg.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()")
    check('theme accent applied as CSS custom property', acc.lower() == TEST_ACCENT.lower(), acc)
    meta = await pg.evaluate("document.querySelector('meta[name=theme-color]').content")
    check('theme accent applied to meta theme-color', meta.lower() == TEST_ACCENT.lower(), meta)
    check('logo text from theme', (await pg.inner_text('#brand')) == 'KRATOS')
    await pg.click('text=Sign in with Google'); await pg.wait_for_timeout(400)
    check('empty account -> add first member', await pg.locator('text=Add your first member').count() == 1)
    check('no attendance or batch screens', await pg.locator('nav button').count() == 5
          and await pg.locator('nav >> text=Today').count() == 0 and await pg.locator('text=batch').count() == 0)
    await pg.click('text=Load sample data'); await pg.wait_for_timeout(300)
    d = await fs(pg)
    check('sample data written to studios/kratos', len(members(d)) == 9 and 'studios/kratos' in d)
    check('settings hold the seeded plans', [(p['id'], p['price'], p['days'], p['joinFee']) for p in d['studios/kratos']['plans']]
          == [('monthly', 1000, 30, 1000), ('quarterly', 3000, 90, 0), ('half', 5000, 180, 0), ('year', 9000, 365, 0)])
    check('paidUntil stored on member documents', sum(bool(v.get('paidUntil')) for v in members(d).values()) == 8)
    ops0 = await pg.evaluate('window.__ops')
    await pg.click('nav >> text=Members'); await pg.locator('#s-list .item').first.click()
    await pg.click('[data-act=member-edit]'); await pg.fill('textarea[name=notes]', 'morning batch'); await pg.click('dialog button.primary'); await pg.wait_for_timeout(200)
    check('one edit = exactly 1 write', await pg.evaluate('window.__ops') - ops0 == 1, await pg.evaluate('window.__ops') - ops0)
    await pg.click('nav >> text=To collect'); await pg.click('nav >> text=Settings'); await pg.wait_for_timeout(200)
    check('no write loop after snapshots', await pg.evaluate('window.__ops') - ops0 == 1)
    w = await pg.evaluate("document.querySelector('main .card').getBoundingClientRect().width")
    check('layout: settings card spans the page', w > 600, f'width={w}')
    await pg.reload(); await pg.wait_for_timeout(500); await pg.click('nav >> text=Members')
    check('data persists after reload', await pg.locator('#s-list .item').count() == 9)
    check('wording: members, not the old word', await pg.locator('text=9 members').count() == 1)
    await pg.evaluate("window.__fakeRemote('studios/kratos/members/zzremote',{name:'Remote Riya',phone:'',joined:'2026-01-01',planId:'monthly',paidUntil:null,notes:'',active:true})")
    await pg.wait_for_timeout(200)
    check('remote change appears live', await pg.locator('text=Remote Riya').count() == 1)
    inp = await pg.evaluate_handle("document.getElementById('s-search')")
    await pg.type('#s-search', 'Rem', delay=30)
    check('search: input not rebuilt while typing', await pg.evaluate("i=>i===document.getElementById('s-search')", inp))
    check('search: filters list', await pg.locator('#s-list .item').count() == 1)
    await pg.fill('#s-search', ''); await pg.dispatch_event('#s-search', 'input')
    await pg.locator('#s-list .item').first.click(); await pg.click('[data-act=member-edit]'); await pg.wait_for_timeout(100)
    await pg.evaluate("window.__fakeRemote('studios/kratos/members/zzremote2',{name:'Another',phone:'',joined:'2026-01-01',planId:'monthly',paidUntil:null,notes:'',active:true})")
    await pg.fill('textarea[name=notes]', 'edited during sync'); await pg.click('dialog button.primary'); await pg.wait_for_timeout(200)
    check('edit during remote update saved', any(v.get('notes') == 'edited during sync' for v in members(await fs(pg)).values()))
    await pg.click('[data-act=member-edit]')
    await pg.evaluate("window.__realConfirm=window.confirm;window.confirm=m=>{window.__lastConfirm=m;return false}")
    await pg.click('[data-act=member-delete]')
    check('delete prompt says "Mark as left"', 'Mark as left' in (await pg.evaluate('window.__lastConfirm||""')))
    await pg.keyboard.press('Escape')
    await pg.evaluate("window.confirm=window.__realConfirm")
    await pg.click('nav >> text=Settings')
    await pg.fill('#set-msg', 'Hi {name}, {amount} due, ends {expiry}'); await pg.dispatch_event('#set-msg', 'change'); await pg.wait_for_timeout(100)
    check('reminder template synced', (await fs(pg))['studios/kratos'].get('waTemplate') == 'Hi {name}, {amount} due, ends {expiry}')
    await pg.fill('#set-receipt', 'Got {amount}, until {expiry}'); await pg.dispatch_event('#set-receipt', 'change'); await pg.wait_for_timeout(100)
    check('receipt template synced', (await fs(pg))['studios/kratos'].get('receiptTemplate') == 'Got {amount}, until {expiry}')
    await pg.click('text=Advanced'); await pg.click('text=Erase all data'); await pg.wait_for_timeout(300)
    check('erase deletes cloud docs', not members(await fs(pg)))
    await pg.click('nav >> text=Settings'); await pg.click('text=Sign out'); await pg.wait_for_timeout(500)
    check('sign out -> gate', await pg.locator('text=Sign in with Google').count() == 1)
    await pg.evaluate("localStorage.setItem('fake-deny','1');localStorage.setItem('fake-email','stranger@gmail.com')")
    await pg.click('text=Sign in with Google'); await pg.wait_for_timeout(300)
    check('stranger gets No access', await pg.locator('text=No access').count() == 1)
    check('no JS errors (core)', not pg.errors, pg.errors[:2])
    await ctx.close()

async def collect(b):
    # Sample data is built relative to today: Divya +1, Vikram +2, Neha +3 days left, Rahul ends today,
    # Sana 1 day and Karan (no phone) 12 days overdue, Imran never paid, Arjun and Pooja active.
    ctx, pg = await new_page(b)
    await pg.clock.install(time='2026-01-30T10:00:00')
    await signed_in_with_sample(pg)
    names = lambda sel: pg.locator(f'{sel} + .list .item .link').all_inner_texts()
    check('Expiring in 3 days list', await names('#l-soon') == ['Divya Nair', 'Vikram Rao', 'Neha Kulkarni'], await names('#l-soon'))
    check('Expires today list', await names('#l-today') == ['Rahul Menon'], await names('#l-today'))
    check('Expired list', await names('#l-expired') == ['Sana Qureshi', 'Karan Gill'], await names('#l-expired'))
    check('Not paid yet list', await names('#l-new') == ['Imran Khan'], await names('#l-new'))
    check('active members are not listed', await pg.locator('main .link', has_text='Arjun Shetty').count() == 0)
    check('expired rows show days overdue', await pg.locator('text=12 days overdue').count() == 1 and await pg.locator('text=1 day overdue').count() == 1)
    check('expiring rows show days left', await pg.locator('text=3 days left').count() == 1)
    check('sample paidUntil matches the spec maths', member_named(await fs(pg), 'Rahul Menon')[1]['paidUntil'] == '2026-01-30')
    # reminder queue: one chat at a time
    check('reminder count leaves out members without a phone', 'Send reminders (5)' in await pg.inner_text('[data-act=remind-all]') and await pg.locator('main >> text=1 without a phone').count() == 1)
    await pg.click('[data-act=remind-all]'); await pg.wait_for_timeout(100)
    check('queue: starts at 1 of 5 with the most urgent', (await pg.inner_text('#q-pos')) == '1 of 5' and (await pg.inner_text('#q-name')) == 'Rahul Menon')
    check('queue: nothing opened before tapping', await opened(pg) == [])
    await pg.click('[data-act=q-open]'); await pg.wait_for_timeout(100)
    o = await opened(pg); msg = unquote(o[-1]) if o else ''
    check('queue: opens exactly one WhatsApp chat', len(o) == 1 and o[0].startswith('https://wa.me/919876500004?text='), o)
    check('queue: template variables filled', 'Hi Rahul Menon' in msg and '₹1,000' in msg and '30 Jan 2026' in msg and '{' not in msg, msg)
    await pg.click('[data-act=q-next]'); await pg.wait_for_timeout(100)
    check('queue: Next moves on without opening', (await pg.inner_text('#q-name')) == 'Divya Nair' and len(await opened(pg)) == 1)
    await pg.click('[data-act=q-next]')                      # Skip Divya
    for _ in range(3):                                     # Vikram, Neha, Sana
        await pg.click('[data-act=q-open]'); await pg.click('[data-act=q-next]'); await pg.wait_for_timeout(50)
    await pg.wait_for_timeout(100)
    check('queue: summary at the end', await pg.locator('dialog >> text=4 chats opened, 1 skipped').count() == 1)
    check('queue: 4 chats opened in total', len(await opened(pg)) == 4)
    await pg.click('dialog [data-act=dlg-close]')
    # date rollover while the app stays open: Rahul moves from "today" to "expired", Divya to "today"
    await pg.clock.set_system_time('2026-01-31T09:00:00')
    await pg.evaluate("document.dispatchEvent(new Event('visibilitychange'))"); await pg.wait_for_timeout(200)
    check('date rollover moves members between lists', await names('#l-expired') == ['Rahul Menon', 'Sana Qureshi', 'Karan Gill'] and await names('#l-today') == ['Divya Nair'])
    check('no JS errors (collect)', not pg.errors, pg.errors[:2])
    await ctx.close()

async def billing(b):
    ctx, pg = await new_page(b)
    await pg.clock.install(time='2026-01-01T10:00:00')
    await sign_in(pg)
    await pg.click('main [data-act=member-new]'); await pg.fill('input[name=name]', 'Test Member'); await pg.fill('input[name=phone]', '98765 11111')
    await pg.click('dialog button.primary'); await pg.wait_for_timeout(200)
    mid, m = member_named(await fs(pg), 'Test Member')
    check('new member saved with plan and no paidUntil', m['planId'] == 'monthly' and m['paidUntil'] is None and m['joined'] == '2026-01-01')
    await pg.click('nav >> text=Members'); await pg.click(f"[data-act=open-member][data-id='{mid}']"); await pg.click('main [data-act=pay]')
    check('payment: amount and joining fee prefilled', await pg.input_value('#pay-amount') == '1000' and await pg.input_value('#pay-join') == '1000')
    check('payment: shows new paid-until before saving', (await pg.inner_text('#pay-until')) == '30 Jan 2026')
    check('receipt checkbox offered, unticked', not await pg.locator('dialog input[name=receipt]').is_checked())
    await pg.click('dialog button.primary'); await pg.wait_for_timeout(200)
    d = await fs(pg); ps = [p for p in payments(d).values() if p['memberId'] == mid]
    check('Monthly first payment -> two records (1000 + 1000)', sorted((p['kind'], p['amount']) for p in ps) == [('join', 1000), ('plan', 1000)], ps)
    check('paidUntil 2026-01-30 on the member', members(d)[mid]['paidUntil'] == '2026-01-30')
    # early renewal on 2026-01-25
    await pg.clock.set_system_time('2026-01-25T10:00:00')
    await pg.evaluate("document.dispatchEvent(new Event('visibilitychange'))"); await pg.wait_for_timeout(200)
    await pg.click('main [data-act=pay]')
    check('second payment: no joining fee field', await pg.locator('#pay-join').count() == 0)
    px = await pg.evaluate("(()=>{const d=document.getElementById('dlg'),x=d.querySelector('.dlg-x');return [!!x&&x.getAttribute('aria-label'),document.activeElement.classList.contains('dlg-x')]})()")
    check('every dialog has a close X that does not steal focus', px == ['Close', False], px)
    check('early renewal preview -> 1 Mar 2026', (await pg.inner_text('#pay-until')) == '1 Mar 2026')
    # late payment date restarts at the payment date
    await pg.fill('#pay-date', '2026-04-10'); await pg.dispatch_event('#pay-date', 'input')
    check('late renewal preview restarts at payment date', (await pg.inner_text('#pay-until')) == '9 May 2026' and '10 Apr 2026' in await pg.inner_text('#pay-summary'))
    await pg.fill('#pay-date', '2026-01-25'); await pg.dispatch_event('#pay-date', 'input')
    await pg.select_option('#pay-plan', 'quarterly')
    check('switching plan refills the amount', await pg.input_value('#pay-amount') == '3000')
    check('Quarterly preview -> 90 days', (await pg.inner_text('#pay-until')) == '30 Apr 2026')
    await pg.select_option('#pay-plan', 'monthly')
    await pg.check('dialog input[name=receipt]')
    await pg.click('dialog button.primary'); await pg.wait_for_timeout(200)
    d = await fs(pg); ps = [p for p in payments(d).values() if p['memberId'] == mid]
    check('second payment -> one record', len(ps) == 3 and members(d)[mid]['paidUntil'] == '2026-03-01')
    o = await opened(pg)
    check('receipt opens WhatsApp with paid-until', bool(o) and 'Received' in unquote(o[-1]) and '1 Mar 2026' in unquote(o[-1]), o[-1:])
    check('only the latest payment and the joining fee can be undone', await pg.locator('[data-act=pay-undo]').count() == 2)
    await pg.locator('[data-act=pay-undo]').first.click(); await pg.wait_for_timeout(200)
    d = await fs(pg)
    check('undo restores the previous paidUntil', members(d)[mid]['paidUntil'] == '2026-01-30' and len([p for p in payments(d).values() if p['memberId'] == mid]) == 2)
    # Quarterly member: no joining fee record
    await pg.click('nav >> text=Members'); await pg.click('[data-act=member-new]'); await pg.fill('input[name=name]', 'Quarter Q')
    await pg.select_option('select[name=planId]', 'quarterly'); await pg.click('dialog button.primary'); await pg.wait_for_timeout(200)
    qid, _ = member_named(await fs(pg), 'Quarter Q')
    await pg.click(f"[data-act=open-member][data-id='{qid}']"); await pg.click('main [data-act=pay]')
    check('Quarterly: joining fee prefilled as 0', await pg.input_value('#pay-join') == '0')
    await pg.click('dialog button.primary'); await pg.wait_for_timeout(200)
    d = await fs(pg); qp = [p for p in payments(d).values() if p['memberId'] == qid]
    check('Quarterly -> one record, 90 days', len(qp) == 1 and qp[0]['kind'] == 'plan' and members(d)[qid]['paidUntil'] == '2026-04-24', qp)
    # existing member who paid before the app
    await pg.click('nav >> text=Members'); await pg.click('[data-act=member-new]'); await pg.fill('input[name=name]', 'Old Timer')
    await pg.fill('input[name=paidUntil]', '2026-02-05'); await pg.click('dialog button.primary'); await pg.wait_for_timeout(200)
    check('typed-in paid-until saved', member_named(await fs(pg), 'Old Timer')[1]['paidUntil'] == '2026-02-05')
    # plan edited in settings -> new price used in the payment dialog
    await pg.click('nav >> text=Settings'); await pg.click("[data-act=plan-edit][data-id='monthly']")
    await pg.fill('input[name=price]', '1200'); await pg.click('dialog button.primary'); await pg.wait_for_timeout(200)
    check('plan edit synced to settings', (await fs(pg))['studios/kratos']['plans'][0]['price'] == 1200)
    await pg.click('nav >> text=Members'); await pg.click(f"[data-act=open-member][data-id='{mid}']"); await pg.click('main [data-act=pay]')
    check('payment dialog uses the edited price', await pg.input_value('#pay-amount') == '1200')
    await pg.keyboard.press('Escape')
    # member whose plan no longer exists falls back to the first plan
    v = members(await fs(pg))[mid]; v['planId'] = 'gone'
    await pg.evaluate(f"window.__fakeRemote('studios/kratos/members/{mid}',{json.dumps(v)})"); await pg.wait_for_timeout(200)
    await pg.click('main [data-act=pay]')
    check('missing plan falls back to the first plan', await pg.evaluate("document.getElementById('pay-plan').value") == 'monthly')
    await pg.keyboard.press('Escape')
    # a ₹0 payment asks first (tests accept every dialog, so it still saves)
    await pg.click('main [data-act=pay]'); await pg.fill('#pay-amount', '0'); n0 = len(pg.dialogs)
    await pg.click('dialog >> text=Save payment'); await pg.wait_for_timeout(150)
    check('a zero payment asks before saving', any('Save a payment of ₹0' in m for m in pg.dialogs[n0:]), pg.dialogs[n0:])
    # two devices offline both extended from the same paidUntil: the app moves the second cover period
    pays = [(k, v) for k, v in payments(await fs(pg)).items() if v['memberId'] == mid and v['kind'] == 'plan']
    k, last = max(pays, key=lambda kv: kv[1]['coverEnd'])
    dup = dict(last); await pg.evaluate(f"window.__fakeRemote('studios/kratos/payments/zzdup',{json.dumps(dup)})"); await pg.wait_for_timeout(300)
    span = (dt.date.fromisoformat(last['coverEnd']) - dt.date.fromisoformat(last['coverStart'])).days + 1
    want = (dt.date.fromisoformat(last['coverEnd']) + dt.timedelta(days=span)).isoformat()
    after = members(await fs(pg))[mid]['paidUntil']
    check('offline double payment: both months count after sync', after == want, f'{after} != {want}')
    await pg.click('nav >> text=Settings'); await pg.click('text=Reports & income')
    async with pg.expect_download() as dl: await pg.click('[data-act=csv-pay]')
    check('payments CSV downloads', (await dl.value).suggested_filename == 'kratos-payments.csv')
    async with pg.expect_download() as dl: await pg.click('[data-act=csv-members]')
    check('members CSV downloads', (await dl.value).suggested_filename == 'kratos-members.csv')
    # names typed as formulas must not run in Excel; emoji names keep readable initials
    for i, nm in (('evil', '=1+1'), ('emo', '🏋️ Ravi')):
        await pg.evaluate(f"window.__fakeRemote('studios/kratos/members/{i}',{json.dumps({'name': nm, 'phone': '', 'joined': '2026-01-01', 'planId': 'monthly', 'paidUntil': None, 'notes': '', 'active': True})})")
    await pg.wait_for_timeout(200)
    async with pg.expect_download() as dl: await pg.click('[data-act=csv-members]')
    text = open(await (await dl.value).path(), encoding='utf-8-sig').read()
    check('CSV escapes a name that looks like a formula', "\n'=1+1," in text and '\n=1+1' not in text)
    await pg.click('nav >> text=Members')
    check('emoji name gets letter initials', 'R' == (await pg.locator('main .item', has_text='Ravi').locator('.av').inner_text()))
    n_all = await pg.locator('main .item').count()
    await pg.fill('#s-search', 'zzzz'); await pg.wait_for_timeout(100)
    await pg.click('main [data-act=search-clear]'); await pg.wait_for_timeout(100)
    sv, ni = await pg.input_value('#s-search'), await pg.locator('main .item').count()
    check('Clear search brings the list back', sv == '' and ni == n_all > 0, (sv, ni, n_all))
    await pg.click('nav >> text=Settings'); await pg.click('text=Reports & income')
    check('income: 12 month bars', await pg.locator('.barc').count() == 12)
    check('no JS errors (billing)', not pg.errors, pg.errors[:2])
    await ctx.close()

async def resilience(b):
    # splash: no request for a Durlin mark that isn't there; header fades in afterwards
    ctx, pg = await new_page(b)
    await pg.goto(URL); await pg.wait_for_timeout(600)
    ha = await pg.evaluate("getComputedStyle(document.querySelector('header')).animationName")
    check('header fades in after the splash', 'hdr' in ha, ha)
    await ctx.close()
    # first open offline with empty cache must not look like an empty account
    ctx, pg = await new_page(b)
    await pg.goto(URL)
    await pg.evaluate("localStorage.setItem('fakefs',JSON.stringify({'studios/kratos/members/x':{name:'X',planId:'monthly',active:true}}));localStorage.setItem('fake-user',JSON.stringify({email:'a@b.c'}));localStorage.setItem('fake-offline','1');localStorage.setItem('fake-empty-cache','1')")
    await pg.reload(); await pg.wait_for_timeout(500)
    sp = await pg.evaluate("(()=>{const s=document.querySelector('.splash');if(!s)return null;const by=s.querySelector('.splash-by');return [getComputedStyle(document.querySelector('header')).display,!!s.querySelector('img.splash-logo'),by&&by.innerText.replace(/\\s+/g,' ').trim(),!!document.querySelector('.gate')]})()")
    dm = await pg.evaluate("(()=>{const i=document.querySelector('.splash-by img');return i&&[i.complete&&i.naturalWidth>0,i.getBoundingClientRect().width]})()")
    check('splash shows the Durlin mark at 18px', dm is not None and dm[0] and 16 <= dm[1] <= 18, dm)
    check('loading shows a logo splash with Powered by Durlin, no header or card', sp is not None and sp[0] == 'none' and sp[1] and sp[2] == 'Powered by Durlin' and not sp[3], sp)
    check('offline + empty cache: no fake empty app', await pg.locator('text=Add your first member').count() == 0 and await pg.locator('text=Loading your data').count() == 1)
    await ctx.set_offline(True); await pg.wait_for_timeout(200)
    check("offline + empty cache: says you're offline", await pg.locator("text=You're offline").count() == 1)
    await ctx.close()
    # sync recovers after a listener error
    ctx, pg = await new_page(b)
    await pg.goto(URL)
    await pg.evaluate("localStorage.setItem('fake-user',JSON.stringify({email:'a@b.c'}));localStorage.setItem('fake-fail-once','1')")
    await pg.reload(); await pg.wait_for_timeout(6500)
    check('sync retries after an error', await pg.locator('text=Add your first member').count() == 1)
    await ctx.close()
    # safe sign-out while offline
    ctx, pg = await new_page(b)
    await signed_in_with_sample(pg)
    await ctx.set_offline(True)
    await pg.click('nav >> text=Settings'); pg.dialogs.clear(); await pg.click('text=Sign out'); await pg.wait_for_timeout(300)
    check('offline sign-out blocked', any('offline' in m for m in pg.dialogs) and await pg.locator('nav').is_visible())
    await ctx.close()

async def offline_sw(b):
    ctx, pg = await new_page(b, sw=True, mobile=True)
    await signed_in_with_sample(pg)
    await pg.evaluate('navigator.serviceWorker.ready'); await pg.wait_for_timeout(800)
    await ctx.set_offline(True); await pg.reload(); await pg.wait_for_timeout(800)
    check('opens offline with data (service worker)', await pg.locator('main .list .item').count() > 0)
    await ctx.close()

async def tabbar(b):
    ctx, pg = await new_page(b, mobile=True, has_touch=False)
    await signed_in_with_sample(pg)
    await pg.click('nav >> text=Settings'); await pg.wait_for_timeout(700)
    off = await pg.evaluate("(()=>{const p=document.querySelector('.navpill').getBoundingClientRect(),b=document.querySelector('nav button.on').getBoundingClientRect();return Math.abs(p.left-b.left)+Math.abs(p.width-b.width)})()")
    check('tab bar: highlight lines up with active tab', off < 3, f'offset={off}')
    check('tab bar: active tab marked for screen readers', await pg.evaluate("document.querySelector('nav button[aria-current=page]').dataset.id") == 'settings')
    fb = await pg.locator('nav button[data-id=settings]').bounding_box(); tb = await pg.locator('nav button[data-id=collect]').bounding_box()
    y = fb['y'] + fb['height'] / 2
    await pg.mouse.move(fb['x'] + fb['width'] / 2, y); await pg.mouse.down()
    for i in range(1, 11):
        await pg.mouse.move(fb['x'] + fb['width'] / 2 + (tb['x'] - fb['x']) * i / 10, y); await pg.wait_for_timeout(16)
    await pg.mouse.up(); await pg.wait_for_timeout(700)
    on = await pg.evaluate("document.querySelector('nav button.on').dataset.id")
    check('tab bar: drag to scrub switches tab', on == 'collect', on)
    check('tab bar: To collect content shown after drag', await pg.locator('[data-act=remind-all]').count() == 1)
    await pg.wait_for_timeout(2600); await pg.evaluate("document.querySelector('#toast').classList.add('show')"); await pg.wait_for_timeout(350)
    gap = await pg.evaluate("document.querySelector('nav').getBoundingClientRect().top-document.querySelector('#toast').getBoundingClientRect().bottom")
    check('toast sits above the tab bar', gap > 0, f'gap={gap}')
    await pg.click('nav >> text=Settings'); await pg.click('[data-act=reset-msg]')
    await pg.evaluate("document.querySelector('#toast').textContent='Payment saved. Paid until 10 Mar 2027. Receipt ready to send on WhatsApp to the member right now.'")
    await pg.wait_for_timeout(3000)
    hid = await pg.evaluate("(()=>{const t=document.querySelector('#toast'),r=t.getBoundingClientRect();return getComputedStyle(t).visibility==='hidden'||r.top>=innerHeight})()")
    check('long toast fully hidden after timeout', hid is True, hid)
    names = await pg.eval_on_selector_all('nav button', "e=>e.map(b=>b.getAttribute('aria-label')||b.textContent.trim())")
    check('bottom bar order with Join QR in the middle', names == ['To collect', 'Members', 'Join QR code', 'Enquiries', 'Settings'], names)
    geo = await pg.evaluate("(()=>{const n=document.querySelector('nav').getBoundingClientRect(),q=document.querySelector('nav .navqr').getBoundingClientRect(),o=document.querySelector('nav [data-id=members]').getBoundingClientRect();return [q.height-o.height,Math.abs((q.left+q.width/2)-(n.left+n.width/2)),q.top-n.top]})()")
    check('QR button is larger, centred and raised', geo[0] > 4 and geo[1] < 4 and geo[2] < 0, geo)
    cur = await pg.evaluate("document.querySelector('nav [aria-current=page]').dataset.id")
    await pg.click('nav .navqr'); await pg.wait_for_timeout(200)
    dctx, dpg = await new_page(b)
    await signed_in_with_sample(dpg)
    cols = await dpg.evaluate("[getComputedStyle(document.querySelector('nav .navqr')).color,getComputedStyle(document.querySelector('nav [data-id=members]')).color]")
    check('desktop Join QR tab is not coloured like the active tab', cols[0] == cols[1], cols)
    await dctx.close()
    check('QR button opens the join code without changing tab', await pg.locator('dialog .qr svg').count() == 1
          and await pg.evaluate("document.querySelector('nav [aria-current=page]').dataset.id") == cur)
    anim = await pg.evaluate("(()=>{const d=document.getElementById('dlg'),cs=getComputedStyle(d);return [d.classList.contains('pop'),Math.max(...cs.animationDuration.split(',').map(s=>parseFloat(s)*1000)),cs.animationName]})()")
    check('QR dialog pops open slower with a spring', anim[0] and anim[1] >= 350 and 'pop' in anim[2], anim)
    org = await pg.evaluate("(()=>{const d=document.getElementById('dlg'),r=d.getBoundingClientRect(),b=document.querySelector('nav .navqr').getBoundingClientRect(),o=d.style.transformOrigin.split(' ').map(parseFloat);return [o.length==2&&!isNaN(o[1]),r.left+o[0]-(b.left+b.width/2),r.top+o[1]-(b.top+b.height/2)]})()")
    check('QR dialog grows out of the button that opened it', org[0] and abs(org[1]) < 2 and abs(org[2]) < 2, org)
    await pg.wait_for_timeout(700)
    end = await pg.evaluate("(()=>{const c=getComputedStyle(document.getElementById('dlg'));return [c.opacity,c.transform]})()")
    check('QR dialog ends fully visible and in place', end == ['1', 'none'], end)
    await pg.click('[data-act=dlg-close]'); await pg.wait_for_timeout(40)
    closing = await pg.evaluate("(()=>{const d=document.getElementById('dlg'),c=getComputedStyle(d);return [d.open,parseFloat(c.opacity),c.display]})()")
    check('QR dialog fades out when closed', closing[0] is False and closing[1] < 1 and closing[2] != 'none', closing)
    await pg.wait_for_timeout(300)
    await pg.click('nav >> text=Settings'); await pg.click('[data-act=plan-new]'); await pg.wait_for_timeout(50)
    anim2 = await pg.evaluate("(()=>{const d=document.getElementById('dlg');return [d.classList.contains('pop'),getComputedStyle(d).animationName]})()")
    check('other dialogs keep the quick open', not anim2[0] and anim2[1] == 'dlg-in', anim2)
    await pg.keyboard.press('Escape')
    t = dt.date.today().isoformat()
    for i, lm in (('e1', None), ('e2', None), ('e3', t)):
        await pg.evaluate(f"window.__fakeRemote('studios/kratos/enquiries/{i}',{json.dumps({'name': i, 'phone': '', 'planId': '', 'received': t, 'lastMessaged': lm, 'notes': ''})})")
    await pg.wait_for_timeout(200)
    badge = await pg.inner_text('nav [data-id=enquiries] .nbadge')
    check('Enquiries badge counts people not messaged yet', badge.startswith('2') and 'not messaged' in badge, badge)
    await pg.set_viewport_size({'width': 375, 'height': 800}); await pg.wait_for_timeout(200)
    fit = await pg.evaluate("[document.documentElement.scrollWidth,[...document.querySelectorAll('nav button')].filter(b=>{const r=b.getBoundingClientRect();return r.left<0||r.right>innerWidth}).length]")
    check('bottom bar fits at 375px', fit[0] <= 375 and fit[1] == 0, fit)
    check('no JS errors (tab bar)', not pg.errors, pg.errors[:2])
    await ctx.close()

async def restore_safety(b):
    ctx, pg = await new_page(b)
    await signed_in_with_sample(pg)
    await pg.click('nav >> text=Settings'); await pg.wait_for_timeout(200)
    before = await fs(pg)
    async with pg.expect_download() as dl: await pg.click('text=Download backup')
    path = await (await dl.value).path()
    backup = json.load(open(path, encoding='utf-8'))
    check('backup filename', (await dl.value).suggested_filename.startswith('kratos-backup-'))
    check('backup holds members, payments and plans', len(backup['members']) == 9 and backup['plans'][0]['id'] == 'monthly' and any(p.get('coverEnd') for p in backup['payments']))
    await pg.click('text=Advanced')
    await pg.click('text=Erase all data'); await pg.wait_for_timeout(300)
    await pg.click('nav >> text=Settings'); await pg.click('text=Advanced')
    await pg.set_input_files('#import-file', files=[{'name': 'b.json', 'mimeType': 'application/json', 'buffer': json.dumps(backup).encode()}])
    await pg.wait_for_timeout(400)
    after = await fs(pg)
    check('restore brings back members with paidUntil', {k: v['paidUntil'] for k, v in members(after).items()} == {k: v['paidUntil'] for k, v in members(before).items()})
    check('restore brings back payments with cover dates', {k: v.get('coverEnd') for k, v in payments(after).items()} == {k: v.get('coverEnd') for k, v in payments(before).items()})
    bad = {'members': [{'id': '"><img src=x onerror=window.__pwned=1>', 'name': 'X', 'planId': 'monthly', 'joined': '2026-06-01', 'active': True}]}
    pg.dialogs.clear()
    await pg.click('nav >> text=Settings'); await pg.click('text=Advanced')
    await pg.set_input_files('#import-file', files=[{'name': 'bad.json', 'mimeType': 'application/json', 'buffer': json.dumps(bad).encode()}])
    await pg.wait_for_timeout(400)
    check('restore: file with a malicious id is refused', await pg.locator('text=not a valid backup').count() >= 1)
    check('restore: no dialog asked, data untouched', not any('Restore backup' in d for d in pg.dialogs))
    check('restore: nothing executed', not await pg.evaluate('!!window.__pwned'))
    baddate = json.loads(json.dumps(backup)); baddate['members'][0]['paidUntil'] = '2026-02-30'
    await pg.set_input_files('#import-file', files=[{'name': 'bd.json', 'mimeType': 'application/json', 'buffer': json.dumps(baddate).encode()}])
    await pg.wait_for_timeout(400)
    check('restore: impossible paid-until date refused', not any('Restore backup' in d for d in pg.dialogs))
    check('page runs under the production CSP without violations', not pg.errors, pg.errors[:2])
    await ctx.close()

KEY = 'K' * 24
async def join(b):
    # public join page: no sign-in, writes a join request only when the key matches settings.joinKey
    ctx, pg = await new_page(b, mobile=True)
    await pg.goto(URL + 'join.html?k=' + KEY); await pg.wait_for_timeout(200)
    plans = [{'id': 'monthly', 'name': 'Monthly', 'price': 1000, 'days': 30}, {'id': 'half', 'name': '6 months', 'price': 5000, 'days': 180}]
    await pg.evaluate(f"window.__fakeRemote('studios/kratos',{{joinKey:'{KEY}'}})")
    await pg.evaluate(f"window.__fakeRemote('studios/kratos/public/plans',{json.dumps({'plans': plans})})")
    await pg.reload(); await pg.wait_for_timeout(300)
    reqs = lambda d: {k: v for k, v in d.items() if '/joinRequests/' in k}
    opts = await pg.eval_on_selector_all('#j-plan option', 'e=>e.map(o=>[o.value,o.textContent])')
    check('join form lists plans with prices plus not sure', [o[0] for o in opts] == ['monthly', 'half', '']
          and '6 months' in opts[1][1] and '5,000' in opts[1][1] and 'Not sure' in opts[2][1], opts)
    legends = await pg.eval_on_selector_all('form legend', 'e=>e.map(x=>x.textContent)')
    check('join form groups: You, Guardian, Training, Terms', legends == ['You', 'Guardian', 'Training', 'Terms'], legends)
    check('terms box lists 12 terms, scrolls and takes focus', await pg.locator('#j-terms-box li').count() == 12
          and await pg.get_attribute('#j-terms-box', 'tabindex') == '0' and await pg.get_attribute('#j-terms-box', 'role') == 'region'
          and await pg.evaluate("(e=>e.scrollHeight>e.clientHeight)(document.getElementById('j-terms-box'))")
          and 'Kratos Gym' in await pg.inner_text('#j-terms-box'))
    check('join form has one tick box, for the terms', await pg.locator('input[type=checkbox]').count() == 1 and await pg.locator('#j-terms').count() == 1)
    sizes = await pg.eval_on_selector_all('form input:not([type=checkbox]),form select,form textarea', 'e=>e.filter(x=>x.offsetParent).map(x=>parseFloat(getComputedStyle(x).fontSize))')
    check('join inputs are 16px or more', min(sizes) >= 16, sizes)
    await pg.fill('#j-name', 'Meera Iyer'); await pg.fill('#j-phone', '98765 11111')
    await pg.click('text=Send request'); await pg.wait_for_timeout(200)
    check('terms tick is required', 'Tick to accept the terms' in await pg.inner_text('#j-err') and not reqs(await fs(pg)))
    await pg.check('#j-terms'); await pg.fill('#j-guardian-phone', '12345')
    await pg.click('text=Send request'); await pg.wait_for_timeout(200)
    check('bad guardian phone blocks submit', 'Enter a 10-digit' in await pg.inner_text('#j-err') and not reqs(await fs(pg)))
    await pg.fill('#j-guardian-phone', ''); await pg.fill('#j-age', '3')
    await pg.click('text=Send request'); await pg.wait_for_timeout(200)
    check('age out of range blocks submit', 'age' in (await pg.inner_text('#j-err')).lower() and not reqs(await fs(pg)))
    await pg.fill('#j-age', '27'); await pg.select_option('#j-gender', 'female'); await pg.fill('#j-guardian', 'Ravi Iyer')
    await pg.fill('#j-guardian-phone', '+91 98765 22222'); await pg.fill('#j-health', 'Asthma')
    await pg.fill('#j-phone', '123')
    await pg.click('text=Send request'); await pg.wait_for_timeout(200)
    under = await pg.evaluate("document.getElementById('j-err').previousElementSibling.contains(document.getElementById('j-phone'))")
    check('join error sits under its field', under is True, under)
    check('bad phone blocks submit', not reqs(await fs(pg)) and await pg.locator('text=Show this screen at the desk').count() == 0)
    await pg.fill('#j-phone', '98765 11111'); await pg.select_option('#j-plan', 'half')
    await pg.click('text=Send request'); await pg.wait_for_timeout(300)
    r = list(reqs(await fs(pg)).values())
    check('join page submits a request with the plan', await pg.locator('text=Show this screen at the desk').count() == 1 and len(r) == 1
          and sorted(r[0]) == ['age', 'createdAt', 'gender', 'guardianName', 'guardianPhone', 'health', 'key', 'name', 'phone', 'planId', 'terms']
          and r[0]['name'] == 'Meera Iyer' and r[0]['planId'] == 'half' and r[0]['age'] == 27 and r[0]['guardianPhone'] == '9876522222' and r[0]['terms'] == 1, r)
    await pg.goto(URL + 'join.html?k=' + 'X' * 24); await pg.wait_for_timeout(300)
    await pg.fill('#j-name', 'Old Code'); await pg.fill('#j-phone', '98765 22222'); await pg.check('#j-terms')
    await pg.click('text=Send request'); await pg.wait_for_timeout(300)
    check('wrong key shows out-of-date message', await pg.locator('text=This code is out of date').count() == 1 and len(reqs(await fs(pg))) == 1
          and await pg.input_value('#j-name') == 'Old Code')
    await pg.goto(URL + 'join.html?k=' + KEY); await pg.wait_for_timeout(300)
    await pg.fill('#j-name', 'Bot'); await pg.fill('#j-phone', '98765 33333'); await pg.check('#j-terms')
    await pg.evaluate("document.getElementById('j-web').value='http://spam'")
    await pg.click('text=Send request'); await pg.wait_for_timeout(300)
    check('honeypot writes nothing', len(reqs(await fs(pg))) == 1 and await pg.locator('text=Show this screen at the desk').count() == 1)
    await pg.evaluate("window.__fakeRemote('studios/kratos/public/plans',null)")
    await pg.goto(URL + 'join.html?k=' + KEY); await pg.wait_for_timeout(300)
    opts = await pg.eval_on_selector_all('#j-plan option', 'e=>e.map(o=>o.value)')
    await pg.fill('#j-name', 'No Plans'); await pg.fill('#j-phone', '98765 44444'); await pg.check('#j-terms')
    await pg.click('text=Send request'); await pg.wait_for_timeout(300)
    np = [v for v in reqs(await fs(pg)).values() if v['name'] == 'No Plans']
    check('without the plan list the form still sends, not sure', opts == [''] and len(np) == 1 and np[0]['planId'] == '', (opts, np))
    check('no JS errors (join)', not pg.errors, pg.errors[:2])
    await ctx.close()

async def joinapp(b):
    # owner side: QR card in Settings, join requests in To collect
    ctx, pg = await new_page(b)
    await signed_in_with_sample(pg)
    settings = lambda d: d['studios/kratos']
    await pg.click('nav >> text=Settings'); await pg.click('[data-act=join-qr]'); await pg.wait_for_timeout(200)
    key = settings(await fs(pg)).get('joinKey') or ''
    link = await pg.inner_text('#qr-link')
    x = await pg.evaluate("(()=>{const d=document.getElementById('dlg'),b=d.querySelector('.dlg-x');if(!b)return null;const r=b.getBoundingClientRect(),q=d.getBoundingClientRect();return [b.getAttribute('aria-label'),r.top-q.top,q.right-r.right,r.width>=40&&r.height>=40]})()")
    check('QR dialog has a close X at the top right', x is not None and x[0] == 'Close' and x[1] < 30 and x[2] < 30 and x[3], x)
    check('QR dialog has no Done button or long text', await pg.locator('dialog >> text=Done').count() == 0
          and all(len(t) <= 40 for t in await pg.locator('dialog .hint').all_inner_texts()), await pg.locator('dialog .hint').all_inner_texts())
    check('QR card focuses Copy link', await pg.evaluate("document.activeElement.dataset.act") == 'qr-copy')
    await pg.evaluate("window.print=()=>{window.__printed=document.body.classList.contains('print-qr')}")
    await pg.click('[data-act=qr-print]')
    printed = await pg.evaluate('window.__printed')
    await pg.evaluate("dispatchEvent(new Event('afterprint'))")
    check('QR print scopes the print sheet', printed is True and not await pg.evaluate("document.body.classList.contains('print-qr')"), printed)
    check('QR card renders svg and link', await pg.locator('dialog .qr svg path').count() == 1 and len(key) == 24
          and link.endswith('/join.html?k=' + key), link)
    await pg.click('[data-act=qr-new]'); await pg.wait_for_timeout(200)
    key2 = settings(await fs(pg)).get('joinKey') or ''
    check('make a new code changes key', len(key2) == 24 and key2 != key and (await pg.inner_text('#qr-link')).endswith(key2))
    box = await pg.locator('#qr-link').bounding_box()
    await pg.mouse.move(box['x'] + 5, box['y'] + 5); await pg.mouse.down(); await pg.mouse.move(5, 5); await pg.mouse.up(); await pg.wait_for_timeout(250)
    check('selecting the link and letting go outside keeps the QR dialog open', await pg.evaluate("document.getElementById('dlg').open"))
    lc = await pg.evaluate("[getComputedStyle(document.querySelector('[data-act=qr-new]')).color,getComputedStyle(document.querySelector('dialog .hint')).color]")
    check('Make a new code is quiet grey, not red', lc[0] == lc[1], lc)
    await pg.mouse.click(5, 5); await pg.wait_for_timeout(250)
    check('clicking outside closes the QR dialog', not await pg.evaluate("document.getElementById('dlg').open"))
    await pg.locator('[data-act=plan-edit]').first.click(); await pg.fill('input[name=price]', '1100'); await pg.click('dialog button.primary'); await pg.wait_for_timeout(200)
    d = await fs(pg)
    check('plan edit keeps joinKey', settings(d)['plans'][0]['price'] == 1100 and settings(d).get('joinKey') == key2)
    pub = d.get('studios/kratos/public/plans', {}).get('plans')
    check('public plan list mirrors the plans', pub == [{k: p[k] for k in ('id', 'name', 'price', 'days')} for p in settings(d)['plans']] and pub[0]['price'] == 1100, pub)
    async with pg.expect_download() as dl: await pg.click('text=Download backup')
    backup = json.load(open(await (await dl.value).path(), encoding='utf-8'))
    await pg.click('text=Advanced')
    await pg.set_input_files('#import-file', files=[{'name': 'b.json', 'mimeType': 'application/json', 'buffer': json.dumps({**backup, 'joinKey': 'Z' * 24}).encode()}])
    await pg.wait_for_timeout(400)
    check('restore keeps joinKey', 'joinKey' not in backup and settings(await fs(pg)).get('joinKey') == key2)
    await pg.click('text=Advanced'); await pg.click('text=Erase all data'); await pg.wait_for_timeout(300)
    check('erase keeps joinKey', settings(await fs(pg)).get('joinKey') == key2)
    await pg.click('nav >> text=Settings'); await pg.click('text=Advanced')
    await pg.set_input_files('#import-file', files=[{'name': 'b.json', 'mimeType': 'application/json', 'buffer': json.dumps(backup).encode()}])
    await pg.wait_for_timeout(400)
    mid, mem = next((i, v) for i, v in members(await fs(pg)).items() if v.get('phone'))
    req = lambda rid, name, phone: pg.evaluate(f"window.__fakeRemote('studios/kratos/joinRequests/{rid}',{json.dumps({'name': name, 'phone': phone, 'consent': True, 'key': key2, 'createdAt': {}})})")
    await req('r1', 'Meera Iyer', mem['phone']); await req('r2', '<img src=x onerror=window.__pwned=1>', '98765 44444')
    await pg.click('nav >> text=To collect'); await pg.wait_for_timeout(200)
    check('request shows in To collect with same-phone hint', await pg.locator('#l-join').count() == 1
          and await pg.locator('text=Same phone as ' + mem['name']).count() == 1
          and (await pg.inner_text('nav [data-id=collect] .nbadge')).startswith('2'))
    check('hostile name is escaped', not await pg.evaluate('!!window.__pwned') and await pg.locator('text=<img src=x onerror=window.__pwned=1>').count() == 1)
    check('request buttons name the person', await pg.get_attribute('[data-act=jr-approve][data-id=r1]', 'aria-label') == 'Approve Meera Iyer'
          and await pg.get_attribute('[data-act=jr-delete][data-id=r1]', 'aria-label') == 'Delete request from Meera Iyer')
    n0 = len(members(await fs(pg)))
    await pg.evaluate("const b=document.querySelector('[data-act=jr-approve][data-id=r1]');b.click();b.click()"); await pg.wait_for_timeout(300)
    d = await fs(pg)
    new = [v for v in members(d).values() if v['name'] == 'Meera Iyer']
    check('approve creates member and opens Take payment', len(new) == 1 and new[0]['paidUntil'] is None and new[0]['phone'].replace(' ', '') == mem['phone'].replace(' ', '')
          and 'studios/kratos/joinRequests/r1' not in d and await pg.locator('dialog #pay-amount').count() == 1)
    await pg.keyboard.press('Escape'); await req('r1', 'Meera Iyer', mem['phone']); await pg.wait_for_timeout(300)
    check('second approve does nothing', len(members(await fs(pg))) == n0 + 1 and await pg.locator('[data-act=jr-approve][data-id=r1]').count() == 0)
    await pg.evaluate(f"window.__fakeRemote('studios/kratos/joinRequests/r4',{json.dumps({'name': 'Form Filler', 'phone': '9876599999', 'key': key2, 'createdAt': {}, 'age': 27, 'gender': 'female', 'guardianName': 'Ravi', 'health': 'Asthma', 'terms': 1, 'caste': 'x'})})")
    await pg.wait_for_timeout(200)
    card = await pg.inner_text('#l-join + .list')
    check('request card shows age, gender and terms', 'Female, age 27' in card and 'Accepted the terms' in card, card)
    await pg.click('[data-act=jr-approve][data-id=r4]'); await pg.wait_for_timeout(300); await pg.keyboard.press('Escape')
    ff = [v for v in members(await fs(pg)).values() if v['name'] == 'Form Filler']
    check('approve copies the form and records online terms', len(ff) == 1 and ff[0].get('age') == 27 and ff[0].get('gender') == 'female'
          and ff[0].get('health') == 'Asthma' and ff[0].get('termsHow') == 'online' and ff[0].get('termsVersion') == 1
          and ff[0].get('termsAt') == dt.date.today().isoformat() and 'caste' not in ff[0] and ff[0].get('admissionNo') == '2', ff)  # Meera, approved above, got no. 1
    await req('r3', 'Typed Plain', '9876512345'); await pg.wait_for_timeout(200)
    await pg.click('[data-act=jr-approve][data-id=r3]'); await pg.wait_for_timeout(300); await pg.keyboard.press('Escape')
    typed = [v for v in members(await fs(pg)).values() if v['name'] == 'Typed Plain']
    check('approve formats the phone', len(typed) == 1 and typed[0]['phone'] == '98765 12345', typed)
    await pg.click('[data-act=jr-delete][data-id=r2]'); await pg.wait_for_timeout(300)
    check('delete removes request', 'studios/kratos/joinRequests/r2' not in await fs(pg) and await pg.locator('#l-join').count() == 0
          and await pg.locator('nav [data-id=collect] .nbadge').count() == 0)
    check('no JS errors (join requests)', not pg.errors, pg.errors[:2])
    await ctx.close()

async def statuschips(b):
    ctx, pg = await new_page(b, mobile=True)
    await signed_in_with_sample(pg)
    await pg.click('nav >> text=Members'); await pg.wait_for_timeout(100)
    first = lambda: pg.eval_on_selector_all('#s-list .item b', 'e=>e.map(x=>x.textContent.split(" ")[0])')
    await pg.click('[data-act=status][data-id=expired]'); exp = await first()
    pressed = await pg.get_attribute('[data-act=status][data-id=expired]', 'aria-pressed')
    focused = await pg.evaluate("document.activeElement.dataset.id")
    await pg.click('[data-act=status][data-id=soon]'); soon = await first()
    label = await pg.inner_text('[data-act=status][data-id=soon]')
    check('status chips filter and order members', exp == ['Sana', 'Karan'] and soon == ['Divya', 'Vikram', 'Neha']
          and pressed == 'true' and await pg.get_attribute('[data-act=status][data-id=expired]', 'aria-pressed') == 'false'
          and '3' in label and focused == 'expired', (exp, soon, pressed, label, focused))
    await pg.fill('#s-search', 'zzz'); await pg.dispatch_event('#s-search', 'input')
    check('search applies inside a status chip', await pg.locator('#s-list .item').count() == 0)
    await pg.fill('#s-search', ''); await pg.dispatch_event('#s-search', 'input')
    await pg.click('[data-act=status][data-id=all]')
    check('All chip shows every current member by name', len(await first()) == 9)
    pill = await pg.evaluate("(()=>{const p=document.querySelector('#s-list .item .chip');return p?p.getBoundingClientRect().height:99})()")
    check('row status pills stay small', pill < 30, pill)
    pills = await pg.eval_on_selector_all('#s-list .item', "e=>Object.fromEntries(e.map(x=>[x.querySelector('b').textContent.split(' ')[0],(x.querySelector('.chip')||{}).textContent]))")
    check('row pills use the chip names', pills.get('Rahul') == 'Expires today' and pills.get('Imran') == 'Not paid yet', pills)
    out = await pg.evaluate("[...document.querySelectorAll('[data-act=status]')].filter(c=>c.getBoundingClientRect().right>innerWidth).length")
    check('every status chip is on screen at 412px', out == 0, out)
    await pg.click('[data-act=status][data-id=expired]')
    check('past-members link hidden inside a status chip', await pg.locator('[data-act=toggle-arch]').count() == 0)
    await pg.click('[data-act=status][data-id=all]')
    sw = await pg.evaluate('document.documentElement.scrollWidth')
    check('chips do not widen the page at 412px', sw <= 412, sw)
    check('no JS errors (chips)', not pg.errors, pg.errors[:2])
    await ctx.close()

async def enquiries(b):
    ctx, pg = await new_page(b, mobile=True)
    await signed_in_with_sample(pg)
    rr = await pg.evaluate("(()=>{const b=document.querySelector('main button.item[data-id=reports]');return b&&[b.innerText.replace(/\\s+/g,' ').trim(),b.getBoundingClientRect().height>=44,!!document.querySelector('main .link.u[data-id=reports]')]})()")
    check('To collect links to reports as a row like Settings', rr is not None and rr[0].startswith('Reports & income') and 'Income by month' in rr[0] and rr[1] and not rr[2], rr)
    await pg.click('main button.item[data-id=reports]'); await pg.wait_for_timeout(150)
    check('reports row opens Reports', await pg.locator('main h2 >> text=Money received').count() >= 1)
    await pg.click('nav >> text=Enquiries'); await pg.wait_for_timeout(150)
    et = await pg.inner_text('.empty p')
    check('empty enquiries text is one short line', len(et) <= 60, et)
    today = dt.date.today().isoformat()
    enqs = lambda d: {k.split('/')[-1]: v for k, v in d.items() if '/enquiries/' in k}
    req = lambda rid, name, phone, plan: pg.evaluate(f"window.__fakeRemote('studios/kratos/joinRequests/{rid}',{json.dumps({'name': name, 'phone': phone, 'planId': plan, 'key': 'K' * 24, 'createdAt': {}})})")
    await req('r1', 'Asha Rao', '98765 70001', 'half'); await req('r2', 'Bala Das', '98765 70002', 'half'); await req('r3', 'Gone Plan', '98765 70003', 'nope')
    await pg.click('nav >> text=To collect'); await pg.wait_for_timeout(200)
    check('request has Approve, Enquiry and Delete', await pg.get_attribute('[data-act=jr-enquiry][data-id=r1]', 'aria-label') == 'Move Asha Rao to enquiries'
          and await pg.locator('[data-id=r1][data-act^=jr-]').count() == 3)
    await pg.click('[data-act=jr-enquiry][data-id=r1]'); await pg.wait_for_timeout(300)
    d = await fs(pg); e = list(enqs(d).values())
    check('Enquiry moves the request to enquiries', 'studios/kratos/joinRequests/r1' not in d and len(e) == 1 and e[0] == {
          'name': 'Asha Rao', 'phone': '98765 70001', 'planId': 'half', 'received': today, 'lastMessaged': None, 'notes': ''}, e)
    await pg.click('[data-act=jr-approve][data-id=r2]'); await pg.wait_for_timeout(300); await pg.keyboard.press('Escape')
    check('Approve uses the requested plan', member_named(await fs(pg), 'Bala Das')[1]['planId'] == 'half')
    await pg.click('[data-act=jr-enquiry][data-id=r3]'); await pg.wait_for_timeout(300)
    await pg.evaluate(f"window.__fakeRemote('studios/kratos/enquiries/nophone',{json.dumps({'name': 'No Phone', 'phone': '', 'planId': '', 'received': today, 'lastMessaged': None, 'notes': ''})})")
    await pg.click('nav >> text=Enquiries'); await pg.wait_for_timeout(200)
    rows = await pg.inner_text('#enq-list')
    check('Enquiries page lists people with their plan', 'Asha Rao' in rows and '6 months' in rows and 'Not sure' in rows and 'No Phone' in rows, rows[:200])
    ids = {v['name']: k for k, v in enqs(await fs(pg)).items()}
    await pg.check(f"[data-act=enq-toggle][data-id={ids['Asha Rao']}]"); await pg.check("[data-act=enq-toggle][data-id=nophone]")
    live = await pg.evaluate("(()=>{const l=document.getElementById('enq-live');return l&&l.getAttribute('aria-live')==='polite'&&!document.getElementById('enq-bar').contains(l)?l.textContent:null})()")
    check('selection count is announced', live is not None and '2 selected' in live, live)
    label = await pg.inner_text('[data-act=enq-send]')
    check('send button counts only people with a phone', 'Send message (1)' in label and '1 without a phone' in await pg.inner_text('#enq-bar'), label)
    await pg.click('[data-act=enq-send]'); await pg.click('[data-act=q-open]'); await pg.wait_for_timeout(300)
    urls = await opened(pg)
    check('marketing message opens WhatsApp with the template', len(urls) == 1 and '919876570001' in urls[0] and 'You%20asked%20about%20joining' in urls[0] and 'STOP' in urls[0] and 'Asha' in unquote(urls[0]), urls)
    check('opening WhatsApp alone does not mark as messaged', enqs(await fs(pg))[ids['Asha Rao']]['lastMessaged'] is None)
    await pg.click('[data-act=q-sent]'); await pg.wait_for_timeout(200)
    check('Sent marks last messaged', enqs(await fs(pg))[ids['Asha Rao']]['lastMessaged'] == today)
    await pg.click('[data-act=dlg-close]'); await pg.wait_for_timeout(200)
    rows = await pg.inner_text('#enq-list')
    check('row shows when last messaged, without this year', 'Messaged' in rows and f'Messaged {dt.date.today().day} ' in rows and str(dt.date.today().year) + '\n' not in rows.split('Messaged')[1][:20], rows[:300])
    await pg.evaluate(f"window.__fakeRemote('studios/kratos/enquiries/old',{json.dumps({'name': 'Old One', 'phone': '98765 70009', 'planId': '', 'received': '2024-03-01', 'lastMessaged': '2024-03-02', 'notes': ''})})"); await pg.wait_for_timeout(200)
    check('older messaged date keeps its year', 'Messaged 2 Mar 2024' in await pg.inner_text('#enq-list'))
    await pg.click(f"[data-act=enq-member][data-id={ids['Gone Plan']}]"); await pg.wait_for_timeout(300); await pg.keyboard.press('Escape')
    d = await fs(pg)
    check('Make member with a deleted plan uses the first plan', member_named(d, 'Gone Plan')[1]['planId'] == 'monthly' and ids['Gone Plan'] not in enqs(d))
    await pg.click('nav >> text=Enquiries'); await pg.click('[data-act=enq-delete][data-id=nophone]'); await pg.wait_for_timeout(300)
    check('Delete removes the enquiry after asking', 'nophone' not in enqs(await fs(pg)) and any('No Phone' in m for m in pg.dialogs))
    await pg.click('nav >> text=Settings')
    room = await pg.evaluate("(()=>{const b=[...document.querySelectorAll('.tpl')],r=e=>e.getBoundingClientRect(),m=document.getElementById('set-mkt');return [b.length,b.length>1?r(b[1]).top-r(b[0]).bottom:0,b[0]?r(b[0].querySelector('.preview-label')).top-r(b[0].querySelector('textarea')).bottom:0,m.scrollHeight-m.clientHeight]})()")
    check('message templates sit in separate roomy blocks', room[0] == 3 and room[1] >= 16 and room[2] >= 12, room)
    check('enquiry message box shows all its text', room[3] <= 2, room)
    await pg.set_viewport_size({'width': 320, 'height': 900}); await pg.wait_for_timeout(200)
    fit = await pg.evaluate("(()=>{const m=document.getElementById('set-mkt'),c=getComputedStyle(m);return [m.scrollHeight-m.clientHeight,c.overflowY,c.resize]})()")
    check('message box refits after the screen narrows and can scroll as a fallback', fit[0] <= 2 and fit[1] == 'auto' and fit[2] == 'none', fit)
    await pg.set_viewport_size({'width': 1100, 'height': 900}); await pg.wait_for_timeout(200)
    bw = await pg.evaluate("document.getElementById('mkt-preview').getBoundingClientRect().width")
    check('preview bubble keeps a readable width on wide screens', bw <= 480, bw)
    await pg.set_viewport_size({'width': 412, 'height': 900})
    await pg.fill('#set-mkt', 'Offer for you'); await pg.wait_for_timeout(100)
    check('warns when the message has no {name}', await pg.is_visible('#mkt-warn'))
    await pg.fill('#set-mkt', 'Offer for {name}'); await pg.dispatch_event('#set-mkt', 'change'); await pg.wait_for_timeout(200)
    check('no warning once {name} is back', not await pg.is_visible('#mkt-warn'))
    check('marketing message saved from Settings', (await fs(pg))['studios/kratos'].get('marketingTemplate') == 'Offer for {name}')
    looks = await pg.evaluate("[...document.querySelectorAll('.preview')].map(p=>[getComputedStyle(p).backgroundColor,getComputedStyle(document.querySelector('textarea')).backgroundColor,(p.previousElementSibling||{}).textContent])")
    check('message previews look different from the edit boxes', len(looks) == 3 and all(a != b and 'Preview' in (c or '') for a, b, c in looks), looks)
    async with pg.expect_download() as dl: await pg.click('text=Download backup')
    backup = json.load(open(await (await dl.value).path(), encoding='utf-8'))
    check('backup includes enquiries and the marketing message', len(backup.get('enquiries', [])) == 2 and backup.get('marketingTemplate') == 'Offer for {name}')
    check('no JS errors (enquiries)', not pg.errors, pg.errors[:2])
    await ctx.close()

async def admission(b):
    # admission form fields on members: Add/Edit member, member page, CSV
    ctx, pg = await new_page(b, mobile=True)
    await signed_in_with_sample(pg)
    today = dt.date.today().isoformat()
    await pg.click('nav >> text=Members'); await pg.click('[data-act=member-new]'); await pg.wait_for_timeout(150)
    names = await pg.eval_on_selector_all('dialog details.more [name]', 'e=>e.map(x=>x.name)')
    check('Add member has the admission details group, open', await pg.locator('dialog details.more[open] summary', has_text='Admission details').count() == 1
          and names == ['admissionNo', 'age', 'gender', 'phone2', 'address', 'guardianName', 'guardianPhone', 'experience', 'goal', 'health', 'termsPaper'], names)
    check('admission no. suggested as 1 when none exist', await pg.input_value('[name=admissionNo]') == '1')
    tk = await pg.evaluate("[document.querySelector('label:has([name=termsPaper])').getBoundingClientRect().toJSON(),document.getElementById('mf-dupe').getBoundingClientRect().top]")
    check('terms tick label is not squashed and does not overlap the warning', tk[0]['width'] > 100 and tk[0]['bottom'] <= tk[1] + 1, tk)
    sizes = await pg.eval_on_selector_all('dialog input:not([type=checkbox]),dialog select,dialog textarea', 'e=>e.map(x=>parseFloat(getComputedStyle(x).fontSize))')
    check('form inputs are 16px or more (no iOS zoom)', min(sizes) >= 16, sizes)
    await pg.fill('[name=name]', 'Asha Test'); await pg.fill('[name=phone]', '98765 4321')
    await pg.click('dialog button.primary'); await pg.wait_for_timeout(150)
    check('9-digit phone blocks save with a message under the field', await pg.evaluate("document.getElementById('dlg').open")
          and 'Enter a 10-digit phone' in await pg.inner_text('#mf-err')
          and await pg.evaluate("document.getElementById('mf-err').closest('label')===document.querySelector('[name=phone]').closest('label')")
          and await pg.get_attribute('[name=phone]', 'aria-invalid') == 'true')
    pw = await pg.evaluate("[document.querySelector('[name=planId]').closest('label').getBoundingClientRect().width,document.querySelector('dialog form').getBoundingClientRect().width]")
    check('plan select gets the full width on a phone', pw[0] >= pw[1] - 60, pw)
    await pg.fill('[name=phone]', '98765 43219'); await pg.fill('[name=phone2]', '12345')
    await pg.click('dialog button.primary'); await pg.wait_for_timeout(150)
    check('bad second phone blocks save, message inside its own column', await pg.evaluate("document.getElementById('dlg').open")
          and 'Enter a 10-digit phone' in await pg.inner_text('#mf-err')
          and await pg.evaluate("document.getElementById('mf-err').closest('label')===document.querySelector('[name=phone2]').closest('label')"))
    await pg.fill('[name=phone2]', '')
    await pg.fill('[name=phone]', '+91 91234-00001'); await pg.fill('[name=admissionNo]', '120'); await pg.fill('[name=age]', '27')
    await pg.select_option('[name=gender]', 'female'); await pg.fill('[name=guardianName]', 'Ravi Test'); await pg.fill('[name=guardianPhone]', '98765 00002')
    await pg.fill('[name=address]', 'Near the bus stand, Kalady'); await pg.fill('[name=health]', 'Knee injury 2024')
    await pg.check('[name=termsPaper]')
    await pg.click('dialog button.primary'); await pg.wait_for_timeout(200)
    mid, m = member_named(await fs(pg), 'Asha Test')
    check('admission fields saved, phones normalised', m.get('phone') == '91234 00001' and m.get('admissionNo') == '120' and m.get('age') == 27
          and m.get('gender') == 'female' and m.get('guardianPhone') == '9876500002' and m.get('health') == 'Knee injury 2024'
          and 'phone2' not in m and 'goal' not in m, m)
    check('paper terms tick records the terms', m.get('termsHow') == 'paper' and m.get('termsVersion') == 1 and m.get('termsAt') == today, m)
    await pg.click('[data-act=member-new]'); await pg.wait_for_timeout(150)
    check('next admission no. is highest + 1', await pg.input_value('[name=admissionNo]') == '121')
    await pg.fill('[name=name]', 'asha test'); await pg.fill('[name=phone]', '9123400001'); await pg.fill('[name=admissionNo]', '120')
    await pg.dispatch_event('[name=admissionNo]', 'input'); await pg.wait_for_timeout(100)
    w = await pg.inner_text('#mf-dupe')
    check('duplicates warned before saving', 'Same phone as Asha Test' in w and 'Admission no. 120' in w and 'name' in w.lower()
          and await pg.get_attribute('#mf-dupe', 'role') == 'status', w)
    await pg.keyboard.press('Escape')
    await pg.locator('#s-list .item', has_text='Asha Test').click(); await pg.wait_for_timeout(150)
    prof = await pg.inner_text('main .card')
    check('member page shows the admission details', 'Admission no. 120' in prof and 'Age 27' in prof and 'Guardian Ravi Test, 98765 00002' in prof
          and 'Knee injury 2024' in prof and 'Terms accepted' in prof and '(paper)' in prof
          and await pg.locator('[data-act=facts-more]').count() == 0, prof)
    await pg.click('[data-act=member-edit]'); await pg.wait_for_timeout(150)
    await pg.evaluate("document.querySelector('dialog details.more').open=true")
    await pg.fill('[name=health]', 'Rotator cuff repair in 2025, no overhead pressing until cleared. Asthma, uses an inhaler before cardio. Mild hypertension on medication. Allergic to latex bands. ' * 2)
    await pg.click('dialog button.primary'); await pg.wait_for_timeout(200)
    h0 = await pg.evaluate("(()=>{const l=document.querySelector('.facts .clamp');return l&&[l.clientHeight,l.scrollHeight]})()")
    check('long health note shows 3 lines and a Show all button', h0 and h0[1] > h0[0] and await pg.locator('[data-act=facts-more]', has_text='Show all').count() == 1, h0)
    await pg.click('[data-act=facts-more]'); await pg.wait_for_timeout(100)
    check('Show all reveals the whole note', await pg.locator('.facts .clamp').count() == 0 and await pg.locator('[data-act=facts-more]').count() == 0)
    await pg.click('[data-act=member-edit]'); await pg.wait_for_timeout(150)
    check('edit keeps details closed and tick reflects terms', await pg.locator('dialog details.more[open]').count() == 0 and await pg.is_checked('[name=termsPaper]'))
    await pg.evaluate("document.querySelector('dialog details.more').open=true")
    await pg.fill('[name=health]', ''); await pg.click('dialog button.primary'); await pg.wait_for_timeout(200)
    m = member_named(await fs(pg), 'Asha Test')[1]
    check('clearing a field removes it; terms kept', 'health' not in m and m.get('termsHow') == 'paper' and m.get('termsAt') == today, m)
    await pg.click('[data-act=tab][data-id=members]'); await pg.wait_for_timeout(100)
    sid, s0 = next((i, v) for i, v in members(await fs(pg)).items() if v['name'] != 'Asha Test' and v.get('phone'))
    await pg.locator('#s-list .item', has_text=s0['name']).first.click(); await pg.wait_for_timeout(100)
    check('member without terms shows not recorded', 'Terms: not recorded' in await pg.inner_text('main .card'))
    await pg.click('[data-act=member-edit]'); await pg.click('dialog button.primary'); await pg.wait_for_timeout(200)
    check('old member saved unchanged gains no new keys', sorted(members(await fs(pg))[sid]) == sorted(s0), (sorted(s0), sorted(members(await fs(pg))[sid])))
    await pg.click('nav >> text=Settings'); await pg.click('[data-act=tab][data-id=reports]'); await pg.wait_for_timeout(150)
    async with pg.expect_download() as dl: await pg.click('[data-act=csv-members]')
    rows = open(await (await dl.value).path(), encoding='utf-8-sig').read().splitlines()
    head = rows[0].split(',')
    row = next(r for r in rows if r.startswith('Asha Test'))
    check('member CSV has the admission columns after the old ones', head[:7] == ['Name', 'Phone', 'Plan', 'Joined', 'Paid until', 'Status', 'Current member']
          and head[7:] == ['Admission no', 'Address', 'Second phone', 'Gender', 'Age', 'Guardian', 'Guardian phone', 'Experience', 'Goal', 'Health notes', 'Terms']
          and ',120,' in row and 'Paper ' + today in row, (head, row))
    check('no JS errors (admission)', not pg.errors, pg.errors[:2])
    await ctx.close()

async def scan(b):
    # form scan: fills Add member from a photo, through a fake Firebase AI Logic
    ctx, pg = await new_page(b, mobile=True)
    form = os.path.join(ROOT, 'tests', 'fixtures', 'fake-form-1.jpg')
    await sign_in(pg)
    check('empty account offers Scan a paper form', await pg.locator('[data-act=scan-new]', has_text='Scan a paper form').count() == 1)
    check('App Check not started before a scan', await pg.evaluate('window.__appCheck') is None)
    await pg.click('text=Load sample data'); await pg.wait_for_timeout(300)
    await pg.evaluate("window.__beeps=[];const s=OscillatorNode.prototype.start;OscillatorNode.prototype.start=function(...a){window.__beeps.push(this.context.state+' '+this.frequency.value);return s.apply(this,a)};0")
    n0 = len(members(await fs(pg)))
    await pg.click('nav >> text=Members'); await pg.click('[data-act=member-new]'); await pg.wait_for_timeout(150)
    first = await pg.evaluate("document.querySelector('dialog form > :not(.dlg-head)').dataset.act")
    check('Scan button sits at the top of Add member', first == 'scan', first)
    await pg.fill('textarea[name=notes]', 'typed note'); await pg.check('[name=termsPaper]')
    reply = {'name': 'Test Person', 'phone': '+91 98765 43210', 'age': '27', 'gender': 'Male', 'caste': 'x', 'religion': 'y', 'dob': '1999-01-01', 'joined': '2026-12-04'}
    await pg.evaluate(f"localStorage.setItem('fake-scan',{json.dumps(json.dumps(reply))})")
    async with pg.expect_file_chooser() as fc: await pg.click('[data-act=scan]')
    await (await fc.value).set_files(form); await pg.wait_for_timeout(600)
    marks = await pg.eval_on_selector_all('dialog .from-scan', 'e=>e.map(x=>x.closest("label").querySelector("[name]").name)')
    check('scan fills the form and marks each scanned field', await pg.input_value('[name=name]') == 'Test Person' and await pg.input_value('[name=phone]') == '98765 43210'
          and await pg.input_value('[name=age]') == '27' and await pg.input_value('[name=gender]') == 'male' and await pg.input_value('[name=joined]') == '2026-12-04'
          and sorted(marks) == ['age', 'gender', 'joined', 'name', 'phone'] and await pg.inner_text('dialog .from-scan >> nth=0') == 'From scan, check', marks)
    check('successful scan beeps once', await pg.evaluate('window.__beeps.length') == 1, await pg.evaluate('window.__beeps'))
    check('scan keeps what was typed, and the paper terms tick', await pg.input_value('textarea[name=notes]') == 'typed note' and await pg.is_checked('[name=termsPaper]'))
    await pg.fill('[name=joined]', '2026-12-04'); await pg.wait_for_timeout(50)
    check('editing a scanned field clears its mark', await pg.locator('dialog label:has([name=joined]) .from-scan').count() == 0
          and await pg.locator('dialog label.scanned:has([name=joined])').count() == 0 and await pg.locator('dialog .from-scan').count() == 4)
    check('nothing saved before Add', len(members(await fs(pg))) == n0)
    img = await pg.evaluate('window.__aiImage')
    check('photo sent as a JPEG, at most 1600px', img and img['mimeType'] == 'image/jpeg'
          and await pg.evaluate("(async d=>{const i=new Image();i.src='data:image/jpeg;base64,'+d;await i.decode();return Math.max(i.naturalWidth,i.naturalHeight)})(window.__aiImage.data)") <= 1600)
    check('App Check started once, limited-use tokens, model from config', await pg.evaluate('window.__appCheck') == 1 and await pg.evaluate('window.__appCheckKey') == 'fake-site-key'
          and await pg.evaluate('window.__aiOpts.useLimitedUseAppCheckTokens') is True and await pg.evaluate('window.__appCheckRefresh') is False and await pg.evaluate('window.__aiModel.model') == 'gemini-3.8-flash'
          and await pg.evaluate("window.__aiModel.generationConfig.responseMimeType") == 'application/json')
    await pg.click('dialog button.primary'); await pg.wait_for_timeout(200)
    d = await fs(pg); m = member_named(d, 'Test Person')[1]
    check('scanned member saved without sensitive fields', m['age'] == 27 and m['phone'] == '98765 43210' and m.get('termsHow') == 'paper'
          and not any(k in json.dumps(d) for k in ('religion', 'caste', 'dob', '"x"')), m)
    await pg.click('[data-act=member-new]'); await pg.fill('[name=name]', 'Kept Name')
    await pg.evaluate("localStorage.setItem('fake-scan','fail')")
    async with pg.expect_file_chooser() as fc: await pg.click('[data-act=scan]')
    await (await fc.value).set_files(form); await pg.wait_for_timeout(500)
    check('failed scan: message, form untouched, button usable', 'read the form. Try a clearer photo' in await pg.inner_text('#toast')
          and await pg.input_value('[name=name]') == 'Kept Name' and await pg.is_enabled('[data-act=scan]') and await pg.locator('dialog .from-scan').count() == 0)
    await pg.evaluate("localStorage.setItem('fake-scan','429')")
    async with pg.expect_file_chooser() as fc: await pg.click('[data-act=scan]')
    await (await fc.value).set_files(form); await pg.wait_for_timeout(500)
    check('quota error says to wait', 'Too many scans' in await pg.inner_text('#toast'))
    await pg.evaluate("localStorage.setItem('fake-scan','{}')")
    async with pg.expect_file_chooser() as fc: await pg.click('[data-act=scan]')
    await (await fc.value).set_files(form); await pg.wait_for_timeout(500)
    check('empty reply says nothing was found', 'find any details' in await pg.inner_text('#toast') and await pg.input_value('[name=name]') == 'Kept Name')
    check('App Check still started only once', await pg.evaluate('window.__appCheck') == 1)
    check('failed or empty scans do not beep', await pg.evaluate('window.__beeps.length') == 1)
    await pg.keyboard.press('Escape')
    check('no JS errors (scan)', not pg.errors, pg.errors[:2])
    await ctx.close()
    ctx, pg = await new_page(b)
    await ctx.route('**/config.js', lambda r: r.fulfill(status=200, body=config_js('{enabled:false}'), headers={'content-type': 'application/javascript'}))
    await sign_in(pg)
    check('scan off: no scan button on the empty screen', await pg.locator('[data-act=scan-new]').count() == 0)
    await pg.click('text=Add a member'); await pg.wait_for_timeout(150)
    check('scan off: no scan button in Add member', await pg.locator('[data-act=scan]').count() == 0)
    await ctx.close()

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        for suite in (core, collect, billing, resilience, tabbar, offline_sw, restore_safety, join, joinapp, statuschips, enquiries, admission, scan):
            try: await suite(b)
            except Exception as e: check(f'{suite.__name__} crashed', False, repr(e)[:300])
        await b.close()
    failed = [n for n, ok in RESULTS if not ok]
    print(f'\n{len(RESULTS) - len(failed)}/{len(RESULTS)} checks passed')
    sys.exit(1 if failed else 0)

asyncio.run(main())
