// Daily check-in helpers, shared by the check-in page and the app. One visit per member per day:
// the visit's id is `${day}_${member number}`. Visits saved before member numbers use the 10-digit phone
// (`${day}_${phone}`, {phone}) and are still matched (see firestore.rules).
import { normPhone } from './fields.js';

export const phone10 = p => normPhone(p) || '';
export const visitId = (day, phone) => { const n = phone10(phone); return n ? `${day}_${n}` : null; };
// Firestore Timestamp, a number of ms (fake SDK) or an ISO string
export const atMs = at => at && typeof at.toMillis === 'function' ? at.toMillis() : typeof at === 'number' ? at : typeof at === 'string' ? Date.parse(at) : NaN;
const pad = n => String(n).padStart(2, '0');
export const dayOf = at => { const d = new Date(atMs(at)); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

// Member number: a whole number 1-99999, given once and never changed. " 012 " reads as 12.
export const memberNoOf = x => { const s = String(x ?? '').trim(); return /^\d{1,6}$/.test(s) && +s >= 1 && +s <= 99999 ? +s : null; };
export const visitIdNo = (day, no) => { const n = memberNoOf(no); return n ? `${day}_${n}` : null; };
// Members who need a number (none yet, or one an earlier member already has), numbered from the highest + 1
// in joining order, same day A-Z. The first run numbers everyone 1, 2, 3... last: the highest number ever
// given, so a deleted member's number (and the check-ins under it) never passes to someone else.
const byJoin = (a, b) => (a.joined || '9999').localeCompare(b.joined || '9999') || String(a.name || '').localeCompare(String(b.name || ''), 'en', { sensitivity: 'base' });
export function assignNumbers(members, last) {
  const used = new Set(), need = [];
  for (const m of [...members].sort(byJoin)) { const n = memberNoOf(m.memberNo); if (n && !used.has(n)) used.add(n); else need.push(m); }
  let next = Math.max(memberNoOf(last) || 0, ...used);
  return need.map(m => ({ id: m.id, memberNo: ++next }));
}

const newest = (a, b) => atMs(b.at) - atMs(a.at);
const isMine = (v, m) => v.no != null ? v.no === memberNoOf(m.memberNo) : !!v.phone && v.phone === phone10(m.phone);
export function todayVisits(visits, members, day) {
  return visits.filter(v => dayOf(v.at) === day).sort(newest).map(v => ({ ...v, member: members.find(m => isMine(v, m)) || null }));
}
export function memberVisits(visits, member) {
  return member ? visits.filter(v => isMine(v, member)).sort(newest) : [];
}
// Who has not come for a while. `last` is kept on the phone: member number (or 10-digit phone for old visits) ->
// the last 3 days they came, newest first. Three, so removing a mistaken check-in falls back to the one before.
const dayGap = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
export function addSeen(last, visits) {
  const out = { ...last };
  for (const v of visits) {
    const k = v.no ?? v.phone;
    if (k && Number.isFinite(atMs(v.at))) out[k] = [...new Set([dayOf(v.at), ...(out[k] || [])])].sort().reverse().slice(0, 3);
  }
  return out;
}
// The last day a member came, or null if they never checked in. hidden: ids of visits removed on screen.
export function lastSeen(m, last, visits, hidden = new Set()) {
  const stored = [memberNoOf(m.memberNo), phone10(m.phone)].filter(Boolean).flatMap(k => (last[k] || []).filter(d => !hidden.has(`${d}_${k}`)));
  return [...stored, ...memberVisits(visits, m).map(v => dayOf(v.at))].sort().at(-1) || null;
}
// 'absent' after more than s.absent days, 'gone' (stopped coming) from s.gone days, else null.
export function absenceOf(day, today, s) {
  const n = day ? dayGap(day, today) : 0;
  return n >= s.gone ? 'gone' : n > s.absent ? 'absent' : null;
}
// The two numbers from Settings. 45 at most: a new phone looks back 60 days, so it must still find people who stopped.
export function cleanAbsence(a) {
  const num = (v, lo, hi, def) => { const n = Math.round(Number(v)); return n >= 1 ? Math.min(hi, Math.max(lo, n)) : Math.max(lo, def); };
  const absent = num(a && a.absent, 2, 30, 5);
  return { absent, gone: num(a && a.gone, absent + 2, 45, 20) };
}
// The check-in page greets members by first name. The owner app publishes one doc per active member in
// studios/<id>/greet/<greetId>, holding only {n: first name}. Its id is a SHA-256 of the check-in code and
// the member number, so the list shows no numbers, and a new code replaces every id. The rules allow reading one
// doc by its id but not listing them.
export const firstName = name => (String(name || '').trim().split(/\s+/)[0] || '').slice(0, 30);
export const greetId = async (key, no) => { const n = memberNoOf(no); return n ? keyHash(`${key}:${n}`) : null; };
export async function keyHash(key) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}
