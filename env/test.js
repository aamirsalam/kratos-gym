// Firebase web config for the TEST environment of ClassHQ.
// Fill these in after creating the Firebase project (see docs/SETUP.md). Until projectId is changed
// from REPLACE_ME the deploy job skips this environment. The values are not secret: access is
// controlled by Google sign-in + firestore.rules (allowlist).
window.CLASSHQ_ENV = {
  name: 'test',
  firebase: {
    apiKey: 'REPLACE_ME',
    authDomain: 'REPLACE_ME.firebaseapp.com',
    projectId: 'REPLACE_ME',
    storageBucket: 'REPLACE_ME.firebasestorage.app',
    messagingSenderId: 'REPLACE_ME',
    appId: 'REPLACE_ME'
  }
};
