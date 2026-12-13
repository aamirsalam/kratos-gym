// Reads page 1 of a paper admission form with Gemini, through Firebase AI Logic (Gemini Developer API).
// Loaded only when the owner taps Scan (warm() runs while the camera is open). App Check (reCAPTCHA
// Enterprise) starts here, on first use, so a gym that never scans never loads reCAPTCHA. The photo is shrunk, sent once and not kept.
// The caller must still pass the reply through pickScan (public/fields.js): the model's answer is untrusted.
import {initializeAppCheck,ReCaptchaEnterpriseProvider} from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-app-check.js';
import {getAI,getGenerativeModel,GoogleAIBackend,Schema} from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-ai.js';
import {SCAN_KEYS} from './fields.js';

const MAX_SIDE = 1600, TIMEOUT_MS = 60000;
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
Do not return religion, caste, date of birth, height, weight, chest, arms or the membership type.`;

let gm = null;
// Sets up App Check and the model once. Copying a form needs no reasoning, so thinking is kept minimal
// (cfg.thinking can raise it to 'LOW' if a model refuses MINIMAL).
function model(app, cfg) {
  if (!gm) {
    initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(cfg.recaptchaKey), isTokenAutoRefreshEnabled: false });
    const ai = getAI(app, { backend: new GoogleAIBackend(), useLimitedUseAppCheckTokens: true });
    const s = Schema.string(), props = Object.fromEntries(SCAN_KEYS.map(k => [k, k === 'age' ? Schema.integer() : s]));
    gm = getGenerativeModel(ai, { model: cfg.model, generationConfig: {
      responseMimeType: 'application/json', temperature: 0, thinkingConfig: { thinkingLevel: cfg.thinking || 'MINIMAL' },
      responseSchema: Schema.object({ properties: props, optionalProperties: SCAN_KEYS }) } });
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
  if (!navigator.onLine) throw fail('No internet. Scanning needs a connection.');
  let data, t = performance.now();
  try { data = await shrink(file); } catch (e) { throw fail('That file isn’t a photo the app can open.', e); }
  times.photo = performance.now() - t; t = performance.now();
  // one stop signal for both Cancel and the 60 s limit, so each gets its own message
  const stop = new AbortController(), late = setTimeout(() => stop.abort(), TIMEOUT_MS);
  if (signal) { if (signal.aborted) stop.abort(); signal.addEventListener('abort', () => stop.abort(), { once: true }); }
  let text;
  try {
    const r = await model(app, cfg).generateContent([PROMPT, { inlineData: { mimeType: 'image/jpeg', data } }], { signal: stop.signal });
    text = r.response.text();
    times.model = performance.now() - t;
  } catch (e) {
    if (signal && signal.aborted) throw Object.assign(new Error('cancelled'), { cancelled: true });
    if (stop.signal.aborted) throw fail('That took too long. Check the connection and try again.', e);
    const m = String(e && e.message || '');
    if (/429|quota|exhausted/i.test(m)) throw fail('Too many scans right now. Wait a minute and try again.', e);
    throw fail('Couldn’t read the form. Try a clearer photo.', e);
  } finally { clearTimeout(late); }
  try { const o = JSON.parse(text); if (o && typeof o === 'object') return o; } catch {}
  throw fail('Couldn’t read the form. Try a clearer photo.');
}
