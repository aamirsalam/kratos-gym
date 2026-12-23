// Firestore security rules, run against the local Firestore emulator (no real project is touched).
//   npx --yes firebase-tools@13 emulators:exec --only firestore --project demo-kratos "node --test tests/rules.emu.mjs"
// Needs Java 11+. Talks to the emulator's REST API with plain fetch, so there is nothing to npm install.
// Signed-in users are simulated with unsigned tokens, which only the emulator accepts.
import test from 'node:test';
import assert from 'node:assert/strict';

// emulators:exec sets FIRESTORE_EMULATOR_HOST. Without it the tests skip; with it they must reach the emulator.
const HOST = process.env.FIRESTORE_EMULATOR_HOST;
const PROJECT = 'demo-kratos';
const DOCS = `http://${HOST}/v1/projects/${PROJECT}/databases/(default)/documents`;
const KEY = 'K'.repeat(24);
const CKEY = 'C'.repeat(24);
const OWNER = 'owner@kratos.test';

const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = claims => `${b64({ alg: 'none', typ: 'JWT' })}.${b64({
  iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, iat: 1, exp: 9999999999,
  auth_time: 1, sub: claims.email || 'anon', user_id: claims.email || 'anon', ...claims })}.`;
const AS = {
  admin: 'owner',                                   // emulator admin bypasses the rules (used for setup)
  owner: token({ email: 'Owner@Kratos.test', email_verified: true }),   // mixed case: rules lower-case it
  unverified: token({ email: OWNER, email_verified: false }),
  stranger: token({ email: 'someone@else.test', email_verified: true }),
  public: null,
};

const val = v => v === null ? { nullValue: null } : typeof v === 'boolean' ? { booleanValue: v }
  : typeof v === 'number' ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v })
  : Array.isArray(v) ? { arrayValue: { values: v.map(val) } }
  : typeof v === 'object' ? { mapValue: { fields: fields(v) } } : { stringValue: String(v) };
const fields = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, val(v)]));

async function call(who, method, path, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (AS[who]) headers.Authorization = 'Bearer ' + AS[who];
  const r = await fetch(path.startsWith('http') ? path : `${DOCS}/${path}`, { method, headers, body: body && JSON.stringify(body) });
  return r.status;
}
const ok = s => s === 200;
const read = (who, path) => call(who, 'GET', path);
const list = (who, path) => call(who, 'GET', path);
const write = (who, path, data) => call(who, 'PATCH', path, { fields: fields(data) });
const del = (who, path) => call(who, 'DELETE', path);
// A write with createdAt set by the server, as serverTimestamp() does in the join page.
const writeServerTime = (who, path, data, field = 'createdAt') => call(who, 'POST', `${DOCS}:commit`, { writes: [{
  update: { name: `projects/${PROJECT}/databases/(default)/documents/${path}`, fields: fields(data) },
  updateTransforms: [{ fieldPath: field, setToServerValue: 'REQUEST_TIME' }] }] });

const member = { name: 'Meera Iyer', phone: '98765 43210', joined: '2026-12-01', planId: 'monthly', paidUntil: '2026-12-31', notes: '', active: true };
const payment = { memberId: 'm1', kind: 'plan', planId: 'monthly', amount: 1000, date: '2026-12-01', mode: 'UPI', coverStart: '2026-12-01', coverEnd: '2026-12-30', prevPaidUntil: null };
const request = { name: 'Asha Rao', phone: '98765 11111', consent: true, key: KEY };
const enquiry = { name: 'Asha Rao', phone: '98765 11111', planId: 'half', received: '2026-12-12', lastMessaged: null, notes: '' };

const reachable = !!HOST;
test.before(async () => {
  if (!reachable) return;
  await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  assert.ok(ok(await write('admin', 'access/allowlist', { emails: [OWNER] })));
  assert.ok(ok(await write('admin', 'studios/kratos', { plans: [], joinKey: KEY, checkinKey: CKEY })));
  assert.ok(ok(await write('admin', 'studios/nokey', { plans: [] })));
  assert.ok(ok(await write('admin', 'studios/kratos/members/m1', member)));
  assert.ok(ok(await write('admin', 'studios/kratos/joinRequests/r1', { ...request, createdAt: '2026-12-11' })));
});
const t = (name, fn) => test(name, async c => { if (!reachable) return c.skip('FIRESTORE_EMULATOR_HOST not set: run through firebase emulators:exec'); await fn(); });

t('owner can read and write the gym', async () => {
  assert.ok(ok(await read('owner', 'studios/kratos')));
  assert.ok(ok(await write('owner', 'studios/kratos', { plans: [], joinKey: KEY, waTemplate: 'Hi' })));
  assert.ok(ok(await read('owner', 'studios/kratos/members/m1')));
  assert.ok(ok(await list('owner', 'studios/kratos/members')));
  assert.ok(ok(await write('owner', 'studios/kratos/members/m2', member)));
  assert.ok(ok(await write('owner', 'studios/kratos/payments/p1', payment)));
  assert.ok(ok(await del('owner', 'studios/kratos/payments/p1')));
});

t('nobody else can read or write the gym', async () => {
  for (const who of ['public', 'stranger', 'unverified']) {
    assert.ok(!ok(await read(who, 'studios/kratos')), who + ' read settings');
    assert.ok(!ok(await list(who, 'studios/kratos/members')), who + ' listed members');
    assert.ok(!ok(await read(who, 'studios/kratos/members/m1')), who + ' read a member');
    assert.ok(!ok(await write(who, 'studios/kratos/members/m3', member)), who + ' wrote a member');
    assert.ok(!ok(await write(who, 'studios/kratos', { joinKey: 'X'.repeat(24) })), who + ' changed the join key');
  }
});

t('the allowlist cannot be read or changed from the app', async () => {
  assert.ok(!ok(await read('owner', 'access/allowlist')));
  assert.ok(!ok(await write('owner', 'access/allowlist', { emails: [OWNER, 'friend@x.test'] })));
  assert.ok(!ok(await write('stranger', 'access/allowlist', { emails: ['someone@else.test'] })));
});

t('member and payment fields are checked', async () => {
  const bad = [
    { ...member, extra: 1 }, { ...member, name: 'x'.repeat(101) }, { ...member, paidUntil: '31/12/2026' },
    { ...member, active: 'yes' }, { ...member, phone: '9'.repeat(21) }, { phone: '1' },
  ];
  for (const d of bad) assert.ok(!ok(await write('owner', 'studios/kratos/members/bad', d)), JSON.stringify(d));
  const badPay = [
    { ...payment, amount: -1 }, { ...payment, amount: '1000' }, { ...payment, kind: 'gift' },
    { ...payment, date: null }, { ...payment, extra: true }, { ...payment, memberId: 5 },
  ];
  for (const d of badPay) assert.ok(!ok(await write('owner', 'studios/kratos/payments/bad', d)), JSON.stringify(d));
});

t('anyone with the current QR key can send a join request', async () => {
  assert.ok(ok(await writeServerTime('public', 'studios/kratos/joinRequests/new1', request)));
  assert.ok(ok(await writeServerTime('stranger', 'studios/kratos/joinRequests/new2', request)));
});

t('join requests with a wrong key or bad fields are refused', async () => {
  const bad = [
    { ...request, key: 'X'.repeat(24) }, { ...request, key: 'short' }, { ...request, consent: false },
    { name: request.name, key: KEY }, { ...request, planId: 'p'.repeat(41) }, { ...request, planId: 5 }, { ...request, name: '' }, { ...request, name: 'x'.repeat(101) },
    { ...request, phone: '9'.repeat(21) }, { ...request, extra: 'x' },
  ];
  for (const d of bad) assert.ok(!ok(await writeServerTime('public', 'studios/kratos/joinRequests/bad', d)), JSON.stringify(d));
  assert.ok(!ok(await write('public', 'studios/kratos/joinRequests/bad', { ...request, createdAt: '2026-12-11' })), 'client-chosen time');
  assert.ok(!ok(await writeServerTime('public', 'studios/nokey/joinRequests/bad', request)), 'gym with no QR code yet');
  assert.ok(!ok(await writeServerTime('public', 'studios/missing/joinRequests/bad', request)), 'gym that does not exist');
});

t('only the owner can see or delete join requests, and nobody can edit one', async () => {
  for (const who of ['public', 'stranger', 'unverified']) {
    assert.ok(!ok(await list(who, 'studios/kratos/joinRequests')), who + ' listed requests');
    assert.ok(!ok(await read(who, 'studios/kratos/joinRequests/r1')), who + ' read a request');
    assert.ok(!ok(await del(who, 'studios/kratos/joinRequests/r1')), who + ' deleted a request');
  }
  assert.ok(!ok(await writeServerTime('public', 'studios/kratos/joinRequests/r1', { ...request, name: 'Changed' })), 'public edited a request');
  assert.ok(!ok(await write('owner', 'studios/kratos/joinRequests/r1', { ...request, name: 'Changed', createdAt: 'x' })), 'owner edited a request');
  assert.ok(ok(await list('owner', 'studios/kratos/joinRequests')));
  assert.ok(ok(await del('owner', 'studios/kratos/joinRequests/r1')));
});

t('a new QR code stops the old one working', async () => {
  const NEW = 'N'.repeat(24);
  assert.ok(ok(await write('owner', 'studios/kratos', { plans: [], joinKey: NEW })));
  assert.ok(!ok(await writeServerTime('public', 'studios/kratos/joinRequests/old', request)));
  assert.ok(ok(await writeServerTime('public', 'studios/kratos/joinRequests/fresh', { ...request, key: NEW })));
});

t('join requests may carry a plan, and no longer need the consent tick', async () => {
  const { consent, ...noConsent } = request;
  assert.ok(ok(await writeServerTime('public', 'studios/kratos/joinRequests/p1', { ...noConsent, key: 'N'.repeat(24), planId: 'half' })), 'new join page');
  assert.ok(ok(await writeServerTime('public', 'studios/kratos/joinRequests/p2', { ...noConsent, key: 'N'.repeat(24), planId: '' })), 'not sure yet');
  assert.ok(ok(await writeServerTime('public', 'studios/kratos/joinRequests/p3', { ...request, key: 'N'.repeat(24) })), 'old cached join page');
});

t('enquiries are owner-only and their fields are checked', async () => {
  assert.ok(ok(await write('owner', 'studios/kratos/enquiries/e1', enquiry)));
  assert.ok(ok(await write('owner', 'studios/kratos/enquiries/e1', { ...enquiry, lastMessaged: '2026-12-13' })));
  assert.ok(ok(await list('owner', 'studios/kratos/enquiries')));
  const bad = [{ ...enquiry, received: 'bad' }, { ...enquiry, name: 'x'.repeat(101) }, { ...enquiry, extra: 1 },
    { ...enquiry, planId: 'p'.repeat(41) }, { ...enquiry, notes: 'n'.repeat(501) }, { phone: '1' }];
  for (const d of bad) assert.ok(!ok(await write('owner', 'studios/kratos/enquiries/bad', d)), JSON.stringify(d));
  for (const who of ['public', 'stranger', 'unverified']) {
    assert.ok(!ok(await list(who, 'studios/kratos/enquiries')), who + ' listed enquiries');
    assert.ok(!ok(await write(who, 'studios/kratos/enquiries/e2', enquiry)), who + ' wrote an enquiry');
  }
  assert.ok(ok(await del('owner', 'studios/kratos/enquiries/e1')));
});

t('the public plan list is readable by anyone, writable only by the owner', async () => {
  const plans = { plans: [{ id: 'half', name: '6 months', price: 5000, days: 180 }] };
  assert.ok(ok(await write('owner', 'studios/kratos/public/plans', plans)));
  for (const who of ['public', 'stranger', 'unverified']) {
    assert.ok(ok(await read(who, 'studios/kratos/public/plans')), who + ' read plans');
    assert.ok(!ok(await write(who, 'studios/kratos/public/plans', plans)), who + ' wrote plans');
    assert.ok(!ok(await read(who, 'studios/kratos')), who + ' read settings');
  }
});

const profile = { admissionNo: '120', address: 'Near ICICI Bank, Kalady', phone2: '9876500000', gender: 'female', age: 27,
  guardianName: 'Rao', guardianPhone: '9876511111', experience: '1 year', goal: 'Strength', health: 'None',
  termsAt: '2026-12-13', termsVersion: 1, termsHow: 'paper' };

t('members may hold the admission form fields, within limits', async () => {
  assert.ok(ok(await write('owner', 'studios/kratos/members/f1', { ...member, ...profile })));
  for (const [k, v] of [['age', 200], ['age', '27'], ['gender', 'x'], ['address', 'a'.repeat(301)], ['health', 'h'.repeat(501)],
    ['phone2', '1'.repeat(21)], ['termsHow', 'email'], ['termsVersion', 'one'], ['caste', 'x'], ['religion', 'y']])
    assert.ok(!ok(await write('owner', 'studios/kratos/members/f2', { ...member, ...profile, [k]: v })), `member ${k}=${String(v).slice(0, 10)} allowed`);
});

t('join requests may carry the form fields and the terms tick; old pages still work', async () => {
  const { termsAt, termsVersion, termsHow, admissionNo, ...form } = profile;
  assert.ok(ok(await write('admin', 'studios/kratos', { plans: [], joinKey: KEY })));   // an earlier test makes a new code
  const old = { name: 'Asha Rao', phone: '98765 11111', planId: 'monthly', key: KEY };
  assert.ok(ok(await writeServerTime('public', 'studios/kratos/joinRequests/form-old', old)), 'old page request refused');
  assert.ok(ok(await writeServerTime('public', 'studios/kratos/joinRequests/form-new', { ...old, ...form, terms: 1 })), 'new request refused');
  for (const [k, v] of [['caste', 'x'], ['health', 'h'.repeat(501)], ['age', 4], ['terms', 'yes'], ['admissionNo', '5'], ['termsHow', 'paper']])
    assert.ok(!ok(await writeServerTime('public', `studios/kratos/joinRequests/bad${k}`, { ...old, ...form, terms: 1, [k]: v })), `request ${k} allowed`);
});

// Daily check-in: one visit per number per day, the id is `${day}_${10 digits}`.
const pad = n => String(n).padStart(2, '0');
const dayStr = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const TODAY = dayStr(new Date());
const visit = { phone: '9876543210', how: 'qr', key: CKEY };
const vpath = (n = '9876543210', day = TODAY) => `studios/kratos/visits/${day}_${n}`;
const checkIn = (who, path, data) => writeServerTime(who, path, data, 'at');

t('anyone with the current check-in code can mark a number in, once a day', async () => {
  assert.ok(ok(await write('admin', 'studios/kratos', { plans: [], joinKey: KEY, checkinKey: CKEY })));
  assert.ok(ok(await checkIn('public', vpath(), visit)));
  assert.ok(!ok(await checkIn('public', vpath(), visit)), 'second check-in the same day');
  assert.ok(ok(await checkIn('stranger', vpath('9000000001'), { ...visit, phone: '9000000001' })));
});

t('check-ins with a wrong code, wrong id or extra fields are refused', async () => {
  const later = dayStr(new Date(Date.now() + 5 * 864e5)), earlier = dayStr(new Date(Date.now() - 5 * 864e5));
  const bad = [
    [vpath('9111111111'), { ...visit, phone: '9111111111', key: KEY }, 'join code'],
    [vpath('9111111112'), { ...visit, phone: '9111111112', key: 'X'.repeat(24) }, 'wrong code'],
    [vpath('9111111113'), { ...visit }, 'phone differs from id'],
    [vpath('9111111114'), { ...visit, phone: '9111111114', how: 'desk' }, 'public desk visit'],
    [vpath('9111111115'), { ...visit, phone: '9111111115', name: 'x' }, 'extra field'],
    [vpath('9111111116', later), { ...visit, phone: '9111111116' }, 'future day'],
    [vpath('9111111117', earlier), { ...visit, phone: '9111111117' }, 'past day'],
    ['studios/kratos/visits/today_9111111118', { ...visit, phone: '9111111118' }, 'bad id'],
    [`studios/kratos/visits/${TODAY}_911111111`, { ...visit, phone: '911111111' }, '9 digits'],
  ];
  for (const [p, d, why] of bad) assert.ok(!ok(await checkIn('public', p, d)), why);
  assert.ok(!ok(await write('public', vpath('9111111119'), { ...visit, phone: '9111111119', at: '2026-12-17' })), 'client-chosen time');
  assert.ok(!ok(await checkIn('public', `studios/nokey/visits/${TODAY}_9111111120`, { ...visit, phone: '9111111120' })), 'gym with no check-in code');
});

// Member numbers (visit id `${day}_${no}`) and check-out: the page may add `out` once, with the current code.
const checkOut = (who, path, key = CKEY) => call(who, 'POST', `${DOCS}:commit`, { writes: [{
  update: { name: `projects/${PROJECT}/databases/(default)/documents/${path}`, fields: fields({ key }) },
  updateMask: { fieldPaths: ['key'] }, currentDocument: { exists: true },
  updateTransforms: [{ fieldPath: 'out', setToServerValue: 'REQUEST_TIME' }] }] });
t('visits by member number: added with the code, checked out once, nothing else changed', async () => {
  const np = (n, day = TODAY) => `studios/kratos/visits/${day}_${n}`, nv = { no: 12, how: 'qr', key: CKEY };
  assert.ok(ok(await write('admin', 'studios/kratos', { plans: [], joinKey: KEY, checkinKey: CKEY })));
  assert.ok(ok(await checkIn('public', np(12), nv)));
  assert.ok(!ok(await checkIn('public', np(12), nv)), 'second check-in the same day');
  for (const [p, d, why] of [[np(13), { ...nv }, 'number differs from id'], [np(14), { ...nv, no: '14' }, 'number as text'],
      [np('014'), { ...nv, no: 14 }, 'leading zero'], [np(0), { ...nv, no: 0 }, 'zero'], [np(100000), { ...nv, no: 100000 }, 'too big'],
      [np(15), { ...nv, no: 15, phone: '9876543210' }, 'number and phone'], [np(16), { ...nv, no: 16, out: 1 }, 'out at check-in']])
    assert.ok(!ok(await checkIn('public', p, d)), why);
  assert.ok(!ok(await checkOut('public', np(12), 'X'.repeat(24))), 'check-out with a wrong code');
  assert.ok(ok(await checkOut('public', np(12))));
  assert.ok(!ok(await checkOut('public', np(12))), 'second check-out');
  assert.ok(!ok(await checkOut('public', np(17))), 'check-out with no visit');
  assert.ok(!ok(await write('public', np(12), { ...nv, at: '2026-12-17' })), 'public change of a visit');
  assert.ok(ok(await checkIn('owner', np(18), { no: 18, how: 'desk' })), 'desk visit by number');
  assert.ok(ok(await checkOut('public', np(18))), 'check-out of a desk visit');
  assert.ok(ok(await del('owner', np(12))), 'the desk removes a mistaken visit');
});

// Visit goal progress (public/goals.js): the check-in page steps a member's record on by one visit.
t('goal progress: written with the check-in code only after a visit, one step at a time', async () => {
  assert.ok(ok(await write('admin', 'studios/kratos', { plans: [], joinKey: KEY, checkinKey: CKEY })));
  const sp = `studios/kratos/stats/${'b'.repeat(64)}`, wk = TODAY;
  const st = { no: 41, t: 1, d: TODAY, per: 'week', p: wk, c: 1, g: null, s: 0, key: CKEY };
  assert.ok(!ok(await write('public', sp, st)), 'no visit yet');
  assert.ok(ok(await checkIn('public', `studios/kratos/visits/${TODAY}_41`, { no: 41, how: 'qr', key: CKEY })));
  for (const [d, why] of [[{ ...st, key: 'X'.repeat(24) }, 'wrong code'], [{ ...st, t: 5 }, 'starts above one'],
      [{ ...st, no: 42 }, 'another member'], [{ ...st, extra: 1 }, 'extra field'], [{ ...st, per: 'year' }, 'bad period'],
      [{ ...st, c: 40 }, 'count too high']])
    assert.ok(!ok(await write('public', sp, d)), why);
  assert.ok(!ok(await write('public', `studios/kratos/stats/short`, st)), 'id is not a hash');
  assert.ok(ok(await write('public', sp, st)));
  assert.ok(ok(await read('public', sp)));
  assert.ok(!ok(await write('public', sp, { ...st, t: 2 })), 'the same day counted twice');
  for (const who of ['public', 'stranger', 'unverified']) {
    assert.ok(!ok(await list(who, 'studios/kratos/stats')), who + ' listed progress');
    assert.ok(!ok(await del(who, sp)), who + ' deleted progress');
  }
  const { key, ...mine } = st;
  assert.ok(ok(await write('owner', sp, { ...mine, t: 9, s: 3 })), 'the owner may set any value');
  assert.ok(!ok(await write('owner', sp, { ...mine, key: CKEY })), 'the owner never stores the code');
  assert.ok(ok(await list('owner', 'studios/kratos/stats')));
  assert.ok(ok(await del('owner', sp)));
});

t('notification phones: only the owner may read, add or remove one', async () => {
  const p = `studios/kratos/devices/${'b'.repeat(64)}`;
  assert.ok(ok(await write('owner', p, { t: 'token' })));
  assert.ok(ok(await list('owner', 'studios/kratos/devices')));
  for (const who of ['public', 'stranger', 'unverified']) {
    assert.ok(!ok(await read(who, p)), who + ' read a token');
    assert.ok(!ok(await write(who, p, { t: 'x' })), who + ' wrote a token');
    assert.ok(!ok(await del(who, p)), who + ' deleted a token');
  }
  assert.ok(ok(await del('owner', p)));
});

t('greeting names: anyone may get one by its id, only the owner may list or write them', async () => {
  const gpath = `studios/kratos/greet/${'a'.repeat(64)}`;
  assert.ok(ok(await write('owner', gpath, { n: 'Meera' })));
  assert.ok(ok(await read('public', gpath)));
  for (const who of ['public', 'stranger', 'unverified']) {
    assert.ok(!ok(await list(who, 'studios/kratos/greet')), who + ' listed names');
    assert.ok(!ok(await write(who, gpath, { n: 'X' })), who + ' wrote a name');
    assert.ok(!ok(await del(who, gpath)), who + ' deleted a name');
  }
  assert.ok(ok(await list('owner', 'studios/kratos/greet')));
  assert.ok(!ok(await write('owner', gpath, { n: 'Meera', phone: '9876543210' })), 'extra field');
  assert.ok(!ok(await write('owner', gpath, { n: 'x'.repeat(31) })), 'name too long');
  assert.ok(!ok(await write('owner', gpath, { n: '' })), 'empty name');
  assert.ok(!ok(await write('owner', 'studios/kratos/greet/short', { n: 'Meera' })), 'id is not a hash');
  assert.ok(ok(await del('owner', gpath)));
});

t('only the owner can see visits or mark someone in at the desk', async () => {
  for (const who of ['public', 'stranger', 'unverified']) {
    assert.ok(!ok(await list(who, 'studios/kratos/visits')), who + ' listed visits');
    assert.ok(!ok(await read(who, vpath())), who + ' read a visit');
    assert.ok(!ok(await del(who, vpath())), who + ' deleted a visit');
  }
  assert.ok(ok(await list('owner', 'studios/kratos/visits')));
  const desk = { phone: '9222222222', how: 'desk' };
  assert.ok(ok(await checkIn('owner', vpath('9222222222'), desk)));
  assert.ok(!ok(await checkIn('owner', vpath('9222222223'), { ...desk, phone: '9222222223', key: CKEY })), 'desk visit with a key');
  assert.ok(!ok(await checkIn('stranger', vpath('9222222224'), { ...desk, phone: '9222222224' })), 'stranger desk visit');
  assert.ok(ok(await del('owner', vpath('9222222222'))));
});

t('a new check-in code stops the old one, and leaves the join code alone', async () => {
  const NEW = 'D'.repeat(24);
  assert.ok(ok(await write('owner', 'studios/kratos', { plans: [], joinKey: KEY, checkinKey: NEW })));
  assert.ok(!ok(await checkIn('public', vpath('9333333331'), { ...visit, phone: '9333333331' })));
  assert.ok(ok(await checkIn('public', vpath('9333333332'), { ...visit, phone: '9333333332', key: NEW })));
  assert.ok(ok(await writeServerTime('public', 'studios/kratos/joinRequests/afterck', request)));
});
