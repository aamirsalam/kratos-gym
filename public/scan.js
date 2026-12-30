// Reads page 1 of a paper admission form with Gemini, through Firebase AI Logic (Gemini Developer API).
// Loaded only when the owner taps Scan (warm() runs while the camera is open). App Check (reCAPTCHA
// Enterprise) is started by app.js at launch (see appcheck.js); this reuses it. The photo is shrunk, sent once and not kept.
// The caller must still pass the reply through pickScan and pickBoxes (public/fields.js): the model's answer is untrusted.
import {getAI,getGenerativeModel,GoogleAIBackend,Schema} from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-ai.js';
import {SCAN_KEYS} from './fields.js';
import {startAppCheck} from './appcheck.js';

const MAX_SIDE = 1600, TIMEOUT_MS = 90000;
const PROMPT = `This photo is page 1 of a handwritten Kratos Gym membership form.
Read only these fields and return them as JSON. Leave out any field that is blank or that you cannot read; never guess.
- admissionNo: "Admin No"
- joined: "Admin Date", written day/month/year; return it as YYYY-MM-DD
- name: "Member Name"
- address: "Address"
- phone: "Phone Mob" (mobile); phone2: "Res" (second number)
- gender: male, female or other
- age: "Age", a whole number
- guardianName and guardianPhone: "Name & Mob of Guardian", split into the name and the number
- experience: "Previous Experience"; goal: "Target"
Do not return religion, caste, date of birth, height, weight, chest, arms or the membership type.
Also return boxes: for each field you return, where its handwritten value is on this photo, as
[ymin, xmin, ymax, xmax] scaled 0 to 1000. Box the writing itself, not the printed label; for gender, the
ticked or written choice. Leave out a box you are not sure of.`;

let ai = null, gm = null, thinking = true;
// Sets up App Check and the model once. Copying a form needs little reasoning, so thinking is kept low
// (cfg.thinking, default 'LOW'). Models differ in the levels they accept: gemini-3.8-flash refuses
// 'MINIMAL'. If a model refuses the level, readForm drops it and the model is built again without one.
function model(app, cfg) {
  if (!ai) {
    startAppCheck(app, cfg.recaptchaKey);   // no-op when app.js already started it
    ai = getAI(app, { backend: new GoogleAIBackend(), useLimitedUseAppCheckTokens: true });
  }
  if (!gm) {
    const s = Schema.string(), props = Object.fromEntries(SCAN_KEYS.map(k => [k, k === 'age' ? Schema.integer() : s]));
    // where each value is written, so Add member can show that spot on the photo (fields.js pickBoxes checks them)
    const box = Schema.array({ items: Schema.integer() });
    props.boxes = Schema.object({ properties: Object.fromEntries(SCAN_KEYS.map(k => [k, box])), optionalProperties: SCAN_KEYS });
    gm = getGenerativeModel(ai, { model: cfg.model, generationConfig: {
      responseMimeType: 'application/json', temperature: 0,
      ...(thinking ? { thinkingConfig: { thinkingLevel: cfg.thinking || 'LOW' } } : {}),
      responseSchema: Schema.object({ properties: props, optionalProperties: [...SCAN_KEYS, 'boxes'] }) } });
  }
  return gm;
}
export function warm(app, cfg) { model(app, cfg); }

// The photo as base64 JPEG, longest side at most MAX_SIDE.
async function shrink(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  const url = c.toDataURL('image/jpeg', 0.85);
  return url.slice(url.indexOf(',') + 1);
}

const fail = (msg, cause) => Object.assign(new Error(msg), { userMsg: msg, cause });

// Returns the model's JSON object. Throws an Error whose userMsg can be shown to the owner, or with
// cancelled:true when signal aborted. Fills times.photo and times.model (ms) when given.
export async function readForm(app, cfg, file, { signal, times = {} } = {}) {
  if (!navigator.onLine) throw fail('Scanning needs internet.');
  let data, t = performance.now();
  try { data = await shrink(file); } catch (e) { throw fail('Can’t open that photo. Try another.', e); }
  times.photo = performance.now() - t; t = performance.now();
  // one stop signal for both Cancel and the 90 s limit, so each gets its own message
  const stop = new AbortController(), late = setTimeout(() => stop.abort(), TIMEOUT_MS);
  if (signal) { if (signal.aborted) stop.abort(); signal.addEventListener('abort', () => stop.abort(), { once: true }); }
  // the SDK ignores the signal while it waits for an App Check token, so stopping must also end our own wait
  const stopped = new Promise((_, no) => {
    const end = () => no(new Error('stopped'));
    if (stop.signal.aborted) end(); else stop.signal.addEventListener('abort', end, { once: true });
  });
  let text;
  try {
    // times.tries: ms per request; times.note: the thinking level used, for the TEST message
    const level = cfg.thinking || 'LOW';
    times.tries = []; times.note = thinking ? `thinking ${level}` : 'no thinking';
    const ask = async () => {
      const t1 = performance.now();
      try { return await Promise.race([stopped, model(app, cfg).generateContent([PROMPT, { inlineData: { mimeType: 'image/jpeg', data } }], { signal: stop.signal })]); }
      finally { times.tries.push(performance.now() - t1); }
    };
    // Ask again, once for each reason: reCAPTCHA can fail on the first scan and work a moment later, and a
    // model may refuse the thinking level.
    let r, recheck = true;
    while (!r) {
      try { r = await ask(); } catch (e) {
        const m = String(e && e.message);
        if (recheck && /recaptcha-error/.test(m)) { recheck = false; times.note += ', reCAPTCHA retried'; }
        else if (thinking && /thinking level/i.test(m)) { thinking = false; gm = null; times.note = `${level} refused, retried without thinking`; }
        else throw e;
      }
    }
    text = r.response.text();
    times.model = performance.now() - t;
  } catch (e) {
    if (signal && signal.aborted) throw Object.assign(new Error('cancelled'), { cancelled: true });
    if (stop.signal.aborted) throw fail('Took too long. Check your internet and try again.', e);
    const m = String(e && e.message || '');
    if (/appCheck|App Check/i.test(m)) throw fail('Scanning isn’t working. Type the details instead.', e);
    if (/429|quota|exhausted/i.test(m)) throw fail('Too many scans. Wait a minute and try again.', e);
    throw fail('Couldn’t read the form. Try a clearer photo.', e);
  } finally { clearTimeout(late); }
  try { const o = JSON.parse(text); if (o && typeof o === 'object') return o; } catch {}
  throw fail('Couldn’t read the form. Try a clearer photo.');
}
