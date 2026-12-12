// Stand-in for Firebase App Check, used only by tests/e2e.py: counts how often it was set up.
export class ReCaptchaEnterpriseProvider{constructor(k){this.key=k}}
export function initializeAppCheck(app,o){window.__appCheck=(window.__appCheck||0)+1;window.__appCheckKey=o.provider.key;window.__appCheckRefresh=o.isTokenAutoRefreshEnabled;return{}}
