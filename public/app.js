import {sanitizeBackup} from './backup.js';
import {initializeApp} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {getAuth,onAuthStateChanged,GoogleAuthProvider,signInWithPopup,signInWithRedirect,getRedirectResult,signOut} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import {initializeFirestore,persistentLocalCache,persistentMultipleTabManager,doc,collection,onSnapshot,writeBatch,terminate,clearIndexedDbPersistence,waitForPendingWrites} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
window.__booted=true;
const ENV=window.CLASSHQ_ENV||null;
const IS_PROD=!ENV||ENV.name==='prod';
/* ---------- constants & helpers ---------- */
const STUDIO='ClassHQ';
const DEFAULT_MSG="Namaste! A gentle reminder that {name}'s fee of {amount} for {month} is due on {due}. Thank you!";
const DEFAULT_RECEIPT="Received {amount} towards {name}'s {month} fee on {date}. Thank you! 🙏";
const DAYS=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const WEEK=[1,2,3,4,5,6,0];
const pad=n=>String(n).padStart(2,'0');
const ymd=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
const parse=s=>{const [y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d||1)};
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,7);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const rupee=n=>'₹'+Number(n||0).toLocaleString('en-IN');
const monthLabel=m=>parse(m+'-01').toLocaleDateString('en-IN',{month:'long',year:'numeric'});
const shortMonth=m=>parse(m+'-01').toLocaleDateString('en-IN',{month:'short'});
const fmtDate=s=>s?parse(s.slice(0,10)).toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'}):'';
const dayMonth=s=>parse(s).toLocaleDateString('en-IN',{day:'numeric',month:'short'});
const addMonth=(m,n)=>{const d=parse(m+'-01');d.setMonth(d.getMonth()+n);return ymd(d).slice(0,7)};
const initials=n=>n.trim().split(/\s+/).slice(0,2).map(w=>w[0]||'').join('').toUpperCase();
const byName=(a,b)=>a.name.localeCompare(b.name);
const fresh=()=>({version:3,batches:[],students:[],attendance:{},off:{},makeup:{},payments:[],lastBackup:null,defaultFee:1000,dueDay:15,waTemplate:DEFAULT_MSG,receiptTemplate:DEFAULT_RECEIPT});

let state=fresh(), tab='today';
let today=ymd(new Date()), thisMonth=today.slice(0,7);
const ui={date:today,batch:null,month:thisMonth,search:'',showArchived:false,lastMode:'UPI',hist:'classes',hBatch:null,hStudent:null};

/* ---------- cloud data layer (Firebase Auth + Firestore) ----------
   Data lives in Firestore under studios/classhq:
     studios/classhq                    -> settings (defaultFee, dueDay, waTemplate, lastBackup)
     studios/classhq/batches/{id}       studios/classhq/students/{id}
     studios/classhq/payments/{id}      studios/classhq/attendance/{date|batchId} -> {date,batchId,present:[ids]}
   The app keeps one in-memory `state` (same shape as before). save() diffs it against what was last
   synced and writes only changed docs. Firestore's persistent cache gives offline use + queued writes. */
let auth=null, db=null, user=null, phase='boot', legacy=null;   // phase: boot|noconfig|signedout|loading|denied|ready
const BASE=['studios','classhq'];
const COLS=['batches','students','payments','attendance'];
const SOURCES=['settings',...COLS];
let synced={}, sigs={}, loaded={}, server={}, serverSynced=false, unsub=[], pendingRender=false;
const clean=o=>JSON.parse(JSON.stringify(o));
const sortKeys=v=>Array.isArray(v)?v.map(sortKeys):(v&&typeof v==='object')?Object.keys(v).sort().reduce((o,k)=>(o[k]=sortKeys(v[k]),o),{}):v;
const stable=o=>JSON.stringify(sortKeys(o));
const settingsOf=()=>({defaultFee:state.defaultFee,dueDay:state.dueDay,waTemplate:state.waTemplate,receiptTemplate:state.receiptTemplate,lastBackup:state.lastBackup});
function toDocs(){
  const byId=a=>new Map(a.map(x=>{const d=clean(x);delete d.id;return [x.id,d]}));
  return {batches:byId(state.batches),students:byId(state.students),payments:byId(state.payments),
    attendance:attDocs()};
}
// attendance collection holds both marked classes and "no class" days (off:true)
function attDocs(){
  const m=new Map(Object.entries(state.attendance).map(([k,v])=>{const [date,batchId]=k.split('|'),mk=state.makeup[k];return [k,{date,batchId,present:v,...(mk&&Object.keys(mk).length?{makeup:mk}:{})}]}));
  Object.entries(state.off||{}).forEach(([k,r])=>{const [date,batchId]=k.split('|');m.set(k,{date,batchId,present:[],off:true,reason:r})});
  return m;
}
function save(){
  if(phase!=='ready'||!db)return;
  const ops=[], docs=toDocs();
  COLS.forEach(c=>{
    const cur=docs[c], sy=synced[c];
    cur.forEach((d,id)=>{const sig=stable(d);if(sy.get(id)!==sig){ops.push({ref:doc(db,...BASE,c,id),d});sy.set(id,sig)}});
    [...sy.keys()].forEach(id=>{if(!cur.has(id)){ops.push({ref:doc(db,...BASE,c,id)});sy.delete(id)}});
  });
  const st=clean(settingsOf()), ss=stable(st);
  if(synced.settings!==ss){ops.push({ref:doc(db,...BASE),d:st});synced.settings=ss}
  for(let i=0;i<ops.length;i+=400){
    const b=writeBatch(db);
    ops.slice(i,i+400).forEach(o=>o.d?b.set(o.ref,o.d):b.delete(o.ref));
    b.commit().catch(e=>{console.error(e);toast(e.code==='permission-denied'?'This account cannot save changes':'Could not sync — will retry when online')});
  }
}
function stopSync(){unsub.forEach(f=>{try{f()}catch(e){}});unsub=[]}
function softRender(){if(dlg.open){pendingRender=true;return}render()}
function onData(name,snap,sig,apply){
  if(!snap.metadata.fromCache){server[name]=true;retryN=0}
  let changed=!loaded[name];loaded[name]=true;
  if(sig!==sigs[name]){sigs[name]=sig;apply();changed=true}
  if(!serverSynced&&SOURCES.every(n=>server[n])){serverSynced=true;changed=true}
  // Don't show an empty app from an empty offline cache: wait for the server unless the cache has data
  if(phase==='loading'&&SOURCES.every(n=>loaded[n])&&(serverSynced||state.batches.length||state.students.length)){phase='ready';changed=true}
  if(changed&&phase==='ready')softRender();
}
// Firestore listeners stop for good after an error; re-subscribe with backoff, keeping what's on screen
let retryT=null, retryN=0;
function scheduleResync(now){
  stopSync();if(retryT)clearTimeout(retryT);
  const ms=now?0:Math.min(60000,5000*2**retryN++);
  retryT=setTimeout(()=>{retryT=null;if(user&&phase!=='denied')subscribe(true)},ms);
}
function subscribe(keep){
  stopSync();
  if(!keep){synced={settings:null};COLS.forEach(c=>synced[c]=new Map());sigs={};serverSynced=false;state=fresh()}
  loaded={};server={};
  const onErr=e=>{console.error(e);
    if(e.code==='permission-denied'){phase='denied';stopSync();render();return}
    if(!retryT){if(!retryN)toast('Connection problem — retrying…');scheduleResync()}};
  const opts={includeMetadataChanges:true};
  unsub.push(onSnapshot(doc(db,...BASE),opts,snap=>{
    const d=snap.exists()?snap.data():null;
    onData('settings',snap,d?stable(d):'none',()=>{
      const f=fresh(),x=d||{};
      state.defaultFee=x.defaultFee??f.defaultFee;state.dueDay=x.dueDay??f.dueDay;
      state.waTemplate=x.waTemplate||f.waTemplate;state.receiptTemplate=x.receiptTemplate||f.receiptTemplate;state.lastBackup=x.lastBackup??null;
      synced.settings=d?stable(d):null;
    });
  },onErr));
  COLS.forEach(c=>unsub.push(onSnapshot(collection(db,...BASE,c),opts,snap=>{
    const rows=snap.docs.map(x=>[x.id,x.data()]);
    onData(c,snap,stable(rows),()=>{
      synced[c]=new Map(rows.map(([id,d])=>[id,stable(d)]));
      if(c==='attendance'){state.attendance=Object.fromEntries(rows.filter(([,d])=>!d.off).map(([id,d])=>[id,d.present||[]]));
        state.makeup=Object.fromEntries(rows.filter(([,d])=>!d.off&&d.makeup).map(([id,d])=>[id,d.makeup]));
        state.off=Object.fromEntries(rows.filter(([,d])=>d.off).map(([id,d])=>[id,d.reason||'No class']))}
      else state[c]=rows.map(([id,d])=>({id,...d}));
    });
  },onErr)));
}
async function signIn(){
  if(!navigator.onLine){toast('Connect to the internet to sign in');return}
  const p=new GoogleAuthProvider();p.setCustomParameters({prompt:'select_account'});
  const standalone=matchMedia('(display-mode: standalone)').matches||navigator.standalone;
  try{if(standalone)return await signInWithRedirect(auth,p);await signInWithPopup(auth,p)}
  catch(e){
    if(['auth/popup-blocked','auth/operation-not-supported-in-this-environment','auth/cancelled-popup-request'].includes(e.code))return signInWithRedirect(auth,p);
    if(e.code!=='auth/popup-closed-by-user')toast('Sign-in failed: '+(e.code||e.message));
  }
}
async function doSignOut(){
  if(phase==='ready'){
    if(!navigator.onLine){alert("You're offline. Connect to the internet first so your latest changes are saved, then sign out.");return}
    try{await Promise.race([waitForPendingWrites(db),new Promise((_,rej)=>setTimeout(()=>rej(new Error('timeout')),8000))])}
    catch(e){if(!confirm("Some recent changes haven't reached the cloud yet. Sign out anyway? Those changes will be lost."))return}
  }
  stopSync();
  try{await terminate(db);await clearIndexedDbPersistence(db)}catch(e){}
  try{await signOut(auth)}catch(e){}
  location.reload();
}
/* data saved by the old offline-only version (IndexedDB "dance-register") — offered for one-time upload */
function loadLegacy(){
  return new Promise(res=>{
    const ls=()=>{try{return JSON.parse(localStorage.getItem('dance-register')||'null')}catch(e){return null}};
    try{const r=indexedDB.open('dance-register',1);
      r.onupgradeneeded=()=>r.result.createObjectStore('kv');
      r.onsuccess=()=>{try{const q=r.result.transaction('kv').objectStore('kv').get('state');q.onsuccess=()=>{res(q.result||ls());r.result.close()};q.onerror=()=>res(ls())}catch(e){res(ls())}};
      r.onerror=()=>res(ls());
    }catch(e){res(ls())}
  });
}
const lsGet=k=>{try{return localStorage.getItem(k)}catch(e){return null}};
const lsSet=(k,v)=>{try{localStorage.setItem(k,v)}catch(e){}};
function migrateBanner(){
  if(!legacy||!(legacy.students||[]).length||!serverSynced||state.students.length||state.batches.length||lsGet('classhq-migrated'))return'';
  return `<div class="banner" style="background:var(--up-bg)"><span class="grow">Found <b>${legacy.students.length} students</b> saved on this device by the earlier version of the app. Upload them to your account?</span><button class="btn sm primary" data-act="migrate">Upload</button><button class="btn sm ghost" data-act="migrate-skip">Not now</button></div>`;
}

/* ---------- lookups ---------- */
const batchById=id=>state.batches.find(b=>b.id===id);
const studentById=id=>state.students.find(s=>s.id===id);
const studentsIn=(bid,all)=>state.students.filter(s=>s.batchId===bid&&(all||s.active)).sort(byName);
const paymentFor=(sid,m)=>state.payments.find(p=>p.studentId===sid&&p.month===m);
function defaultBatch(d){const wd=parse(d).getDay();const b=state.batches.find(b=>b.days.includes(wd))||state.batches[0];return b?b.id:null}

/* ---------- fee rules: monthly, due on dueDay; first fee = first due date on/after joining ---------- */
const dueDate=m=>m+'-'+pad(Math.min(Math.max(Number(state.dueDay)||15,1),28));
function firstMonth(s){if(!s.joined)return thisMonth;const jm=s.joined.slice(0,7);return s.joined<=dueDate(jm)?jm:addMonth(jm,1)}
function billable(s,m){
  if(!(Number(s.fee)>0)||m<firstMonth(s))return false;
  if(!s.active){const l=s.left?s.left.slice(0,7):null;if(!l||m>l)return false}
  return true;
}
function feeStatus(s,m){
  const p=paymentFor(s.id,m);if(p)return{k:'paid',p};
  if(!(Number(s.fee)>0))return{k:'free'};
  if(m<firstMonth(s))return{k:'notyet',f:firstMonth(s)};
  if(!billable(s,m))return{k:'na'};
  return{k:today>dueDate(m)?'overdue':'upcoming',due:dueDate(m)};
}
function overdueMonths(s,upto){
  const out=[];let m=firstMonth(s),g=0;
  while(m<=upto&&g++<240){if(billable(s,m)&&!paymentFor(s.id,m)&&today>dueDate(m))out.push(m);m=addMonth(m,1)}
  return out;
}
function feeChip(st){return{
  paid:'<span class="chip ok">Paid</span>',free:'<span class="chip none">No fee</span>',na:'<span class="chip none">—</span>',
  notyet:`<span class="chip none">First fee ${st.f?shortMonth(st.f):''}</span>`,
  overdue:'<span class="chip due">Overdue</span>',upcoming:`<span class="chip up">Due ${st.due?dayMonth(st.due):''}</span>`}[st.k]}
const waNumber=p=>{let n=(p||'').replace(/\D/g,'').replace(/^0+/,'');if(n.length===10)n='91'+n;return n.length>=11?n:''};
const fillReceipt=(s,p)=>(state.receiptTemplate||DEFAULT_RECEIPT).replace(/\{(\w+)\}/g,(x,k)=>({name:s.name,amount:rupee(p.amount),month:monthLabel(p.month),date:fmtDate(p.date),mode:p.mode,studio:STUDIO})[k]??x);
const sendReceipt=(s,p)=>{const n=waNumber(s.phone);if(n)window.open('https://wa.me/'+n+'?text='+encodeURIComponent(fillReceipt(s,p)),'_blank')};
const fillMsg=(s,m)=>(state.waTemplate||DEFAULT_MSG).replace(/\{(\w+)\}/g,(x,k)=>({name:s.name,amount:rupee(s.fee),month:monthLabel(m),due:fmtDate(dueDate(m)),studio:STUDIO})[k]??x);

/* ---------- UI bits ---------- */
let toastT;
function toast(msg){const t=document.getElementById('toast');t.textContent=msg;t.classList.add('show');clearTimeout(toastT);toastT=setTimeout(()=>t.classList.remove('show'),2400)}
const empty=(title,text,action)=>`<div class="empty"><h3>${title}</h3>${text?`<p>${text}</p>`:''}${action||''}</div>`;
function backupBanner(){
  if(!state.students.length)return'';
  const lb=state.lastBackup, days=lb?Math.floor((Date.now()-new Date(lb))/864e5):null;
  if(lb&&days<30)return'';
  return `<div class="banner"><span class="grow">${lb?`Last backup was ${days} days ago.`:'No backup yet.'} Your data is in the cloud, but an occasional backup file is a good extra safety copy.</span><button class="btn sm" data-act="backup">Back up now</button></div>`;
}
const monthInput=id=>`<label class="field month"><span>Month</span><input type="month" id="${id}" value="${ui.month}" max="${addMonth(thisMonth,1)}"></label>`;
// which batch a student was in on date d (prevBatches records moves: [{batchId, until}])
const batchOn=(s,d)=>{for(const p of (s.prevBatches||[]))if(d<p.until)return p.batchId;return s.batchId};
const mkOf=(k,sid)=>(state.makeup[k]||{})[sid];
const rosterOn=(bid,d)=>state.students.filter(s=>batchOn(s,d)===bid&&(!s.joined||s.joined<=d)&&(s.active||(s.left&&d<s.left)));

/* ---------- Today ---------- */
function viewToday(){
  if(!state.batches.length)return empty('Start by creating a batch','Batches are your class groups, e.g. “Beginners — Mon &amp; Thu, 5 pm”.',`<button class="btn primary" data-act="batch-new">Create a batch</button>${IS_PROD?'':'<p class="hint" style="margin-top:14px">Just exploring? <a href="#" data-act="demo">Load sample data</a></p>'}`);
  if(!batchById(ui.batch))ui.batch=defaultBatch(ui.date);
  const b=batchById(ui.batch), key=ui.date+'|'+b.id, rec=state.attendance[key], present=new Set(rec||[]);
  const wd=parse(ui.date).getDay(), scheduled=b.days.includes(wd);
  const list=rosterOn(b.id,ui.date).sort(byName);
  (rec||[]).forEach(id=>{if(!list.some(s=>s.id===id)){const s=studentById(id);if(s)list.push(s)}});
  let h=`<div class="bar">
    <label class="field"><span>Date</span><input type="date" id="t-date" value="${ui.date}" max="${today}"></label>
    <label class="field grow"><span>Batch</span><select id="t-batch">${state.batches.map(x=>`<option value="${esc(x.id)}"${x.id===b.id?' selected':''}>${esc(x.name)}${x.days.includes(wd)?'  •  class day':''}</option>`).join('')}</select></label>
    ${ui.date!==today?'<button class="btn" data-act="go-today">Back to today</button>':''}</div>
    <div class="sub">${parse(ui.date).toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'long',year:'numeric'})} · ${scheduled?'Class day':`${esc(b.name)} usually meets ${WEEK.filter(d=>b.days.includes(d)).map(d=>DAYS[d]).join(', ')||'—'}`}${b.time?' · '+esc(b.time):''}</div>`;
  const offR=state.off[key];
  if(offR)return h+`<div class="empty"><h3>🌙 No class — ${esc(offR)}</h3><p>This day won't count as a missed class for anyone.</p><button class="btn" data-act="class-on">Class did happen — mark attendance</button></div>`;
  if(!list.length)return h+empty('No students in this batch yet','','<button class="btn primary" data-act="student-new">Add a student</button>');
  const n=list.filter(s=>present.has(s.id)).length;
  h+=`<div class="countrow"><div class="count"><b>${n}</b> / ${list.length} present ${rec?'':'<span class="pill">not marked yet</span>'}</div>
    <div class="row"><button class="btn" data-act="all-present">Mark all present</button>${rec?'<button class="btn ghost" data-act="clear-day">Remove class</button>':'<button class="btn ghost" data-act="no-class">No class</button>'}</div></div>
    <div class="tiles">${list.map(s=>{const on=present.has(s.id),mk=mkOf(key,s.id);
      return `<div class="tile${on?' on':''}" role="button" tabindex="0" data-act="toggle" data-id="${esc(s.id)}" aria-pressed="${on}"><button class="tmenu" data-act="tile-menu" data-id="${esc(s.id)}" aria-label="More options for ${esc(s.name)}">⋯</button><span class="av">${esc(initials(s.name))}</span><span class="nm">${esc(s.name)}</span><span class="st">${mk?`✓ Make-up · ${dayMonth(mk.on)}`:on?'✓ Present':'Tap to mark'}</span></div>`}).join('')}</div>`;
  return h;
}

/* ---------- History ---------- */
function viewHistory(){
  if(!state.batches.length)return empty('No classes yet','Create a batch and mark some attendance first.','<button class="btn primary" data-act="batch-new">Create a batch</button>');
  const seg=`<div class="seg"><button data-act="hist" data-id="classes" class="${ui.hist==='classes'?'on':''}">By class</button><button data-act="hist" data-id="student" class="${ui.hist==='student'?'on':''}">By student</button></div>`;
  return ui.hist==='student'?histStudent(seg):histClasses(seg);
}
function classDates(bid,m){
  const b=batchById(bid), set=new Set(), start=parse(m+'-01');
  for(let d=new Date(start);d.getMonth()===start.getMonth();d.setDate(d.getDate()+1)){const s=ymd(d);if(s>today)break;if(b.days.includes(d.getDay()))set.add(s)}
  [...Object.keys(state.attendance),...Object.keys(state.off)].forEach(k=>{const [d,id]=k.split('|');if(id===bid&&d.slice(0,7)===m)set.add(d)});
  return [...set].sort().reverse();
}
function histClasses(seg){
  if(!batchById(ui.hBatch))ui.hBatch=batchById(ui.batch)?ui.batch:state.batches[0].id;
  const bid=ui.hBatch, dates=classDates(bid,ui.month);
  let held=0,sum=0,unmarked=0;
  const items=dates.map(d=>{
    const rec=state.attendance[d+'|'+bid], label=parse(d).toLocaleDateString('en-IN',{weekday:'short',day:'numeric',month:'short'});
    if(state.off[d+'|'+bid])return `<button class="item compact" data-act="open-class" data-id="${esc(d)}"><span class="grow"><b>${label}</b><small>${esc(state.off[d+'|'+bid])}</small></span><span class="chip none">No class</span><span class="chev">›</span></button>`;
    if(!rec){unmarked++;return `<button class="item" data-act="open-class" data-id="${esc(d)}"><span class="grow"><b>${label}</b><small>No attendance recorded — tap to mark it, or ignore if there was no class</small></span><span class="chip up">Not marked</span><span class="chev">›</span></button>`}
    const p=new Set(rec), roster=rosterOn(bid,d);
    rec.forEach(id=>{if(!roster.some(s=>s.id===id)){const s=studentById(id);if(s)roster.push(s)}});
    const absent=roster.filter(s=>!p.has(s.id)).sort(byName);
    held++;if(roster.length)sum+=(roster.length-absent.length)/roster.length;
    const mks=Object.entries(state.makeup[d+'|'+bid]||{}).map(([sid,v])=>{const x=studentById(sid);return x?`${esc(x.name)} (came ${dayMonth(v.on)})`:''}).filter(Boolean);
    return `<button class="item" data-act="open-class" data-id="${esc(d)}"><span class="grow"><b>${label}</b><small>${absent.length?'Absent: '+absent.map(s=>esc(s.name)).join(', '):'Everyone present'}</small>${mks.length?`<small>Make-up: ${mks.join(', ')}</small>`:''}</span><span class="chip ${absent.length?'none':'ok'}">${roster.length-absent.length} / ${roster.length} present</span><span class="chev">›</span></button>`;
  });
  let h=`<div class="bar">${seg}<label class="field grow"><span>Batch</span><select id="h-batch">${state.batches.map(b=>`<option value="${esc(b.id)}"${b.id===bid?' selected':''}>${esc(b.name)}</option>`).join('')}</select></label>${monthInput('h-month')}</div>
    <div class="stats"><div class="stat"><small>Classes held</small><b>${held}</b></div><div class="stat ok"><small>Average attendance</small><b>${held?Math.round(sum/held*100)+'%':'—'}</b></div>${unmarked?`<div class="stat up"><small>Not marked</small><b>${unmarked}</b></div>`:''}</div>`;
  return h+(items.length?'<div class="list">'+items.join('')+'</div>':empty('No classes this month','',''));
}
function histStudent(seg){
  const all=[...state.students].sort(byName);
  const bar=sel=>`<div class="bar">${seg}${sel||''}${monthInput('h-month')}</div>`;
  if(!all.length)return bar()+empty('No students yet','','<button class="btn primary" data-act="student-new">Add a student</button>');
  if(!studentById(ui.hStudent))ui.hStudent=(all.find(s=>s.active)||all[0]).id;
  const s=studentById(ui.hStudent), b=batchById(s.batchId), m=ui.month;
  const opts=g=>g.map(x=>`<option value="${esc(x.id)}"${x.id===s.id?' selected':''}>${esc(x.name)}</option>`).join('');
  const arch=all.filter(x=>!x.active);
  const sel=`<label class="field grow"><span>Student</span><select id="h-student">${opts(all.filter(x=>x.active))}${arch.length?`<optgroup label="Left">${opts(arch)}</optgroup>`:''}</select></label>`;
  const ended=d=>(s.joined&&d<s.joined)||d>today||(!s.active&&s.left&&d>=s.left);

  // calendar
  const start=parse(m+'-01'), n=new Date(start.getFullYear(),start.getMonth()+1,0).getDate(), lead=(start.getDay()+6)%7;
  let att=0,miss=0,nm=0,hol=0;const cells=[];
  for(let i=0;i<lead;i++)cells.push('<div></div>');
  for(let i=1;i<=n;i++){
    const d=m+'-'+pad(i), wd=parse(d).getDay();
    const went=Object.keys(state.attendance).some(k=>k.startsWith(d+'|')&&state.attendance[k].includes(s.id));
    let c='off',mk='';
    const mkd=Object.keys(state.makeup).some(k=>k.startsWith(d+'|')&&state.makeup[k][s.id]);
    if(went){c='att';mk=mkd?'M':'✓';att++}
    else if(ended(d)){}
    else{const bk=d+'|'+batchOn(s,d), bb=batchById(batchOn(s,d));
      if(state.off[bk]){c='hol';mk='–';hol++}
      else if(state.attendance[bk]){c='miss';mk='✗';miss++}
      else if(bb&&bb.days.includes(wd)){c='nm';mk='?';nm++}}
    cells.push(`<div class="d ${c}${d===today?' today':''}" title="${d}">${i}${mk?`<i>${mk}</i>`:''}</div>`);
  }
  // overall since joining
  let oA=0,oH=0;
  Object.keys(state.attendance).forEach(k=>{const [d,bid]=k.split('|');const was=state.attendance[k].includes(s.id);
    if(was){oA++;oH++}else if(bid===batchOn(s,d)&&!ended(d))oH++});

  // fees
  const st=feeStatus(s,m), over=overdueMonths(s,thisMonth);
  const curSt=feeStatus(s,thisMonth);
  const feeRow=(mm,chip)=>`<div class="item"><span class="grow"><b>${monthLabel(mm)}</b><small>${rupee(s.fee)} · due ${fmtDate(dueDate(mm))}</small></span><span class="actions">${chip}${waNumber(s.phone)?`<button class="btn sm" data-act="remind" data-id="${esc(s.id)}" data-m="${mm}">Remind</button>`:''}<button class="btn primary sm" data-act="pay" data-id="${esc(s.id)}" data-m="${mm}">Mark paid</button></span></div>`;
  const pays=state.payments.filter(p=>p.studentId===s.id).sort((a,b)=>b.month.localeCompare(a.month)).slice(0,6);
  const fees=[];
  over.forEach(mm=>fees.push(feeRow(mm,'<span class="chip due">Overdue</span>')));
  if(curSt.k==='upcoming')fees.push(feeRow(thisMonth,feeChip(curSt)));
  const fNote=curSt.k==='notyet'?`<p class="hint">First fee due on ${fmtDate(dueDate(curSt.f))}.</p>`:'';

  return bar(sel)+`<div class="card"><div class="profile"><span class="av">${esc(initials(s.name))}</span><div class="grow"><div class="rowline"><b style="font-size:18px">${esc(s.name)}</b>${s.active?'':'<span class="pill">left</span>'}<button class="btn sm" style="margin-left:auto" data-act="student-edit" data-id="${esc(s.id)}">Edit</button></div>
      <small>${esc(b?b.name:'No batch')}${b&&b.time?' · '+esc(b.time):''}</small><small>Joined ${fmtDate(s.joined)||'—'}${s.phone?' · 📞 '+esc(s.phone):''}</small>${s.notes?`<small>${esc(s.notes)}</small>`:''}</div></div></div>
    <div class="stats"><div class="stat ok"><small>${monthLabel(m)}</small><b>${att} / ${att+miss}</b><small>classes attended</small></div>
      <div class="stat"><small>Since joining</small><b>${oH?Math.round(oA/oH*100)+'%':'—'}</b><small>${oA} of ${oH} classes</small></div>
</div>
    <div class="card"><h2>Attendance — ${monthLabel(m)}</h2>
      <div class="cal">${['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(x=>`<div class="h">${x}</div>`).join('')}${cells.join('')}</div>
      <div class="legend"><span class="la">Attended (${att})${cells.some(c=>c.includes('<i>M</i>'))?' · M = make-up':''}</span><span class="lm">Missed (${miss})</span>${hol?`<span class="lh">No class (${hol})</span>`:''}${nm?`<span class="ln">Class day, not marked (${nm})</span>`:''}</div></div>
    <div class="card"><h2>Fees</h2>${fNote}${fees.length?'<div class="list">'+fees.join('')+'</div>':(Number(s.fee)>0&&curSt.k!=='notyet'?'<p class="hint">All fees paid up to date.</p>':'')}
      ${pays.length?`<h3>Recent payments</h3><div class="list">${pays.map(p=>`<div class="item compact"><span class="grow"><b>${monthLabel(p.month)}</b><small class="okt">${rupee(p.amount)} received ${fmtDate(p.date)} · ${esc(p.mode)}</small></span>${waNumber(s.phone)?`<button class="btn sm ghost" data-act="receipt" data-id="${esc(p.id)}">Receipt</button>`:''}<span class="chip ok">Paid</span></div>`).join('')}</div>`:''}</div>`;
}

/* ---------- Students ---------- */
function viewStudents(){
  let h=`<div class="bar"><input class="grow" id="s-search" type="search" value="${esc(ui.search)}" placeholder="🔍  Search students" aria-label="Search students" style="flex:1 1 180px">
    <button class="btn primary" data-act="student-new">+ Add student</button></div>`;
  const cur=state.students.filter(s=>s.active);
  if(cur.length){
    const per=state.batches.map(b=>[b.name,cur.filter(s=>s.batchId===b.id).length]).filter(x=>x[1]);
    h+=`<p class="sub" style="margin:2px 2px 10px"><b style="color:var(--ink)">${cur.length} student${cur.length===1?'':'s'}</b>${per.length>1?' · '+per.map(([n,c])=>`${esc(n)} ${c}`).join(' · '):''}</p>`;
  }
  return h+`<div id="s-list">${studentListHtml()}</div>`;
}
function studentListHtml(){
  const q=ui.search.toLowerCase().trim(), arch=state.students.filter(s=>!s.active).length;
  const list=state.students.filter(s=>(ui.showArchived||s.active)&&(!q||s.name.toLowerCase().includes(q)||(s.phone||'').includes(q))).sort(byName);
  let h='';
  if(!list.length)h+=empty(q?'No matches':'No students yet',q?'':'Add your students and choose their batch.','');
  else h+='<div class="list">'+list.map(s=>{const b=batchById(s.batchId),o=s.active?overdueMonths(s,thisMonth).length:0;return `<button class="item" data-act="open-student" data-id="${esc(s.id)}"><span class="av">${esc(initials(s.name))}</span><span class="grow"><b>${esc(s.name)}</b>${s.active?'':' <span class="pill">left</span>'}<small>${esc(b?b.name:'No batch')}${s.phone?' · '+esc(s.phone):''}</small></span>${o?`<span class="chip due">Fee due</span>`:''}<span class="chev">›</span></button>`}).join('')+'</div>';
  if(arch)h+=`<p style="text-align:center;margin-top:16px"><button class="link u" data-act="toggle-arch">${ui.showArchived?'Hide':'Show'} past students (${arch})</button></p>`;
  return h;
}

/* ---------- Fees ---------- */
function viewFees(){
  const m=ui.month, prev=addMonth(m,-1);
  const rows=state.students.filter(s=>paymentFor(s.id,m)||billable(s,m)||(s.active&&s.joined&&s.joined.slice(0,7)===m))
    .map(s=>({s,st:feeStatus(s,m),earlier:overdueMonths(s,prev).length})).sort((a,b)=>byName(a.s,b.s));
  const due=rows.filter(r=>r.st.k==='overdue'||r.st.k==='upcoming').sort((a,b)=>(a.st.k==='overdue'?0:1)-(b.st.k==='overdue'?0:1)||byName(a.s,b.s));
  const paidR=rows.filter(r=>r.st.k==='paid'), later=rows.filter(r=>r.st.k==='notyet');
  const paid=paidR.reduce((t,r)=>t+(Number(r.st.p.amount)||0),0), owed=due.reduce((t,r)=>t+Number(r.s.fee),0);
  let h=`<div class="bar">${monthInput('f-month')}</div>
    <p class="sub" style="margin-top:-2px">Due on <b>${fmtDate(dueDate(m))}</b></p>
    <div class="stats"><div class="stat ok"><small>Paid for ${shortMonth(m)}</small><b>${rupee(paid)}</b></div>
    <div class="stat ${due.some(r=>r.st.k==='overdue')?'due':'up'}"><small>To collect · ${due.length}</small><b>${rupee(owed)}</b></div></div>
    <p class="hint" style="margin:-4px 2px 10px"><button class="link u" data-act="tab" data-id="reports">Money received in ${shortMonth(m)}: ${rupee(received(m).total)} ›</button></p>`;
  if(!rows.length)return h+empty('No fees for this month','','');
  const row=({s,st,earlier})=>{
    const isDue=st.k==='overdue'||st.k==='upcoming';
    const right=isDue?`${st.k==='overdue'?feeChip(st):''}${waNumber(s.phone)?`<button class="btn sm" data-act="remind" data-id="${esc(s.id)}" data-m="${m}">Remind</button>`:''}<button class="btn primary sm" data-act="pay" data-id="${esc(s.id)}" data-m="${m}">Mark paid</button>`:feeChip(st);
    const sub=st.p?`<small class="okt">${rupee(st.p.amount)} · ${esc(st.p.mode)} · ${dayMonth(st.p.date)} ${waNumber(s.phone)?` · <button class="link u" data-act="receipt" data-id="${esc(st.p.id)}">receipt</button>`:''} · <button class="link u" data-act="pay-undo" data-id="${esc(st.p.id)}">undo</button></small>`
      :st.k==='notyet'?`<small>Joined ${fmtDate(s.joined)}</small>`:`<small>${rupee(s.fee)}</small>`;
    return `<div class="item${isDue?'':' compact'}"><span class="av">${esc(initials(s.name))}</span><span class="grow"><button class="link" data-act="open-student" data-id="${esc(s.id)}">${esc(s.name)}</button>${sub}${earlier?`<button class="link u" data-act="open-student" data-id="${esc(s.id)}">+ ${earlier} earlier month${earlier>1?'s':''} unpaid</button>`:''}</span><span class="actions">${right}</span></div>`;
  };
  const sect=(t,a)=>a.length?`<div class="sect">${t} (${a.length})</div><div class="list">${a.map(row).join('')}</div>`:'';
  return h+(due.length?'':'<p class="hint" style="text-align:center">🎉 Everyone has paid for this month.</p>')+sect('To collect',due)+sect('Paid',paidR)+sect('First fee next month',later);
}

/* ---------- Reports ---------- */
function monthData(m){
  const keys=Object.keys(state.attendance).filter(k=>k.slice(0,7)===m);
  const held={};keys.forEach(k=>{const b=k.split('|')[1];held[b]=(held[b]||0)+1});
  const rows=state.students.filter(s=>s.active||paymentFor(s.id,m)||keys.some(k=>state.attendance[k].includes(s.id))).sort(byName).map(s=>{
    const att=keys.filter(k=>state.attendance[k].includes(s.id)).length;
    const h=keys.filter(k=>{const [d,b]=k.split('|');return state.attendance[k].includes(s.id)||(b===batchOn(s,d)&&(!s.joined||d>=s.joined)&&(s.active||!s.left||d<s.left))}).length;
    return {s,att,h,pct:h?Math.round(att/h*100):null,st:feeStatus(s,m)};
  });
  return {held,rows};
}
// money actually received (by payment date), not fees 'for' a month
const received=mon=>{const ps=state.payments.filter(p=>(p.date||'').slice(0,7)===mon),by={};let total=0;ps.forEach(p=>{const a=Number(p.amount)||0;total+=a;by[p.mode||'Other']=(by[p.mode||'Other']||0)+a});return{total,by,n:ps.length}};
const fyStart=m=>{const y=+m.slice(0,4),mo=+m.slice(5,7);return (mo>=4?y:y-1)+'-04'};
const statusText={paid:'Paid',free:'No fee',na:'',notyet:'Not yet due',overdue:'Overdue',upcoming:'Due'};
function viewReports(){
  const m=ui.month,{held,rows}=monthData(m);
  const inc=received(m), fs=fyStart(m), fe=addMonth(fs,11);
  const fyTotal=state.payments.reduce((t,p)=>{const pm=(p.date||'').slice(0,7);return pm>=fs&&pm<=fe?t+(Number(p.amount)||0):t},0);
  const last12=[...Array(12)].map((_,i)=>addMonth(m,i-11)).map(x=>[x,received(x).total]), mx=Math.max(1,...last12.map(x=>x[1]));
  let h=`<button class="link back" data-act="tab" data-id="settings">‹ Back to Settings</button>
    <div class="bar">${monthInput('r-month')}</div>
    <div class="card"><h2>Money received</h2>
      <div class="stats" style="margin-bottom:6px"><div class="stat ok"><small>${monthLabel(m)}</small><b>${rupee(inc.total)}</b><small>${inc.n} payment${inc.n===1?'':'s'}${Object.keys(inc.by).length?' · '+Object.entries(inc.by).map(([k,v])=>`${esc(k)} ${rupee(v)}`).join(' · '):''}</small></div>
      <div class="stat"><small>Financial year ${fs.slice(0,4)}–${String(+fs.slice(0,4)+1).slice(2)}</small><b>${rupee(fyTotal)}</b><small>Apr – Mar</small></div></div>
      <div class="bars">${last12.map(([x,v])=>`<div class="barc${x===m?' cur':''}" title="${monthLabel(x)}: ${rupee(v)}"><span class="bv">${v?Math.round(v/1000)+'k':''}</span><div class="ibar" style="--h:${(v/mx).toFixed(3)}"></div><small>${shortMonth(x).slice(0,3)}</small></div>`).join('')}</div>
      <p class="hint" style="margin:8px 0 0">Counted by the date money was received.</p></div>`;
  if(state.batches.length)h+=`<div class="stats">${state.batches.map(b=>`<div class="stat"><small>${esc(b.name)}</small><b>${held[b.id]||0}</b><small>classes held</small></div>`).join('')}</div>`;
  if(!rows.length)h+=empty('Nothing to report yet','','');
  else h+='<div class="list">'+rows.map(r=>`<button class="item compact" data-act="open-student" data-id="${esc(r.s.id)}"><span class="grow"><b>${esc(r.s.name)}</b><small>${esc((batchById(r.s.batchId)||{}).name||'')} · attended ${r.att} of ${r.h}</small>${r.pct==null?'':`<div class="pct" style="max-width:220px"><i style="width:${r.pct}%"></i></div>`}</span><span class="actions" style="width:auto">${r.pct==null?'':`<b>${r.pct}%</b>`}${feeChip(r.st)}</span></button>`).join('')+'</div>';
  return h+`<div class="card" style="margin-top:16px"><h2>Download for Excel</h2><div class="row"><button class="btn" data-act="csv-month">This month (CSV)</button><button class="btn ghost" data-act="csv-all">Full attendance register (CSV)</button><button class="btn ghost" data-act="csv-pay">All payments (CSV)</button></div></div>`;
}

/* ---------- Settings ---------- */
function viewSettings(){
  const sample=state.students.find(s=>s.active)||{name:'Ananya',fee:state.defaultFee};
  const lb=state.lastBackup;
  return `<div class="card"><h2>Batches</h2><div class="list">${state.batches.map(b=>`<button class="item compact" data-act="batch-edit" data-id="${esc(b.id)}"><span class="grow"><b>${esc(b.name)}</b><small>${WEEK.filter(d=>b.days.includes(d)).map(d=>DAYS[d]).join(', ')||'No days set'}${b.time?' · '+esc(b.time):''} · ${studentsIn(b.id).length} students</small></span><span class="chev">›</span></button>`).join('')||'<p class="hint">No batches yet.</p>'}</div>
    <div style="margin-top:12px"><button class="btn primary" data-act="batch-new">+ Add batch</button></div></div>
  <div class="card"><h2>Fees</h2>
    <div class="bar"><label class="field"><span>Monthly fee (₹)</span><input id="set-fee" type="number" min="0" step="50" inputmode="numeric" value="${state.defaultFee}"></label>
    <label class="field"><span>Due on day</span><input id="set-due" type="number" min="1" max="28" inputmode="numeric" value="${state.dueDay}"></label></div>
    <p class="hint">Used for new students. A student who joins after the due day starts paying next month.</p>
    <button class="btn sm" data-act="apply-fee">Change all current students to ${rupee(state.defaultFee)}</button></div>
  <div class="card"><h2>WhatsApp messages</h2>
    <h3 style="margin-top:0">Fee reminder</h3>
    <textarea id="set-msg" rows="3">${esc(state.waTemplate)}</textarea>
    <div class="preview" id="msg-preview">${esc(fillMsg(sample,thisMonth))}</div>
    <p class="hint">Keep <code>{name}</code> <code>{amount}</code> <code>{month}</code> <code>{due}</code> — they fill in automatically. <button class="link u" data-act="reset-msg">Reset</button></p>
    <h3>Payment receipt</h3>
    <textarea id="set-receipt" rows="3">${esc(state.receiptTemplate)}</textarea>
    <div class="preview" id="receipt-preview">${esc(fillReceipt(sample,{amount:sample.fee,month:thisMonth,date:today,mode:'UPI'}))}</div>
    <p class="hint">Keep <code>{name}</code> <code>{amount}</code> <code>{month}</code> <code>{date}</code> — they fill in automatically. <button class="link u" data-act="reset-receipt">Reset</button></p></div>
  <button class="item" data-act="tab" data-id="reports" style="margin-bottom:16px"><span class="grow"><b>Reports &amp; income</b><small>Money received, attendance %, Excel downloads</small></span><span class="chev">›</span></button>
  <div class="card"><h2>Backup</h2><p class="hint">Your data is safe in your account and on all your devices. A backup file is an extra copy, so download one now and then.</p>
    <div class="rowline"><button class="btn" data-act="backup">Download backup</button><span class="hint" style="margin:0">Last: ${lb?fmtDate(lb):'never'}</span></div></div>
  <div class="card"><h2>Account</h2><div class="rowline"><span class="grow" style="min-width:0;overflow-wrap:anywhere">${esc(user&&user.email||'')}${IS_PROD?'':` <span class="pill">${esc(ENV.name)}</span>`}</span><button class="btn sm" data-act="signout">Sign out</button></div>
    <p class="hint" style="margin:10px 0 0">${navigator.onLine?'✓ Online — changes sync to all your devices.':'Offline — changes are saved and will sync when you reconnect.'}</p>
    <details class="adv"><summary>Advanced</summary>
      <p class="hint">${state.students.length} students · ${Object.keys(state.attendance).length} classes · ${state.payments.length} payments</p>
      <div class="row"><label class="btn sm">Restore from backup<input type="file" id="import-file" accept=".json,application/json" hidden></label>${state.students.length||IS_PROD?'':'<button class="btn sm" data-act="demo">Load sample data</button>'}<button class="btn sm danger" data-act="wipe">Erase all data</button></div>
      <p class="hint" style="margin-top:8px">Restoring a backup replaces everything on all devices.</p></details></div>`;
}

/* ---------- liquid tab indicator ---------- */
const navEl=document.querySelector('nav'), pill=document.createElement('span');
pill.className='navpill';navEl.prepend(pill);
const reduceMotion=matchMedia('(prefers-reduced-motion: reduce)'), isPhone=matchMedia('(max-width:640px)');
let pillPos=null, pillTab=null;
const setPill=(x,w,extra='')=>{pill.style.transform=`translateX(${x}px)${extra}`;pill.style.width=w+'px'};
function placePill(animate){
  const btn=navEl.querySelector('button.on');if(!btn||navEl.hidden)return;
  const to={x:btn.offsetLeft,w:btn.offsetWidth};
  if(animate&&pillPos&&!reduceMotion.matches&&Math.abs(pillPos.x-to.x)>1){
    // stretch across both tabs like a drop of liquid, then settle with a little overshoot
    const from=pillPos,l=Math.min(from.x,to.x),r=Math.max(from.x+from.w,to.x+to.w),span=r-l;
    pill.animate([
      {transform:`translateX(${from.x}px) scaleY(1)`,width:from.w+'px'},
      {transform:`translateX(${l+span*.06}px) scaleY(.86)`,width:span*.88+'px',offset:.42},
      {transform:`translateX(${to.x}px) scaleY(1.04)`,width:to.w+'px',offset:.78},
      {transform:`translateX(${to.x}px) scaleY(1)`,width:to.w+'px'}],
      {duration:520,easing:'cubic-bezier(.33,1.1,.5,1)'});
  }
  setPill(to.x,to.w);pillPos=to;
}
// drag along the bar to scrub between tabs (phone)
let drag=null, eatClick=false;
const nearestTab=x=>[...navEl.querySelectorAll('button')].reduce((a,b)=>Math.abs(b.offsetLeft+b.offsetWidth/2-x)<Math.abs(a.offsetLeft+a.offsetWidth/2-x)?b:a);
navEl.addEventListener('pointerdown',e=>{if(!isPhone.matches||!pillPos)return;drag={x0:e.clientX,id:e.pointerId,moved:false}});
navEl.addEventListener('pointermove',e=>{
  if(!drag||e.pointerId!==drag.id)return;
  if(!drag.moved&&Math.abs(e.clientX-drag.x0)<10)return;
  if(!drag.moved){drag.moved=true;navEl.setPointerCapture(e.pointerId);pill.classList.add('drag')}
  const x=e.clientX-navEl.getBoundingClientRect().left, w=pillPos.w;
  const nx=Math.max(6,Math.min(navEl.clientWidth-w-6,x-w/2));
  setPill(nx,w,' scale(1.1,1.12)');pillPos={x:nx,w};
  const nb=nearestTab(x);navEl.querySelectorAll('button').forEach(b=>b.classList.toggle('near',b===nb));
});
const endDrag=e=>{
  if(!drag)return;const d=drag;drag=null;if(!d.moved)return;
  pill.classList.remove('drag');navEl.querySelectorAll('button.near').forEach(b=>b.classList.remove('near'));
  eatClick=true;setTimeout(()=>eatClick=false,350);
  const nb=nearestTab(e.clientX-navEl.getBoundingClientRect().left);
  if(nb.dataset.id!==tab)ACT.tab(nb.dataset.id);else placePill(true);
};
navEl.addEventListener('pointerup',endDrag);navEl.addEventListener('pointercancel',endDrag);
navEl.addEventListener('click',e=>{if(eatClick){e.stopPropagation();e.preventDefault();eatClick=false}},true);
window.addEventListener('resize',()=>placePill(false));
const VIEWS={today:viewToday,history:viewHistory,students:viewStudents,fees:viewFees,reports:viewReports,settings:viewSettings};
function gate(){
  const card=(t,p,a)=>`<div class="gate"><img src="icon-192.png" alt=""><h2>${t}</h2>${p?`<p>${p}</p>`:''}${a||''}</div>`;
  if(phase==='noconfig')return card('Not configured','This copy of the app has no Firebase settings (config.js).');
  if(phase==='signedout')return card('Welcome to ClassHQ','Sign in to see your classes, students and fees.','<button class="btn primary" data-act="signin">Sign in with Google</button>');
  if(phase==='denied')return card('No access',`<b>${esc(user&&user.email||'This account')}</b> isn't allowed to use this app. Sign in with the account that was given access.`,'<button class="btn primary" data-act="signout">Use a different account</button>');
  if(phase==='loading'&&!navigator.onLine)return card("You're offline",'Connect to the internet once so your data can load on this device. After that, the app works offline too.');
  return card(phase==='loading'?'Loading your data…':'Starting…','');
}
function render(){
  const ready=phase==='ready';
  document.querySelector('nav').hidden=!ready;
  if(!ready){document.getElementById('main').innerHTML=gate();return}
  const navTab=tab==='reports'?'settings':tab;
  document.querySelectorAll('nav button').forEach(b=>b.classList.toggle('on',b.dataset.id===navTab));
  placePill(pillTab!==null&&pillTab!==navTab);pillTab=navTab;
  document.getElementById('main').innerHTML=migrateBanner()+VIEWS[tab]();
}

/* ---------- dialogs ---------- */
const dlg=document.getElementById('dlg');
let dlgSubmit=null;
function openDlg(html,onSubmit){dlg.innerHTML=`<form>${html}</form>`;dlgSubmit=onSubmit;dlg.showModal()}
dlg.addEventListener('close',()=>{if(pendingRender){pendingRender=false;render()}});
dlg.addEventListener('submit',e=>{e.preventDefault();if(dlgSubmit&&dlgSubmit(new FormData(e.target))!==false){dlg.close();save();render()}});
const cancelBtns=label=>`<button type="button" class="btn ghost" data-act="dlg-close">Cancel</button><button class="btn primary">${label}</button>`;

function batchForm(b){
  const isNew=!b; b=b||{name:'',time:'',days:[]};
  openDlg(`<h2>${isNew?'New batch':'Edit batch'}</h2>
    <label class="field"><span>Batch name</span><input name="name" required value="${esc(b.name)}" placeholder="e.g. Beginners" autocomplete="off"></label>
    <div class="field"><span>Class days</span><div class="days">${WEEK.map(d=>`<label><input type="checkbox" name="days" value="${d}"${b.days.includes(d)?' checked':''}><span>${DAYS[d]}</span></label>`).join('')}</div></div>
    <label class="field"><span>Time (optional)</span><input name="time" value="${esc(b.time)}" placeholder="e.g. 5:00 – 6:30 pm"></label>
    <div class="dlg-actions">${isNew?'':`<span class="left"><button type="button" class="btn danger sm" data-act="batch-delete" data-id="${esc(b.id)}">Delete</button></span>`}${cancelBtns(isNew?'Create':'Save')}</div>`,
  fd=>{const d={name:fd.get('name').trim(),time:fd.get('time').trim(),days:fd.getAll('days').map(Number)};
    if(!d.name)return false;
    if(isNew){state.batches.push({id:uid(),...d});ui.batch=defaultBatch(ui.date)}else Object.assign(batchById(b.id)||b,d);});
}

const firstDueText=j=>j?`First fee due on ${fmtDate(dueDate(firstMonth({joined:j})))}`:'';
function studentForm(s){
  if(!state.batches.length){toast('Create a batch first');tab='settings';render();return}
  const isNew=!s; s=s||{name:'',phone:'',batchId:ui.batch||state.batches[0].id,joined:today,fee:state.defaultFee,notes:'',active:true};
  openDlg(`<h2>${isNew?'Add student':'Edit student'}</h2>
    <label class="field"><span>Name</span><input name="name" required value="${esc(s.name)}" autocomplete="off"></label>
    <label class="field"><span>Phone (student or parent) — for WhatsApp reminders</span><input name="phone" type="tel" value="${esc(s.phone)}" placeholder="98765 43210"></label>
    <label class="field"><span>Batch</span><select name="batchId">${state.batches.map(b=>`<option value="${esc(b.id)}"${b.id===s.batchId?' selected':''}>${esc(b.name)}</option>`).join('')}</select></label>
    <div class="bar" style="margin:0"><label class="field grow"><span>Monthly fee (₹)</span><input name="fee" type="number" min="0" step="50" inputmode="numeric" value="${s.fee}"></label>
    <label class="field grow"><span>Joined on</span><input name="joined" type="date" required value="${s.joined||''}"></label></div>
    <p class="hint" id="first-due" style="margin:-6px 0 0">${firstDueText(s.joined)}</p>
    <label class="field"><span>Notes (optional)</span><textarea name="notes" rows="2">${esc(s.notes)}</textarea></label>
    <div class="dlg-actions">${isNew?'':`<span class="left"><button type="button" class="btn sm" data-act="student-archive" data-id="${esc(s.id)}">${s.active?'Mark as left':'Re-join'}</button><button type="button" class="btn danger sm" data-act="student-delete" data-id="${esc(s.id)}">Delete</button></span>`}${cancelBtns(isNew?'Add':'Save')}</div>`,
  fd=>{const d={name:fd.get('name').trim(),phone:fd.get('phone').trim(),batchId:fd.get('batchId'),fee:Number(fd.get('fee')||0),joined:fd.get('joined'),notes:fd.get('notes').trim()};
    if(!d.name)return false;
    if(isNew){state.students.push({id:uid(),active:true,...d});toast(d.name+' added')}
    else{const cur=studentById(s.id)||s;
      // moving batch after attending classes: remember the old batch so past history stays correct
      if(cur.batchId!==d.batchId&&Object.values(state.attendance).some(a=>a.includes(cur.id)))cur.prevBatches=[...(cur.prevBatches||[]),{batchId:cur.batchId,until:today}];
      Object.assign(cur,d)}});
}

function payForm(sid,m){
  const s=studentById(sid);
  openDlg(`<h2>Fee received</h2><p class="hint">${esc(s.name)} · ${monthLabel(m)}</p>
    <label class="field"><span>Amount (₹)</span><input name="amount" type="number" min="0" inputmode="numeric" required value="${s.fee}"></label>
    <label class="field"><span>Received on</span><input name="date" type="date" required value="${today}"></label>
    <label class="field"><span>Mode</span><select name="mode">${['UPI','Cash','Bank transfer','Other'].map(x=>`<option${x===ui.lastMode?' selected':''}>${x}</option>`).join('')}</select></label>
    ${waNumber(s.phone)?`<label class="check"><input type="checkbox" name="receipt"> Send receipt on WhatsApp</label>`:''}
    <div class="dlg-actions">${cancelBtns('Save payment')}</div>`,
  fd=>{ui.lastMode=fd.get('mode');const p={id:uid(),studentId:sid,month:m,amount:Number(fd.get('amount')),date:fd.get('date'),mode:fd.get('mode')};state.payments.push(p);toast('Payment saved');
    if(fd.get('receipt'))sendReceipt(s,p)});
}

/* ---------- files ---------- */
function download(name,text,type){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([text],{type}));a.download=name;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},1000)}
const csv=rows=>'﻿'+rows.map(r=>r.map(v=>{v=String(v??'');return /[",\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v}).join(',')).join('\r\n');

/* ---------- sample data ---------- */
function loadDemo(){
  const b1={id:uid(),name:'Beginners',days:[1,4],time:'5:00 – 6:00 pm'}, b2={id:uid(),name:'Seniors',days:[3,6],time:'6:00 – 7:30 pm'};
  const start=addMonth(thisMonth,-3)+'-01';
  const mk=(name,b,phone,joined)=>({id:uid(),name,phone,batchId:b.id,fee:1000,joined:joined||start,notes:'',active:true});
  const st=[mk('Ananya Rao',b1,'9876500001'),mk('Diya Menon',b1,'9876500002'),mk('Ishita Reddy',b1,''),mk('Kavya Nair',b1,'9876500004'),mk('Meera Pillai',b1,'9876500005'),
    mk('Sneha Varma',b2,'9876500006'),mk('Lakshmi Iyer',b2,'9876500007'),mk('Priya Krishnan',b2,''),mk('Tara Joshi',b2,'9876500009',thisMonth+'-'+pad(Math.min(20,parse(today).getDate())))];
  state.batches=[b1,b2];state.students=st;state.attendance={};state.off={};state.makeup={};state.payments=[];
  let skipped=false;
  const days=[];for(let d=parse(addMonth(thisMonth,-2)+'-01');ymd(d)<=today;d.setDate(d.getDate()+1))days.push(new Date(d));
  days.reverse().forEach(d=>{const s=ymd(d);[b1,b2].forEach(b=>{if(!b.days.includes(d.getDay()))return;
    if(b===b2&&!skipped&&s<today){skipped=true;return}
    state.attendance[s+'|'+b.id]=st.filter(x=>x.batchId===b.id&&x.joined<=s&&Math.random()<.85).map(x=>x.id)})});
  st.forEach((s,i)=>{for(let m=firstMonth(s);m<=thisMonth;m=addMonth(m,1)){
    if(i===3&&m>=addMonth(thisMonth,-1))continue;
    if(m===thisMonth&&i%3===0)continue;
    state.payments.push({id:uid(),studentId:s.id,month:m,amount:s.fee,date:m+'-'+pad(5+i%8),mode:i%2?'Cash':'UPI'})}});
  ui.batch=null;ui.hStudent=null;save();render();toast('Sample data loaded');
}

/* ---------- actions ---------- */
function guardExtraClass(b){
  const days=WEEK.filter(d=>b.days.includes(d)).map(d=>DAYS[d]).join(', ')||'any fixed day';
  return confirm(`${b.name} doesn't usually meet on ${parse(ui.date).toLocaleDateString('en-IN',{weekday:'long'})}s (usual: ${days}).\n\nIf just one student came on a different day, mark her on her usual class day instead and use ⋯ → "Attended another day".\n\nIs this an extra class for the whole batch?`);
}
const ACT={
  tab:id=>{tab=id;render();window.scrollTo(0,0)},
  signin:()=>signIn(),
  signout:()=>{if(phase==='ready'&&!confirm('Sign out of ClassHQ on this device?'))return;doSignOut()},
  migrate:()=>{if(!confirm(`Upload ${legacy.students.length} students and their attendance and fees to your account?`))return;
    state=Object.assign(fresh(),clean(legacy));delete state.studio;state.version=fresh().version;ui.batch=null;ui.hStudent=null;
    lsSet('classhq-migrated','1');save();render();toast('Data uploaded')},
  'migrate-skip':()=>{lsSet('classhq-migrated','1');render()},
  'dlg-close':()=>dlg.close(),
  'go-today':()=>{ui.date=today;ui.batch=defaultBatch(today);render()},
  hist:id=>{ui.hist=id;render()},
  'toggle-arch':()=>{ui.showArchived=!ui.showArchived;render()},
  'open-class':d=>{ui.date=d;ui.batch=ui.hBatch;tab='today';render();window.scrollTo(0,0)},
  'open-student':id=>{ui.hist='student';ui.hStudent=id;tab='history';render();window.scrollTo(0,0)},
  'batch-new':()=>batchForm(),
  'batch-edit':id=>batchForm(batchById(id)),
  'batch-delete':id=>{
    if(studentsIn(id,true).length){toast('Move or delete this batch’s students first');return}
    if(!confirm('Delete this batch?'))return;
    state.batches=state.batches.filter(b=>b.id!==id);
    Object.keys(state.attendance).forEach(k=>{if(k.endsWith('|'+id))delete state.attendance[k]});Object.keys(state.off).forEach(k=>{if(k.endsWith('|'+id))delete state.off[k]});Object.keys(state.makeup).forEach(k=>{if(k.endsWith('|'+id))delete state.makeup[k]});
    ui.batch=null;ui.hBatch=null;dlg.close();save();render();
  },
  'student-new':()=>studentForm(),
  'student-edit':id=>studentForm(studentById(id)),
  'student-archive':id=>{const s=studentById(id);s.active=!s.active;if(s.active)delete s.left;else s.left=today;dlg.close();save();render();toast(s.name+(s.active?' is back in the class':' marked as left — history kept'))},
  'student-delete':id=>{
    const s=studentById(id);
    if(!confirm(`Delete ${s.name} permanently?\n\nTheir attendance and payment history will be removed too. Use “Mark as left” instead if they have just stopped coming.`))return;
    state.students=state.students.filter(x=>x.id!==id);
    for(const k in state.attendance)state.attendance[k]=state.attendance[k].filter(x=>x!==id);
    for(const k in state.makeup)delete state.makeup[k][id];
    state.payments=state.payments.filter(p=>p.studentId!==id);
    if(ui.hStudent===id){ui.hStudent=null;if(tab==='history')tab='students'}
    dlg.close();save();render();
  },
  toggle:id=>{
    const k=ui.date+'|'+ui.batch, b=batchById(ui.batch), scheduled=b.days.includes(parse(ui.date).getDay());
    if(!state.attendance[k]&&!scheduled&&!guardExtraClass(b))return;
    const a=state.attendance[k]||[], i=a.indexOf(id);delete state.off[k];
    if(i>=0){a.splice(i,1);if(state.makeup[k])delete state.makeup[k][id]}else a.push(id);
    state.attendance[k]=a;
    // untapping the last student on a day the batch doesn't meet: the class was a mistake, remove it
    if(!a.length&&!scheduled){delete state.attendance[k];delete state.makeup[k]}
    save();render();
  },
  'tile-menu':id=>{
    const s=studentById(id), k=ui.date+'|'+ui.batch, mk=mkOf(k,id), yest=ymd(new Date(parse(ui.date).getTime()-864e5));
    openDlg(`<h2 tabindex="-1" autofocus style="outline:none">${esc(s.name)}</h2><p class="hint">${parse(ui.date).toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'long'})} · ${esc(batchById(ui.batch).name)}</p>
      <h3 style="margin:4px 0 0">Attended another day (make-up)</h3>
      <p class="hint" style="margin:0">Missed this class but came on a different day? She'll count as present here. Nobody else is affected.</p>
      <label class="field"><span>Day she actually came</span><input type="date" name="on" required value="${esc(mk?mk.on:yest)}" max="${today}"></label>
      <label class="field"><span>Note (optional)</span><input name="note" value="${esc(mk?mk.note:'')}" placeholder="e.g. came with the Friday batch"></label>
      <div class="dlg-actions">${mk?'<span class="left"><button type="button" class="btn danger sm" data-act="makeup-remove" data-id="'+id+'">Remove make-up</button></span>':''}${cancelBtns(mk?'Save':'Mark make-up')}</div>`,
    fd=>{const on=fd.get('on');if(!on)return false;
      const a=state.attendance[k]||[];if(!a.includes(id))a.push(id);state.attendance[k]=a;delete state.off[k];
      state.makeup[k]={...(state.makeup[k]||{}),[id]:{on,note:(fd.get('note')||'').trim()}};toast('Marked as make-up')});
  },
  'makeup-remove':id=>{const k=ui.date+'|'+ui.batch;if(state.makeup[k])delete state.makeup[k][id];dlg.close();save();render();toast('Make-up removed — still marked present')},
  'all-present':()=>{const b=batchById(ui.batch);if(!state.attendance[ui.date+'|'+ui.batch]&&!b.days.includes(parse(ui.date).getDay())&&!guardExtraClass(b))return;delete state.off[ui.date+'|'+ui.batch];state.attendance[ui.date+'|'+ui.batch]=rosterOn(ui.batch,ui.date).map(s=>s.id);save();render()},
  'clear-day':()=>{if(!confirm('Remove this class?\n\nEveryone goes back to "not marked" for this day. Use this if the class was logged by mistake.'))return;delete state.attendance[ui.date+'|'+ui.batch];delete state.makeup[ui.date+'|'+ui.batch];save();render();toast('Class removed')},
  'no-class':()=>{
    const wd=parse(ui.date).getDay(), others=state.batches.filter(b=>b.id!==ui.batch&&b.days.includes(wd)&&!state.attendance[ui.date+'|'+b.id]);
    openDlg(`<h2>No class</h2><p class="hint">${parse(ui.date).toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'long'})} · ${esc(batchById(ui.batch).name)}</p>
      <label class="field"><span>Reason</span><select name="reason">${['Holiday','Teacher unavailable','Cancelled','Other'].map(x=>`<option>${x}</option>`).join('')}</select></label>
      ${others.length?`<label class="check"><input type="checkbox" name="all" checked> Also for ${others.map(b=>esc(b.name)).join(', ')} today</label>`:''}
      <p class="hint">Nobody will be marked absent for this day.</p>
      <div class="dlg-actions">${cancelBtns('Save')}</div>`,
    fd=>{const r=fd.get('reason');state.off[ui.date+'|'+ui.batch]=r;delete state.attendance[ui.date+'|'+ui.batch];
      if(fd.get('all'))others.forEach(b=>{state.off[ui.date+'|'+b.id]=r});toast('Marked as no class')});
  },
  'class-on':()=>{delete state.off[ui.date+'|'+ui.batch];save();render()},
  pay:(id,el)=>payForm(id,el.dataset.m||ui.month),
  receipt:id=>{const p=state.payments.find(x=>x.id===id),s=p&&studentById(p.studentId);if(s)sendReceipt(s,p)},
  'pay-undo':id=>{if(!confirm('Remove this payment?'))return;state.payments=state.payments.filter(p=>p.id!==id);save();render()},
  remind:(id,el)=>{
    const s=studentById(id),n=waNumber(s.phone);if(!n){toast('No valid phone number for '+s.name);return}
    window.open('https://wa.me/'+n+'?text='+encodeURIComponent(fillMsg(s,el.dataset.m||ui.month)),'_blank');
  },
  'apply-fee':()=>{
    const act=state.students.filter(s=>s.active);
    if(!act.length){toast('No active students');return}
    if(!confirm(`Set the monthly fee to ${rupee(state.defaultFee)} for all ${act.length} active students?\n\nPayments already recorded are not changed.`))return;
    act.forEach(s=>s.fee=state.defaultFee);save();render();toast('Fee updated for '+act.length+' students');
  },
  'reset-msg':()=>{state.waTemplate=DEFAULT_MSG;save();render();toast('Message reset')},
  'reset-receipt':()=>{state.receiptTemplate=DEFAULT_RECEIPT;save();render();toast('Receipt reset')},
  'csv-month':()=>{
    const m=ui.month,{rows}=monthData(m);
    download(`classhq-${m}.csv`,csv([['Student','Phone','Batch','Classes held','Attended','Attendance %','Monthly fee','Fee status','Paid amount','Paid on','Mode'],
      ...rows.map(r=>[r.s.name,r.s.phone,(batchById(r.s.batchId)||{}).name,r.h,r.att,r.pct??'',r.s.fee,statusText[r.st.k],r.st.p?r.st.p.amount:'',r.st.p?r.st.p.date:'',r.st.p?r.st.p.mode:''])]),'text/csv');
  },
  'csv-all':()=>{
    const out=[['Date','Batch','Student','Status']];
    Object.keys(state.attendance).sort().forEach(k=>{const [d,bid]=k.split('|'),b=batchById(bid),p=new Set(state.attendance[k]);
      const roster=rosterOn(bid,d);state.attendance[k].forEach(id=>{if(!roster.some(s=>s.id===id)){const s=studentById(id);if(s)roster.push(s)}});
      roster.sort(byName).forEach(s=>{const mk=mkOf(k,s.id);out.push([d,b?b.name:'',s.name,mk?`Present (make-up, came ${mk.on}${mk.note?' — '+mk.note:''})`:p.has(s.id)?'Present':'Absent'])})});
    download('classhq-attendance-register.csv',csv(out),'text/csv');
  },
  'csv-pay':()=>{
    const out=[['Received on','Student','For month','Amount','Mode']];
    [...state.payments].sort((a,b)=>(a.date||'').localeCompare(b.date||'')).forEach(p=>{const s=studentById(p.studentId);out.push([p.date,s?s.name:'(deleted)',p.month,p.amount,p.mode])});
    download('classhq-payments.csv',csv(out),'text/csv');
  },
  backup:()=>{state.lastBackup=new Date().toISOString();save();download(`classhq-backup-${today}.json`,JSON.stringify(state,null,1),'application/json');render();toast('Backup downloaded — move it to OneDrive')},
  demo:()=>{if(IS_PROD)return;if(state.students.length&&!confirm('Replace current data with sample data?'))return;loadDemo()},
  wipe:()=>{if(!confirm('Erase ALL students, attendance and payments from your account (on every device)?'))return;if(prompt('Type ERASE to confirm')!=='ERASE')return;state=fresh();ui.batch=null;save();render();toast('All data erased')},
};

document.addEventListener('keydown',e=>{const t=e.target;if((e.key==='Enter'||e.key===' ')&&t.matches&&t.matches('[role=button][data-act]')){e.preventDefault();t.click()}});
document.addEventListener('click',e=>{const t=e.target.closest('[data-act]');if(!t)return;if(t.tagName==='A')e.preventDefault();const f=ACT[t.dataset.act];if(f)f(t.dataset.id,t)});
document.addEventListener('change',e=>{
  const t=e.target;
  if(t.id==='t-date'&&t.value){ui.date=t.value;ui.batch=defaultBatch(t.value);render()}
  else if(t.id==='t-batch'){ui.batch=t.value;render()}
  else if(['f-month','r-month','h-month'].includes(t.id)&&t.value){ui.month=t.value;render()}
  else if(t.id==='h-batch'){ui.hBatch=t.value;render()}
  else if(t.id==='h-student'){ui.hStudent=t.value;render()}
  else if(t.id==='s-arch'){ui.showArchived=t.checked;render()}
  else if(t.id==='set-fee'){state.defaultFee=Math.max(0,Number(t.value)||0);save();render();toast('Default fee saved')}
  else if(t.id==='set-due'){state.dueDay=Math.min(28,Math.max(1,Math.round(Number(t.value)||15)));save();render();toast('Due day saved')}
  else if(t.id==='set-msg'){state.waTemplate=t.value.trim()||DEFAULT_MSG;save();toast('Message saved')}
  else if(t.id==='set-receipt'){state.receiptTemplate=t.value.trim()||DEFAULT_RECEIPT;save();toast('Receipt message saved')}
  else if(t.id==='import-file'&&t.files[0]){
    const r=new FileReader();
    r.onload=()=>{try{const d=sanitizeBackup(JSON.parse(r.result),fresh());
      if(!confirm(`Restore backup with ${d.students.length} students? This replaces ALL current data on every device.`))return;
      state=d;ui.batch=null;ui.hStudent=null;save();render();toast('Backup restored')}catch(_){toast('That file is not a valid backup')}};
    r.readAsText(t.files[0]);t.value='';
  }
});
document.addEventListener('input',e=>{
  const t=e.target;
  if(t.id==='s-search'){ui.search=t.value;const el=document.getElementById('s-list');if(el)el.innerHTML=studentListHtml()}
  else if(t.id==='set-msg'){const s=state.students.find(x=>x.active)||{name:'Ananya',fee:state.defaultFee};const keep=state.waTemplate;state.waTemplate=t.value||DEFAULT_MSG;document.getElementById('msg-preview').textContent=fillMsg(s,thisMonth);state.waTemplate=keep}
  else if(t.id==='set-receipt'){const s=state.students.find(x=>x.active)||{name:'Ananya',fee:state.defaultFee};const keep=state.receiptTemplate;state.receiptTemplate=t.value||DEFAULT_RECEIPT;document.getElementById('receipt-preview').textContent=fillReceipt(s,{amount:s.fee,month:thisMonth,date:today,mode:'UPI'});state.receiptTemplate=keep}
  else if(t.name==='joined'&&t.form&&t.form.closest('dialog')){const el=document.getElementById('first-due');if(el)el.textContent=firstDueText(t.value)}
});

/* ---------- start ---------- */
function refreshDay(){
  const t=ymd(new Date());if(t===today)return;
  const wasToday=ui.date===today, wasMonth=ui.month===thisMonth;
  today=t;thisMonth=t.slice(0,7);
  if(wasToday){ui.date=today;ui.batch=defaultBatch(today)}
  if(wasMonth)ui.month=thisMonth;
  if(phase==='ready')softRender();
}
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')refreshDay()});
window.addEventListener('focus',refreshDay);
setInterval(refreshDay,60000);
window.addEventListener('online',()=>{if(retryT)scheduleResync(true);if(phase!=='ready')render();else if(tab==='settings')softRender()});
window.addEventListener('offline',()=>{if(phase!=='ready')render();else if(tab==='settings')softRender()});
(async()=>{
  if(ENV&&!IS_PROD){document.getElementById('envtag').innerHTML=`<span class="envtag">${esc(ENV.name.toUpperCase())}</span>`;document.title='ClassHQ ('+ENV.name+')'}
  if(!ENV||!ENV.firebase||!ENV.firebase.apiKey||ENV.firebase.apiKey.startsWith('REPLACE')){phase='noconfig';render();return}
  const cfg={...ENV.firebase};
  // Sign in through this site's own /__/auth handler (Firebase Hosting) so redirects work in Safari/iOS PWAs
  if(!/^(localhost|127\.0\.0\.1)$/.test(location.hostname))cfg.authDomain=location.hostname;
  const app=initializeApp(cfg);
  auth=getAuth(app);
  db=initializeFirestore(app,{localCache:persistentLocalCache({tabManager:persistentMultipleTabManager()})});
  legacy=await loadLegacy();
  render();
  getRedirectResult(auth).catch(e=>toast('Sign-in failed: '+(e.code||e.message)));
  onAuthStateChanged(auth,u=>{
    stopSync();user=u;
    if(!u){phase='signedout';render();return}
    phase='loading';render();subscribe();
  });
  if(navigator.storage&&navigator.storage.persist)navigator.storage.persist().catch(()=>{});
  if(location.protocol.startsWith('http')&&'serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
})();
