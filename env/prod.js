// Firebase web config and theme for the PROD environment of Kratos Gym.
// Fill the firebase values in after creating the Firebase project (see docs/SETUP.md). Until projectId is
// changed from REPLACE_ME the deploy job skips this environment. The values are not secret: access is
// controlled by Google sign-in + firestore.rules (allowlist).
window.KRATOS_ENV = {
  name: 'prod',
  // Firebase Hosting site the app is served from: https://kratosgym.web.app. The project's default
  // site (kratos-gym-e5cf4.web.app) gets the same deploy so old links keep working.
  hostingSite: 'kratosgym',
  firebase: {
    apiKey: 'AIzaSyDe1tZSVOMc-VIEPxP1exCA2ijWM71760A',
    authDomain: 'kratos-gym-e5cf4.firebaseapp.com',
    projectId: 'kratos-gym-e5cf4',
    storageBucket: 'kratos-gym-e5cf4.firebasestorage.app',
    messagingSenderId: '947368439857',
    appId: '1:947368439857:web:20c5a9f92684f2ac496510'
  },
  // accent: buttons and highlights (white text on it). accentDark: hover, and accent text on light
  // surfaces. accentText: accent-coloured text on the dark background (raw accent is too dark there).
  // Admission form scan (Firebase AI Logic, Gemini Developer API free tier, same as TEST). The owner accepted
  // that on the free tier Google may use the photos to improve its products. recaptchaKey: the PROD reCAPTCHA
  // Enterprise site key from Firebase App Check (public, see docs/SETUP.md). Scan stays off until it is set.
  scan: { enabled: true, model: 'gemini-3.5-flash-lite', thinking: 'MINIMAL', recaptchaKey: '6LepJ0cuAAAAAHXWQMdqMLgW6Clxt5QLa62jBMG5' },
  theme: {
    name: 'Kratos Gym',
    accent: '#D7263D',
    accentDark: '#A61B2E',
    accentText: '#FF6B7D',
    logoText: 'KRATOS'
  }
};
