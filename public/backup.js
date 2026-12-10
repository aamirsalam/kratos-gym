// Checks a backup file before it is restored, and keeps only the fields the app uses.
// A backup is untrusted input: anyone can edit the JSON, and a restore writes it to the database.
// Throws an Error with a plain message if the file is not usable.

const ID = /^[A-Za-z0-9_-]{1,40}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;
const KEY = /^\d{4}-\d{2}-\d{2}\|[A-Za-z0-9_-]{1,40}$/;
const MAX = { students: 5000, batches: 200, payments: 200000, attendance: 100000 };

const fail = m => { throw new Error(m); };
const str = (v, max, def = '') => typeof v === 'string' ? v.slice(0, max) : def;
const num = (v, max = 10000000) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= max ? n : 0; };
const id = (v, what) => ID.test(v) ? v : fail(`Invalid ${what} id`);
const date = (v, what) => DATE.test(String(v || '').slice(0, 10)) ? String(v).slice(0, 10) : fail(`Invalid ${what} date`);
const list = (v, max, what) => Array.isArray(v) && v.length <= max ? v : fail(`Too many or missing ${what}`);
const obj = v => v && typeof v === 'object' && !Array.isArray(v) ? v : {};
const own = Object.prototype.hasOwnProperty;

export function sanitizeBackup(d, defaults) {
  if (!d || typeof d !== 'object') fail('Not a backup file');
  const out = { ...defaults };

  out.batches = list(d.batches, MAX.batches, 'batches').map(b => ({
    id: id(b && b.id, 'batch'),
    name: str(b.name, 100),
    days: (Array.isArray(b.days) ? b.days : []).filter(x => Number.isInteger(x) && x >= 0 && x <= 6).slice(0, 7),
    time: str(b.time, 50),
  }));
  const batchIds = new Set(out.batches.map(b => b.id));

  out.students = list(d.students, MAX.students, 'students').map(s => {
    const r = {
      id: id(s && s.id, 'student'),
      name: str(s.name, 100),
      phone: str(s.phone, 20),
      batchId: ID.test(s.batchId) && batchIds.has(s.batchId) ? s.batchId : '',
      fee: num(s.fee),
      joined: DATE.test(String(s.joined || '').slice(0, 10)) ? String(s.joined).slice(0, 10) : new Date().toISOString().slice(0, 10),
      notes: str(s.notes, 500),
      active: s.active !== false,
    };
    if (s.left) r.left = date(s.left, 'left');
    return r;
  });
  const studentIds = new Set(out.students.map(s => s.id));

  // payments for students that are not in the file are dropped, not fatal
  out.payments = (d.payments === undefined ? [] : list(d.payments, MAX.payments, 'payments')).filter(p => p && studentIds.has(p.studentId)).map(p => ({
    id: id(p.id, 'payment'),
    studentId: p.studentId,
    month: MONTH.test(p.month) ? p.month : fail('Invalid payment month'),
    amount: num(p.amount),
    date: date(p.date, 'payment'),
    mode: str(p.mode, 30),
  }));

  out.attendance = {}; out.off = {}; out.makeup = {};
  const att = obj(d.attendance);
  if (Object.keys(att).length > MAX.attendance) fail('Too many attendance records');
  for (const k of Object.keys(att)) {
    if (!KEY.test(k)) fail('Invalid attendance key');
    out.attendance[k] = (Array.isArray(att[k]) ? att[k] : []).filter(x => studentIds.has(x));
  }
  const off = obj(d.off);
  for (const k of Object.keys(off)) {
    if (!KEY.test(k)) fail('Invalid no-class key');
    out.off[k] = str(off[k], 200);
  }
  const mk = obj(d.makeup);
  for (const k of Object.keys(mk)) {
    if (!KEY.test(k)) fail('Invalid make-up key');
    out.makeup[k] = {};
    const m = obj(mk[k]);
    for (const sid of Object.keys(m)) {
      if (!studentIds.has(sid)) continue;
      out.makeup[k][sid] = { on: date(m[sid] && m[sid].on, 'make-up'), note: str(m[sid].note, 200) };
    }
  }

  out.defaultFee = num(d.defaultFee, 10000000) || defaults.defaultFee;
  const due = Math.round(Number(d.dueDay));
  out.dueDay = due >= 1 && due <= 28 ? due : defaults.dueDay;
  out.waTemplate = str(d.waTemplate, 1000) || defaults.waTemplate;
  out.receiptTemplate = str(d.receiptTemplate, 1000) || defaults.receiptTemplate;
  out.lastBackup = typeof d.lastBackup === 'string' && !Number.isNaN(Date.parse(d.lastBackup)) ? d.lastBackup : null;
  return out;
}
