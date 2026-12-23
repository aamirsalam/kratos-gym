// Morning summary for the owner's phones, run by .github/workflows/notify.yml.
//   SA_FILE=<service account json> PROJECT=<firebase project> node tools/notify.mjs
// Counts only: no names are read or sent. The repo's logs are public, so nothing about the gym is printed.
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { statusOf, daysBetween } from '../public/billing.js';

export const indiaToday = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

export function summary({ members, requests, today }) {
  const act = members.filter(m => m.active !== false && m.paidUntil), n = f => act.filter(f).length;
  const verb = c => c === 1 ? 'expires' : 'expire';
  const day = n(m => statusOf(m.paidUntil, today) === 'today'), soon = n(m => statusOf(m.paidUntil, today) === 'soon'), gone = n(m => daysBetween(m.paidUntil, today) === 1);
  return [day && `${day} ${verb(day)} today`, soon && `${soon} ${verb(soon)} soon`, gone && `${gone} expired yesterday`,
    requests && `${requests} join request${requests === 1 ? '' : 's'} waiting`].filter(Boolean).join(', ');
}

async function accessToken(sa, fetchFn) {
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url'), iat = Math.floor(Date.now() / 1000), aud = 'https://oauth2.googleapis.com/token';
  const head = b64({ alg: 'RS256', typ: 'JWT' }) + '.' + b64({ iss: sa.client_email, aud, iat, exp: iat + 600,
    scope: 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging' });
  const assertion = head + '.' + createSign('RSA-SHA256').update(head).sign(sa.private_key, 'base64url');
  const r = await fetchFn(aud, { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) });
  if (!r.ok) throw new Error('Sign-in failed: ' + r.status);
  return (await r.json()).access_token;
}

export async function run({ project, sa, today = indiaToday(), always = false, fetchFn = fetch, log = console.log }) {
  const headers = { Authorization: 'Bearer ' + await accessToken(sa, fetchFn), 'Content-Type': 'application/json' };
  const api = 'https://firestore.googleapis.com/v1/', base = `${api}projects/${project}/databases/(default)/documents/studios/kratos/`;
  async function all(col, ...fields) {
    const out = [], mask = fields.map(f => '&mask.fieldPaths=' + f).join('');
    for (let page = ''; ;) {
      const r = await fetchFn(`${base}${col}?pageSize=300${mask}${page && '&pageToken=' + encodeURIComponent(page)}`, { headers });
      if (!r.ok) throw new Error(`Reading ${col} failed: ${r.status}`);
      const j = await r.json(); out.push(...(j.documents || []));
      if (!(page = j.nextPageToken)) return out;
    }
  }
  const devices = await all('devices', 't');
  if (!devices.length) return log('No phone has notifications on.');
  const members = (await all('members', 'paidUntil', 'active')).map(({ fields: f = {} }) => ({ paidUntil: f.paidUntil?.stringValue, active: f.active?.booleanValue }));
  const body = summary({ members, requests: (await all('joinRequests', 'createdAt')).length, today }) || (always ? 'Nothing due today.' : '');
  if (!body) return log('Nothing to report.');
  let sent = 0, gone = 0, failed = 0;
  for (const d of devices) {
    const r = await fetchFn(`https://fcm.googleapis.com/v1/projects/${project}/messages:send`, { method: 'POST', headers, body: JSON.stringify({ message: {
      token: d.fields?.t?.stringValue, data: { title: 'Kratos Gym', body }, webpush: { headers: { TTL: '43200', Urgency: 'high' } } } }) });
    if (r.ok) { sent++; continue; }
    const e = (await r.json().catch(() => ({}))).error || {};
    // the app was removed or notifications were turned off on that phone
    if (r.status === 404 && (e.details || []).some(x => x.errorCode === 'UNREGISTERED')) { gone++; await fetchFn(api + d.name, { method: 'DELETE', headers }); continue; }
    failed++; log(`Send failed: ${r.status} ${e.status || ''}`);
  }
  log(`Done: ${sent} sent, ${gone} removed, ${failed} failed.`);
  if (failed && !sent) throw new Error('No phone could be reached.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run({ project: process.env.PROJECT, sa: JSON.parse(readFileSync(process.env.SA_FILE, 'utf8')), always: process.env.ALWAYS === 'true' })
    .catch(e => { console.error(e.message); process.exit(1); });
