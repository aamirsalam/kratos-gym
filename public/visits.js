// Daily check-in helpers, shared by the check-in page and the app. One visit per number per day:
// the visit's id is `${day}_${10-digit number}` (see firestore.rules).
import { normPhone } from './fields.js';

export const phone10 = p => normPhone(p) || '';
export const visitId = (day, phone) => { const n = phone10(phone); return n ? `${day}_${n}` : null; };
// Firestore Timestamp, a number of ms (fake SDK) or an ISO string
export const atMs = at => at && typeof at.toMillis === 'function' ? at.toMillis() : typeof at === 'number' ? at : typeof at === 'string' ? Date.parse(at) : NaN;
const pad = n => String(n).padStart(2, '0');
export const dayOf = at => { const d = new Date(atMs(at)); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

const newest = (a, b) => atMs(b.at) - atMs(a.at);
export function todayVisits(visits, members, day) {
  const byPhone = new Map(members.map(m => [phone10(m.phone), m]).filter(([n]) => n));
  return visits.filter(v => dayOf(v.at) === day).sort(newest).map(v => ({ ...v, member: byPhone.get(v.phone) || null }));
}
export function memberVisits(visits, member) {
  const n = phone10(member && member.phone);
  return n ? visits.filter(v => v.phone === n).sort(newest) : [];
}
export async function keyHash(key) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}
