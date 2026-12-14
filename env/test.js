// Firebase web config and theme for the TEST environment of Kratos Gym.
// Firebase project: kratos-gym-test (see docs/SETUP.md). The values are not secret: access is
// controlled by Google sign-in + firestore.rules (allowlist).
window.KRATOS_ENV = {
  name: 'test',
  firebase: {
    apiKey: 'AIzaSyDBYGUuT_HhTIOEHARiAryr4IqmVACR8WE',
    authDomain: 'kratos-gym-test.firebaseapp.com',
    projectId: 'kratos-gym-test',
    storageBucket: 'kratos-gym-test.firebasestorage.app',
    messagingSenderId: '43922634248',
    appId: '1:43922634248:web:169994d2fd72d83f1243bd'
  },
  // Admission form scan (Firebase AI Logic, Gemini Developer API free tier). recaptchaKey: the reCAPTCHA
  // Enterprise site key registered in Firebase App Check (public, see docs/SETUP.md). Scan stays off until it is set.
  scan: { enabled: true, model: 'gemini-3.5-flash-lite', thinking: 'MINIMAL', recaptchaKey: '6LctY0YuAAAAADrOGHKuTVqGJEfM3f_oN1eb9E23' },
  // accent: buttons and highlights (white text on it). accentDark: hover, and accent text on light
  // surfaces. accentText: accent-coloured text on the dark background (raw accent is too dark there).
  theme: {
    name: 'Kratos Gym',
    accent: '#D7263D',
    accentDark: '#A61B2E',
    accentText: '#FF6B7D',
    logoText: 'KRATOS'
  }
};
