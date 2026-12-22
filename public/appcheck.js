// Firebase App Check (reCAPTCHA Enterprise): proves a request comes from this site, so a script can't flood
// join requests or check-ins even with the printed QR key. Every page that talks to Firestore starts it before
// Firestore, so the owner app, the join page and the check-in page all keep working once App Check is enforced
// on Firestore. The site key is the one already registered in App Check for the form scan (env scan.recaptchaKey).
import {initializeAppCheck,ReCaptchaEnterpriseProvider} from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-app-check.js';

// The site key from env/*.js, or null while it is missing or still REPLACE_ME (App Check then stays off).
export const siteKey = env => {
  const k = env && env.scan && env.scan.recaptchaKey;
  return typeof k === 'string' && k && !/^REPLACE/.test(k) ? k : null;
};

// Starts App Check once per Firebase app; later calls (the form scan) reuse it.
const started = new WeakMap();
export function startAppCheck(app, key) {
  if (!key) return null;
  if (!started.has(app)) started.set(app, initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(key), isTokenAutoRefreshEnabled: true }));
  return started.get(app);
}
