// Minimal in-browser stand-in for the Firestore SDK, used only by tests/e2e.py.
// Data lives in localStorage 'fakefs' (simulates the cloud). Flags in localStorage:
//   fake-deny      -> listeners fail with permission-denied
//   fake-offline   -> only cache snapshots, never a server snapshot
//   fake-fail-once -> first round of listeners fails with 'unavailable'
const K='fakefs';
const store=()=>window.__fs||(window.__fs=JSON.parse(localStorage.getItem(K)||'{}'));
const persist=()=>localStorage.setItem(K,JSON.stringify(store()));
const listeners=new Set();
window.__ops=0;
const rev=o=>o&&Object.fromEntries(Object.entries(o).reverse());   // scramble key order like the real SDK may
export function initializeFirestore(){return {}}
export const persistentLocalCache=()=>({}),persistentMultipleTabManager=()=>({});
export function doc(db,...s){return{type:'doc',path:s.join('/')}}
export function collection(db,...s){return{type:'col',path:s.join('/')}}
// Only what the app uses: where(field, '>=' | '<' | '==', value), orderBy(field, 'desc'), limit(n).
export const where=(field,op,value)=>({field,op,value});
export const orderBy=(field,dir='asc')=>({orderBy:field,dir});
export const limit=n=>({limit:n});
export function query(ref,...parts){return{...ref,filters:parts.filter(p=>p.op),order:parts.find(p=>p.orderBy),lim:(parts.find(p=>p.limit)||{}).limit}}
const pass=(v,f)=>f.op==='=='?v===f.value:f.op==='<'?ms(v)<ms(f.value):ms(v)>=ms(f.value);
const ms=v=>v instanceof Date?v.getTime():v&&typeof v.toMillis==='function'?v.toMillis():typeof v==='string'?Date.parse(v):v;
// fake-pending-ts: server times stay unknown, like a write made offline (a query on that field leaves the doc out)
const stamp=d=>Object.fromEntries(Object.entries(d).map(([k,v])=>[k,v&&v.__serverTimestamp?(localStorage.getItem('fake-pending-ts')?null:Date.now()):v]));
function snapFor(ref,fromCache){const st=fromCache&&localStorage.getItem('fake-offline')&&localStorage.getItem('fake-empty-cache')?{}:store();
  if(ref.type==='doc'){const d=st[ref.path];return{exists:()=>!!d,data:()=>rev(structuredClone(d)),metadata:{fromCache,hasPendingWrites:false}}}
  const pre=ref.path+'/';
  let ps=Object.keys(st).filter(p=>p.startsWith(pre)&&!p.slice(pre.length).includes('/')).filter(p=>(ref.filters||[]).every(f=>pass(st[p][f.field],f))).sort();
  if(ref.order){const o=ref.order,k=p=>ms(st[p][o.orderBy]);ps.sort((a,b)=>o.dir==='desc'?k(b)-k(a):k(a)-k(b))}
  if(ref.lim)ps=ps.slice(0,ref.lim);
  const docs=ps.map(p=>({id:p.slice(pre.length),data:()=>rev(structuredClone(st[p]))}));
  window.__snaps=window.__snaps||{};window.__snaps[ref.path]=docs.length;   // docs in the latest read of each collection
  return{docs,metadata:{fromCache,hasPendingWrites:false}}}
// one-time reads. fake-no-index: a query with an equality filter and orderBy fails like a missing composite index
export async function getDocs(ref){
  if(localStorage.getItem('fake-no-index')&&ref.order&&(ref.filters||[]).some(f=>f.op==='=='))
    throw Object.assign(new Error('The query requires an index.'),{code:'failed-precondition'});
  window.__gets=(window.__gets||0)+1;
  return snapFor(ref,!!localStorage.getItem('fake-gets-cache'))}   // fake-gets-cache: like offline, answered from the cache
export function onSnapshot(ref,opts,next,err){
  if(localStorage.getItem('fake-deny')){setTimeout(()=>err({code:'permission-denied'}),20);return()=>{}}
  if(localStorage.getItem('fake-fail-once')&&!window.__failedOnce){setTimeout(()=>{window.__failedOnce=true;err({code:'unavailable'})},20);return()=>{}}
  const l={ref,next};listeners.add(l);
  setTimeout(()=>listeners.has(l)&&next(snapFor(ref,true)),5);
  if(!localStorage.getItem('fake-offline'))setTimeout(()=>listeners.has(l)&&next(snapFor(ref,false)),60);
  return()=>listeners.delete(l)}
function notify(){listeners.forEach(l=>l.next(snapFor(l.ref,false)))}
export function writeBatch(){const ops=[];return{set(r,d){ops.push(['s',r.path,d])},delete(r){ops.push(['d',r.path])},
  commit(){const st=store();ops.forEach(([t,p,d])=>{window.__ops++;if(t==='s')st[p]=structuredClone(stamp(d));else delete st[p]});persist();setTimeout(notify,0);return Promise.resolve()}}}
export async function terminate(){}
export async function clearIndexedDbPersistence(){}
export async function waitForPendingWrites(){}
window.__fakeRemote=(path,data)=>{const st=store();if(data===null)delete st[path];else st[path]=data;persist();notify()};
// Public join page writes. Mirrors firestore.rules: a join request is only accepted with the current joinKey.
export const serverTimestamp=()=>({__serverTimestamp:true});
export async function setDoc(ref,data){
  const st=store();
  if(/\/joinRequests\/[^/]+$/.test(ref.path)){
    const s=st[ref.path.split('/joinRequests/')[0]]||{};
    if(!s.joinKey||data.key!==s.joinKey)throw Object.assign(new Error('Missing or insufficient permissions.'),{code:'permission-denied'});
  }
  // check-in page: the current check-in key, and one visit per number per day (an existing id is an update, which the rules refuse)
  if(/\/visits\/[^/]+$/.test(ref.path)){
    const s=st[ref.path.split('/visits/')[0]]||{};
    if(!s.checkinKey||data.key!==s.checkinKey||st[ref.path])throw Object.assign(new Error('Missing or insufficient permissions.'),{code:'permission-denied'});
  }
  window.__ops++;st[ref.path]=structuredClone(stamp(data));persist();setTimeout(notify,0);
}
export async function getDoc(ref){return snapFor(ref,false)}
// check-out: mirrors firestore.rules — the visit must exist, have no check-out yet, and the key must be current
export async function updateDoc(ref,data){
  const st=store(),cur=st[ref.path];
  if(!cur)throw Object.assign(new Error('No document to update'),{code:'not-found'});
  const s=st[ref.path.split('/visits/')[0]]||{};
  if(!/\/visits\/[^/]+$/.test(ref.path)||'out' in cur||!s.checkinKey||data.key!==s.checkinKey||Object.keys(data).some(k=>!['out','key'].includes(k)))
    throw Object.assign(new Error('Missing or insufficient permissions.'),{code:'permission-denied'});
  window.__ops++;st[ref.path]={...cur,...stamp(data)};persist();setTimeout(notify,0);
}
