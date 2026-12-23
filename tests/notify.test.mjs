import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { summary, indiaToday, run } from '../tools/notify.mjs';

const T = '2026-12-23', m = (paidUntil, active) => ({ paidUntil, active });

test('summary counts each group, in order, and leaves out what is zero', () => {
  const members = [m('2026-12-23'), m('2026-12-23'), m('2026-12-24'), m('2026-12-26'), m('2026-12-27'), m('2026-12-22'), m('2026-12-21'), m(null), m('2026-12-23', false)];
  assert.equal(summary({ members, requests: 2, today: T }), '2 expire today, 2 expire soon, 1 expired yesterday, 2 join requests waiting');
  assert.equal(summary({ members: [m('2026-12-23')], requests: 1, today: T }), '1 expires today, 1 join request waiting');
  assert.equal(summary({ members: [m('2027-02-01'), m('2026-10-01'), m(null)], requests: 0, today: T }), '');
});

test('today is the day in India', () => {
  assert.equal(indiaToday(new Date('2026-12-22T19:00:00Z')), '2026-12-23');
  assert.equal(indiaToday(new Date('2026-12-22T18:00:00Z')), '2026-12-22');
});

const sa = { client_email: 'bot@x.test', private_key: generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey };
function world({ devices = ['tokA'], members = [], requests = 0, dead = [] }) {
  const calls = [], log = [], base = 'projects/p/databases/(default)/documents/studios/kratos/';
  const doc = (c, id, fields) => ({ name: base + c + '/' + id, fields });
  const fetchFn = async (url, o = {}) => {
    calls.push({ url, method: o.method || 'GET', body: o.body });
    const res = (status, b) => ({ ok: status < 300, status, json: async () => b });
    if (url.includes('oauth2')) return res(200, { access_token: 'at' });
    if (url.includes('messages:send')) return dead.includes(JSON.parse(o.body).message.token)
      ? res(404, { error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }) : res(200, {});
    if (o.method === 'DELETE') return res(200, {});
    if (url.includes('/devices')) return res(200, { documents: devices.map((t, i) => doc('devices', 'd' + i, { t: { stringValue: t } })) });
    if (url.includes('/members')) {   // two pages
      const second = url.includes('pageToken=n2'), rows = second ? members.slice(1) : members.slice(0, 1);
      return res(200, { documents: rows.map((x, i) => doc('members', 'm' + i, { paidUntil: { stringValue: x } })), ...(!second && members.length > 1 ? { nextPageToken: 'n2' } : {}) });
    }
    return res(200, requests ? { documents: Array.from({ length: requests }, (_, i) => doc('joinRequests', 'r' + i, {})) } : {});
  };
  return { calls, log, go: extra => run({ project: 'p', sa, today: T, fetchFn, log: x => log.push(x), ...extra }) };
}

test('no phone turned on: stops before reading any member', async () => {
  const w = world({ devices: [] }); await w.go();
  assert.ok(!w.calls.some(c => c.url.includes('/members') || c.url.includes('send')));
});

test('sends one message to each phone, reads every page, and asks only for the fields it counts', async () => {
  const w = world({ devices: ['tokA', 'tokB'], members: ['2026-12-23', '2026-12-24'], requests: 1 }); await w.go();
  const sent = w.calls.filter(c => c.url.includes('send')).map(c => JSON.parse(c.body).message);
  assert.deepEqual(sent.map(s => s.token), ['tokA', 'tokB']);
  assert.equal(sent[0].data.body, '1 expires today, 1 expires soon, 1 join request waiting');
  for (const c of w.calls.filter(c => c.url.includes('/members'))) assert.match(c.url, /mask\.fieldPaths=paidUntil&mask\.fieldPaths=active/);
});

test('nothing to report sends nothing, unless it is a test run', async () => {
  const w = world({ members: ['2027-05-01'] }); await w.go();
  assert.ok(!w.calls.some(c => c.url.includes('send')));
  await w.go({ always: true });
  assert.equal(JSON.parse(w.calls.find(c => c.url.includes('send')).body).message.data.body, 'Nothing due today.');
});

test('a phone that removed the app is forgotten; the log holds no token and no count (public repo)', async () => {
  const w = world({ devices: ['tokA', 'tokB'], members: ['2026-12-23'], dead: ['tokA'] }); await w.go();
  assert.deepEqual(w.calls.filter(c => c.method === 'DELETE').map(c => c.url.split('/').pop()), ['d0']);
  const log = w.log.join(' '); assert.ok(!/tok|expire/.test(log), log);
});
