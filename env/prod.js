// Firebase web config and theme for the PROD environment of Kratos Gym.
// Fill the firebase values in after creating the Firebase project (see docs/SETUP.md). Until projectId is
// changed from REPLACE_ME the deploy job skips this environment. The values are not secret: access is
// controlled by Google sign-in + firestore.rules (allowlist).
window.KRATOS_ENV = {
  name: 'prod',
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
  theme: {
    name: 'Kratos Gym',
    accent: '#D7263D',
    accentDark: '#A61B2E',
    accentText: '#FF6B7D',
    logoText: 'KRATOS'
  }
};
