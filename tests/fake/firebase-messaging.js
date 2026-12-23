// Stand-in for Firebase Cloud Messaging, used only by tests/e2e.py. localStorage['fake-push'] = 'fail' makes it refuse.
export const getMessaging=()=>({});
export const getToken=async(_,o)=>{if(localStorage.getItem('fake-push')==='fail')throw new Error('fcm down');
  if(!o||!o.serviceWorkerRegistration)throw new Error('no service worker');return localStorage.getItem('fake-token')||'phone-token-1'};
export const deleteToken=async()=>{localStorage.setItem('fake-deleted','1');return true};
