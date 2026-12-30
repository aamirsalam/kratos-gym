// Admission form fields shared by the app, the join page, backups and the form scan.
// Limits here must match firestore.rules (validMember, joinRequests).
// Never stored, even though the paper form asks: religion, caste, date of birth, body measurements, photo.
import { isRealDate } from './billing.js';

export const GENDERS = ['male', 'female', 'other'];

export const PROFILE = [
  { key: 'admissionNo', label: 'Admission no.', type: 'text', max: 20 },
  { key: 'address', label: 'Address', type: 'text', max: 300 },
  { key: 'phone2', label: 'Second phone', type: 'phone' },
  { key: 'gender', label: 'Gender', type: 'gender' },
  { key: 'age', label: 'Age when joining', type: 'age' },
  { key: 'guardianName', label: 'Guardian name', type: 'text', max: 100 },
  { key: 'guardianPhone', label: 'Guardian phone', type: 'phone' },
  { key: 'experience', label: 'Gym experience', type: 'text', max: 100 },
  { key: 'goal', label: 'Goal', type: 'text', max: 200 },
  { key: 'health', label: 'Health notes', type: 'text', max: 500 },
];

// What a scan of page 1 may fill. Health notes are on page 2 and are never scanned.
export const SCAN_KEYS = ['name', 'phone', 'joined', 'admissionNo', 'address', 'phone2', 'gender', 'age',
  'guardianName', 'guardianPhone', 'experience', 'goal'];

export const TERMS_VERSION = 1;
export const TERMS = [
  'Indiscipline is not allowed for any reason.',
  'Exercise only as your trainer instructs. Otherwise the gym is not responsible for any accident.',
  'Keep money, phones and other valuables safe yourself when you come to train.',
  'Bring a T-shirt, tracksuit, towel, face mask and gloves every time you train.',
  'Pay the fee every month on your admission date. Otherwise you cannot train.',
  'If you pay monthly and stop for 3 months in a row, you must take a new admission when you return.',
  'Fees paid are not refunded for any reason.',
  'Put equipment back where it belongs after use.',
  'Kratos Gym is not responsible for physical or mental injury, or death, during training.',
  'You alone are responsible for any loss or damage caused by your carelessness while exercising.',
  'Members under 15 must come with an adult.',
  'If you are not happy with your progress, please tell the management.',
];

// '' when empty, the 10-digit number when valid, null when it can't be a mobile number.
export function normPhone(v) {
  const s = String(v ?? '').trim();
  if (!s) return '';
  if (/[^\d\s+()-]/.test(s)) return null;
  let d = s.replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^\d{10}$/.test(d) ? d : null;
}

const text = (v, max) => typeof v === 'string' || typeof v === 'number' ? String(v).trim().replace(/\s+/g, ' ').slice(0, max) : '';

function cleanOne(f, v) {
  if (f.type === 'text') return text(v, f.max) || undefined;
  if (f.type === 'phone') return normPhone(v) || undefined;
  if (f.type === 'gender') { const g = String(v ?? '').trim().toLowerCase(); return GENDERS.includes(g) ? g : undefined; }
  if (f.type === 'age') { const s = String(v ?? '').trim(); const n = /^\d{1,3}$/.test(s) ? Number(s) : NaN; return n >= 5 && n <= 100 ? n : undefined; }
}

// Only the profile fields (and terms acceptance), cleaned; empty or invalid values are left out.
export function cleanProfile(d) {
  const out = {};
  if (!d || typeof d !== 'object') return out;
  for (const f of PROFILE) { const v = cleanOne(f, d[f.key]); if (v !== undefined) out[f.key] = v; }
  if (isRealDate(d.termsAt) && Number.isInteger(d.termsVersion) && d.termsVersion >= 1 && d.termsVersion <= 99
      && ['online', 'paper'].includes(d.termsHow)) Object.assign(out, { termsAt: d.termsAt, termsVersion: d.termsVersion, termsHow: d.termsHow });
  return out;
}

// What the form scan returned, reduced to the fields we allow it to fill.
export function pickScan(o) {
  if (!o || typeof o !== 'object') return {};
  const keep = Object.fromEntries(SCAN_KEYS.filter(k => k in o).map(k => [k, o[k]]));
  const out = cleanProfile(keep);
  const name = text(keep.name, 100); if (name) out.name = name;
  const phone = normPhone(keep.phone); if (phone) out.phone = phone;
  if (isRealDate(keep.joined)) out.joined = keep.joined;
  return Object.fromEntries(SCAN_KEYS.filter(k => k in out).map(k => [k, out[k]]));
}

// Where something sits on the form photo, as fractions of its width and height: {x, y, w, h}.
// The model's box is [ymin, xmin, ymax, xmax] out of 1000. Undefined when it can't be a real spot on the page:
// the wrong shape, back to front, empty, or so big it would point at nothing in particular.
const r3 = n => Math.round(n * 1000) / 1000;
export function toBox(v) {
  if (!Array.isArray(v) || v.length !== 4 || !v.every(n => typeof n === 'number' && Number.isFinite(n) && n >= -10 && n <= 1010)) return undefined;
  const [y0, x0, y1, x1] = v.map(n => Math.min(1000, Math.max(0, n)) / 1000);
  const w = x1 - x0, h = y1 - y0;
  if (w < 0.005 || h < 0.005 || h > 0.5 || w * h > 0.4) return undefined;
  return { x: r3(x0), y: r3(y0), w: r3(w), h: r3(h) };
}

// The boxes the scan returned, kept only for fields it actually filled (got = pickScan's result).
export function pickBoxes(boxes, got) {
  if (!boxes || typeof boxes !== 'object' || !got) return {};
  return Object.fromEntries(SCAN_KEYS.filter(k => k in got).flatMap(k => { const b = toBox(boxes[k]); return b ? [[k, b]] : []; }));
}
