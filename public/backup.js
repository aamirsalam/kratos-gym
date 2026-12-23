// Checks a backup file before it is restored, and keeps only the fields the app uses.
// A backup is untrusted input: anyone can edit the JSON, and a restore writes it to the database.
// Throws an Error with a plain message if the file is not usable.
import { isRealDate, SEED_PLANS, todayStr as today } from './billing.js';
import { cleanProfile } from './fields.js';
import { memberNoOf, cleanAbsence } from './visits.js';

const ID = /^[A-Za-z0-9_-]{1,40}$/;
const MAX = { members: 5000, payments: 200000, plans: 20, enquiries: 5000 };
const KINDS = ['join', 'plan'];

const fail = m => { throw new Error(m); };
const str = (v, max, def = '') => typeof v === 'string' ? v.slice(0, max) : def;
const num = (v, max = 10000000) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= max ? n : 0; };
const id = (v, what) => ID.test(v) ? v : fail(`Invalid ${what} id`);
const date = (v, what) => isRealDate(v) ? v : fail(`Invalid ${what} date`);
const dateOrNull = (v, what) => v === null || v === undefined || v === '' ? null : date(v, what);
const list = (v, max, what) => Array.isArray(v) && v.length <= max ? v : fail(`Too many or missing ${what}`);

export function sanitizeBackup(d, defaults) {
  if (!d || typeof d !== 'object') fail('Not a backup file');
  if (!Array.isArray(d.members)) fail('Not a Kratos Gym backup');
  const out = { ...defaults, version: 4 };

  const last = memberNoOf(d.lastMemberNo);
  if (last) out.lastMemberNo = last;

  const plans = d.plans === undefined ? [] : list(d.plans, MAX.plans, 'plans');
  out.plans = plans.map(p => ({
    id: id(p && p.id, 'plan'),
    name: str(p.name, 50),
    price: num(p.price),
    days: Number(p.days),
    joinFee: num(p.joinFee),
  })).filter(p => Number.isInteger(p.days) && p.days >= 1 && p.days <= 3650);
  if (!out.plans.length) out.plans = SEED_PLANS.map(p => ({ ...p }));

  const nos = new Set(); // a member number that repeats is dropped; the app gives that member a new one
  out.members = list(d.members, MAX.members, 'members').map(m => {
    const r = {
      id: id(m && m.id, 'member'),
      name: str(m.name, 100),
      phone: str(m.phone, 20),
      joined: isRealDate(m.joined) ? m.joined : today(),
      planId: ID.test(m.planId) ? m.planId : out.plans[0].id,
      paidUntil: dateOrNull(m.paidUntil, 'paid-until'),
      notes: str(m.notes, 500),
      active: m.active !== false,
    };
    if (m.left) r.left = date(m.left, 'left');
    const no = memberNoOf(m.memberNo);
    if (no && !nos.has(no)) { nos.add(no); r.memberNo = no; }
    return { ...r, ...cleanProfile(m) };
  });
  const memberIds = new Set(out.members.map(m => m.id));

  // payments for members that are not in the file are dropped, not fatal
  out.payments = (d.payments === undefined ? [] : list(d.payments, MAX.payments, 'payments')).filter(p => p && memberIds.has(p.memberId)).map(p => {
    const r = {
      id: id(p.id, 'payment'),
      memberId: p.memberId,
      kind: KINDS.includes(p.kind) ? p.kind : fail('Invalid payment kind'),
      planId: ID.test(p.planId) ? p.planId : '',
      amount: num(p.amount),
      date: date(p.date, 'payment'),
      mode: str(p.mode, 30),
    };
    if (r.kind === 'plan') {
      r.coverStart = date(p.coverStart, 'cover start');
      r.coverEnd = date(p.coverEnd, 'cover end');
      r.prevPaidUntil = dateOrNull(p.prevPaidUntil, 'previous paid-until');
    }
    return r;
  });

  out.enquiries = (d.enquiries === undefined ? [] : list(d.enquiries, MAX.enquiries, 'enquiries')).map(e => ({
    id: id(e && e.id, 'enquiry'),
    name: str(e.name, 100),
    phone: str(e.phone, 20),
    planId: ID.test(e.planId) ? e.planId : '',
    received: date(e.received, 'enquiry'),
    lastMessaged: dateOrNull(e.lastMessaged, 'enquiry'),
    notes: str(e.notes, 500),
  }));

  out.waTemplate = str(d.waTemplate, 1000) || defaults.waTemplate;
  out.receiptTemplate = str(d.receiptTemplate, 1000) || defaults.receiptTemplate;
  out.marketingTemplate = str(d.marketingTemplate, 1000) || defaults.marketingTemplate;
  out.absentTemplate = str(d.absentTemplate, 1000) || defaults.absentTemplate;
  out.absence = cleanAbsence(d.absence);
  out.lastBackup = typeof d.lastBackup === 'string' && !Number.isNaN(Date.parse(d.lastBackup)) ? d.lastBackup : null;
  return out;
}
