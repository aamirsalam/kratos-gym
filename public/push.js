// Push token for this phone, from Firebase Cloud Messaging. Loaded only when the owner turns the morning
// notification on. sw.js shows the message; tools/notify.mjs sends it.
import { getMessaging, getToken, deleteToken } from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-messaging.js';

export const token = async app => getToken(getMessaging(app), { serviceWorkerRegistration: await navigator.serviceWorker.ready });
export const forget = app => deleteToken(getMessaging(app));
