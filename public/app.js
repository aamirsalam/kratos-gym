import {sanitizeBackup} from './backup.js';
import {qrSvg} from './qr.js';
import {PROFILE,cleanProfile,normPhone,pickScan,pickBoxes,SCAN_KEYS,TERMS_VERSION} from './fields.js';
import {peekView} from './peek.js';
import {dayOf,atMs,todayVisits,memberVisits,keyHash,greetId,firstName,memberNoOf,assignNumbers,visitIdNo,addSeen,lastSeen,absenceOf,cleanAbsence} from './visits.js';
import {SEED_PLANS,addDays,daysBetween,isRealDate,coverFor,paymentRecords,statusOf,canUndo,undoPayment,chainCover,termLabel,nextDue,monthsOf,planDays,STATUS_FILTERS,filterByStatus,statusCounts,waNumber,fmtPhone,randomKey,publicPlans,marketingQueue} from './billing.js';
import {initializeApp} from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-app.js';
import {getAuth,onAuthStateChanged,GoogleAuthProvider,signInWithPopup,signInWithRedirect,getRedirectResult,signOut} from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-auth.js';
import {initializeFirestore,persistentLocalCache,persistentMultipleTabManager,doc,collection,onSnapshot,getDoc,getDocs,writeBatch,query,where,orderBy,limit,serverTimestamp,terminate,clearIndexedDbPersistence,waitForPendingWrites} from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-firestore.js';
import {startAppCheck,siteKey} from './appcheck.js';
import {goalOf,nextStats,progress,progressText,streakText,PERIODS,PERIOD_LABEL,MILESTONES,cleanHolidays} from './goals.js';
window.__booted=true;
const ENV=window.KRATOS_ENV||null;
const IS_PROD=!ENV||ENV.name==='prod';
const THEME=(ENV&&ENV.theme)||{};
/* ---------- constants & helpers ---------- */
const GYM=THEME.name||'Kratos Gym';
const DEFAULT_MSG="Hi {name}, this is Kratos Gym. Your membership end date is {expiry}. Renewal fee: {amount}. Thank you.";
const DEFAULT_RECEIPT="Received {amount} from {name} on {date} at Kratos Gym. Your membership is now paid until {expiry}. Thank you.";
const DEFAULT_MKT="Hi {name}, this is Kratos Gym. You asked about joining us. Reply here or come to the desk and we'll get you started. Reply STOP if you'd rather not hear from us.";
const DEFAULT_ABSENT="Hi {name}, we haven't seen you at Kratos Gym for {days} days. Hope all is well. See you back soon!";
const MODES=['UPI','Cash','Bank transfer','Other'];
const pad=n=>String(n).padStart(2,'0');
const ymd=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
const parse=s=>{const [y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d||1)};
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,7);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const rupee=n=>'₹'+Number(n||0).toLocaleString('en-IN');
const monthLabel=m=>parse(m+'-01').toLocaleDateString('en-IN',{month:'long',year:'numeric'});
const shortMonth=m=>parse(m+'-01').toLocaleDateString('en-IN',{month:'short'});
const fmtDate=s=>s?parse(s.slice(0,10)).toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'}):'';
// Short date for chips: the year only when it isn't this year.
const fmtDay=s=>s&&s.slice(0,4)===today.slice(0,4)?parse(s.slice(0,10)).toLocaleDateString('en-IN',{day:'numeric',month:'short'}):fmtDate(s);
const addMonth=(m,n)=>{const d=parse(m+'-01');d.setMonth(d.getMonth()+n);return ymd(d).slice(0,7)};
// first letter or digit of the first two words; skips emoji so they are never cut in half
const byName=(a,b)=>a.name.localeCompare(b.name);
const plural=(n,w,pl=w+'s')=>n+' '+(n===1?w:pl);
// Visit goals (public/goals.js): off until the owner turns them on in Settings.
// miles: visit totals that are celebrated; grace: a streak survives one missed period; holidays: closed days;
// screen: seconds a welcome stays on a member's own phone (the desk phone always uses 15).
const GOAL_DEFAULT={on:false,per:'week',n:3,miles:[...MILESTONES],grace:false,confetti:true,holidays:[],screen:30};
const cleanGoal=g=>{g=g&&typeof g==='object'?g:{};const per=PERIODS[g.per]?g.per:'week';
  return {on:g.on===true,per,n:Math.min(PERIODS[per],Math.max(1,Math.round(Number(g.n))||3)),
    miles:Array.isArray(g.miles)?MILESTONES.filter(m=>g.miles.includes(m)):[...MILESTONES],grace:g.grace===true,confetti:g.confetti!==false,
    holidays:cleanHolidays(g.holidays,today),screen:Math.min(60,Math.max(10,Math.round(Number(g.screen))||30))}};
const pubGoal=()=>goalOf(state.visitGoal)||{on:false};
const ckSig=()=>state.checkinKey+'|'+stable(pubGoal())+'|'+state.visitGoal.screen;
const fresh=()=>({version:4,members:[],payments:[],enquiries:[],plans:SEED_PLANS.map(p=>({...p})),lastBackup:null,waTemplate:DEFAULT_MSG,receiptTemplate:DEFAULT_RECEIPT,marketingTemplate:DEFAULT_MKT,absentTemplate:DEFAULT_ABSENT,absence:cleanAbsence(),joinKey:null,checkinKey:null,visitGoal:{...GOAL_DEFAULT},lastMemberNo:0});

let state=fresh(), tab='collect';
let today=ymd(new Date()), thisMonth=today.slice(0,7);
const ui={month:thisMonth,search:'',status:'all',showArchived:false,lastMode:'UPI',member:null,enqSel:new Set()};

/* ---------- cloud data layer (Firebase Auth + Firestore) ----------
   Data lives in Firestore under studios/kratos:
     studios/kratos                 -> settings (plans, waTemplate, receiptTemplate, marketingTemplate, absentTemplate, absence, lastBackup, joinKey, checkinKey)
     studios/kratos/public/checkin  -> {keyHash}, SHA-256 of checkinKey, so the check-in page can spot an old code
     studios/kratos/visits/{day_phone} -> {phone, at, how:'qr'|'desk', key?}, one per number per day, from the check-in page or the desk
     studios/kratos/public/plans    -> {plans:[{id,name,price,days}]}, readable by anyone, for the join page
     studios/kratos/joinRequests/{id} -> {name, phone, planId, key, createdAt}, written by the public join page
     studios/kratos/enquiries/{id}  -> {name, phone, planId, received, lastMessaged, notes}
     studios/kratos/members/{id}    -> {name, phone, joined, planId, paidUntil, active, notes, left?}
     studios/kratos/payments/{id}   -> {memberId, kind:'join'|'plan', planId, amount, date, mode, coverStart?, coverEnd?, prevPaidUntil?}
   paidUntil is stored on the member so a scheduled job can query it later.
   The app keeps one in-memory `state`. save() diffs it against what was last synced and writes only
   changed docs. Firestore's persistent cache gives offline use + queued writes. */
let fbApp=null, auth=null, db=null, user=null, phase='boot';   // phase: boot|noconfig|signedout|loading|denied|ready
const BASE=['studios','kratos'];
const COLS=['members','payments','enquiries'];
const SOURCES=['settings',...COLS];
let synced={}, sigs={}, loaded={}, server={}, serverSynced=false, unsub=[], pendingRender=false;
// Join requests from the public join page. Kept apart from `state`: never backed up, never re-saved.
let joinReqs=[]; const handledReqs=new Set();
// Check-ins of the last 30 days (see visits.js). Also kept apart from `state`: never backed up, never re-saved.
let visits=[]; const hiddenVisits=new Set(); // removed on screen, delete not written yet
// Desk check-ins not yet confirmed by the server. A pending server time leaves them out of the query,
// so they are kept here until the listener returns them.
const deskPending=new Map();
// Public first names for the check-in greeting (see visits.js), as the server has them; null until loaded.
let greet=null, greetBusy=false, greetAgain=false;
const clean=o=>JSON.parse(JSON.stringify(o));
const sortKeys=v=>Array.isArray(v)?v.map(sortKeys):(v&&typeof v==='object')?Object.keys(v).sort().reduce((o,k)=>(o[k]=sortKeys(v[k]),o),{}):v;
const stable=o=>JSON.stringify(sortKeys(o));
const settingsOf=()=>({visitGoal:state.visitGoal,plans:state.plans,waTemplate:state.waTemplate,receiptTemplate:state.receiptTemplate,marketingTemplate:state.marketingTemplate,absentTemplate:state.absentTemplate,absence:state.absence,lastBackup:state.lastBackup,joinKey:state.joinKey,checkinKey:state.checkinKey,lastMemberNo:state.lastMemberNo});
function toDocs(){
  const byId=a=>new Map(a.map(x=>{const d=clean(x);delete d.id;return [x.id,d]}));
  return {members:byId(state.members),payments:byId(state.payments),enquiries:byId(state.enquiries)};
}
// Remembers the highest member number ever given. Call before members leave the list (delete, erase, restore).
function noteNumbers(){state.lastMemberNo=Math.max(state.lastMemberNo,...state.members.map(m=>memberNoOf(m.memberNo)||0))}
function save(extraDeletes=[]){
  if(phase!=='ready'||!db)return;
  // Member numbers: anyone without one (new, or a repeated number from a restore) gets the next free number.
  for(const {id,memberNo} of assignNumbers(state.members,state.lastMemberNo)){const m=memberById(id);if(m)m.memberNo=memberNo}
  noteNumbers();
  const ops=extraDeletes.map(ref=>({ref})), docs=toDocs();
  COLS.forEach(c=>{
    const cur=docs[c], sy=synced[c];
    cur.forEach((d,id)=>{const sig=stable(d);if(sy.get(id)!==sig){ops.push({ref:doc(db,...BASE,c,id),d});sy.set(id,sig)}});
    [...sy.keys()].forEach(id=>{if(!cur.has(id)){ops.push({ref:doc(db,...BASE,c,id)});sy.delete(id)}});
  });
  const st=clean(settingsOf()), ss=stable(st);
  if(synced.settings!==ss){ops.push({ref:doc(db,...BASE),d:st});synced.settings=ss}
  // Plan list for the public join page: its own write, so a project still on older rules only loses this.
  const pub={plans:publicPlans(state.plans)}, ps=stable(pub);
  if(synced.pub!==ps){synced.pub=ps;const b=writeBatch(db);b.set(doc(db,...BASE,'public','plans'),pub);b.commit().catch(e=>{console.error(e);synced.pub=null})}
  // A hash of the check-in key, and the visit goal, written when either changes (the key itself stays private).
  const ck=state.checkinKey,sig=ck&&ckSig();
  if(ck&&synced.ck!==sig){synced.ck=sig;const goal=pubGoal();keyHash(ck).then(h=>{const b=writeBatch(db);b.set(doc(db,...BASE,'public','checkin'),{keyHash:h,goal,screen:state.visitGoal.screen});return b.commit()}).catch(e=>{console.error(e);synced.ck=null})}
  for(let i=0;i<ops.length;i+=400){
    const b=writeBatch(db);
    ops.slice(i,i+400).forEach(o=>o.d?b.set(o.ref,o.d):b.delete(o.ref));
    b.commit().catch(e=>{console.error(e);toast(e.code==='permission-denied'?'This account cannot save changes':'Could not sync — will retry when online')});
  }
  syncGreet();
}
// Keep studios/<id>/greet in step with the members: one {n: first name} per active member with a number,
// under the current check-in code. Writes only what differs, so most calls write nothing.
async function syncGreet(){
  const ck=state.checkinKey;
  if(phase!=='ready'||!db||!greet||!ck)return;
  if(greetBusy){greetAgain=true;return}
  greetBusy=true;
  try{
    const want=new Map();
    for(const m of state.members){if(m.active===false)continue;const n=firstName(m.name),id=n&&await greetId(ck,m.memberNo);if(id)want.set(id,n)}
    if(ck!==state.checkinKey){greetAgain=true;return}
    const ops=[];
    want.forEach((n,id)=>{if(greet.get(id)!==n)ops.push([id,n])});
    greet.forEach((_,id)=>{if(!want.has(id))ops.push([id])});
    for(let i=0;i<ops.length;i+=400){const b=writeBatch(db);
      ops.slice(i,i+400).forEach(([id,n])=>n?b.set(doc(db,...BASE,'greet',id),{n}):b.delete(doc(db,...BASE,'greet',id)));
      b.commit().catch(e=>console.error(e))}
    ops.forEach(([id,n])=>n?greet.set(id,n):greet.delete(id));
  }catch(e){console.error(e)}
  finally{greetBusy=false;if(greetAgain){greetAgain=false;syncGreet()}}
}
function stopSync(){unsub.forEach(f=>{try{f()}catch(e){}});unsub=[]}
// A text box in the page has focus: someone is typing or about to.
const typing=()=>{const a=document.activeElement;return !!(a&&a.closest&&a.closest('#main')&&a.matches('textarea,select,input:not([type=checkbox]):not([type=radio]):not([type=file])'))};
// Live data waits while a dialog is open or a box is being typed in, so a sync never throws the cursor out or undoes typing.
function softRender(){if(dlg.open||typing()){pendingRender=true;return}render()}
let flushT=0;
function flushRender(){clearTimeout(flushT);if(pendingRender&&!dlg.open&&!typing())render()}
// After the box loses focus, wait for the tap that moved it (so the button under the finger isn't swapped out), then catch up.
document.getElementById('main').addEventListener('focusout',()=>{if(pendingRender){clearTimeout(flushT);flushT=setTimeout(flushRender,400)}});
addEventListener('click',()=>{if(pendingRender)setTimeout(flushRender,0)});
let pushChecked=false;
function onData(name,snap,sig,apply){
  if(!snap.metadata.fromCache){server[name]=true;retryN=0}
  let changed=!loaded[name];loaded[name]=true;
  if(sig!==sigs[name]){sigs[name]=sig;apply();changed=true}
  if(!serverSynced&&SOURCES.every(n=>server[n])){serverSynced=true;changed=true}
  // Don't show an empty app from an empty offline cache: wait for the server unless the cache has data
  if(phase==='loading'&&SOURCES.every(n=>loaded[n])&&(serverSynced||state.members.length)){phase='ready';changed=true}
  if(changed&&phase==='ready'&&serverSynced&&(rechain()||assignNumbers(state.members).length||synced.pub!==stable({plans:publicPlans(state.plans)})))save();
  if(changed&&phase==='ready')softRender();
  if(changed&&phase==='ready'&&serverSynced){syncGreet();loadSeen();if(!pushChecked){pushChecked=true;pushRefresh()}}
}
// Two devices that took a payment for the same member offline both extended from the same paidUntil.
// Once the server copy is complete, move the overlapping cover periods so both payments count.
function rechain(){
  let any=false;const by=new Map();
  state.payments.forEach(p=>{if(p.kind==='plan')(by.get(p.memberId)||by.set(p.memberId,[]).get(p.memberId)).push(p)});
  state.members.forEach(m=>{
    const mine=by.get(m.id)||[],r=chainCover(mine,m.id,id=>(planById(id)||{}).days);
    r.changed.forEach(f=>{Object.assign(mine.find(p=>p.id===f.id),f);any=true});
    if(r.paidUntil&&r.paidUntil>(m.paidUntil||'')){m.paidUntil=r.paidUntil;any=true}
  });
  return any;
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
  if(!keep){synced={settings:null};COLS.forEach(c=>synced[c]=new Map());sigs={};serverSynced=false;state=fresh();joinReqs=[];visits=[];greet=null}
  loaded={};server={};
  const onErr=e=>{console.error(e);
    if(e.code==='permission-denied'){phase='denied';stopSync();render();return}
    if(!retryT){if(!retryN)toast('Connection problem. Retrying…');scheduleResync()}};
  const opts={includeMetadataChanges:true};
  unsub.push(onSnapshot(doc(db,...BASE),opts,snap=>{
    const d=snap.exists()?snap.data():null;
    onData('settings',snap,d?stable(d):'none',()=>{
      const f=fresh(),x=d||{};
      state.plans=Array.isArray(x.plans)&&x.plans.length?x.plans:f.plans;
      state.waTemplate=x.waTemplate||f.waTemplate;state.receiptTemplate=x.receiptTemplate||f.receiptTemplate;state.lastBackup=x.lastBackup??null;state.marketingTemplate=x.marketingTemplate||f.marketingTemplate;
      state.absentTemplate=x.absentTemplate||f.absentTemplate;state.absence=cleanAbsence(x.absence);
      state.joinKey=typeof x.joinKey==='string'?x.joinKey:null;
      state.checkinKey=typeof x.checkinKey==='string'?x.checkinKey:null;
      state.visitGoal=cleanGoal(x.visitGoal);
      state.lastMemberNo=Math.max(state.lastMemberNo,memberNoOf(x.lastMemberNo)||0);
      if(state.checkinKey&&synced.ck===undefined)synced.ck=ckSig();   // already published when it was made
      synced.settings=d?stable(d):null;
    });
  },onErr));
  // Payments: only the last 6 months and this one stay live, so opening the app reads a steady number of
  // documents however long the gym has used it. Older ones load when the owner asks (see loadOlder).
  const cut=addMonth(thisMonth,-6)+'-01';if(cut!==PAY_CUT){PAY_CUT=cut;older.all=null;older.mine.clear()}
  COLS.forEach(c=>unsub.push(onSnapshot(c==='payments'?query(collection(db,...BASE,c),where('date','>=',PAY_CUT)):collection(db,...BASE,c),opts,snap=>{
    const rows=snap.docs.map(x=>[x.id,x.data()]);
    onData(c,snap,stable(rows),()=>{
      synced[c]=new Map(rows.map(([id,d])=>[id,stable(d)]));
      state[c]=rows.map(([id,d])=>({id,...d}));
    });
  },onErr)));
  // Not one of SOURCES either: a missing rule only means no greeting on the check-in page.
  unsub.push(onSnapshot(collection(db,...BASE,'greet'),opts,snap=>{
    greet=new Map(snap.docs.map(x=>[x.id,(x.data()||{}).n]));
    if(serverSynced)syncGreet();
  },e=>{if(e.code==='permission-denied'){greet=null;return}onErr(e)}));
  // Not one of SOURCES: the app does not wait for it, and a missing rule only hides the requests.
  unsub.push(onSnapshot(collection(db,...BASE,'joinRequests'),opts,snap=>{
    const ms=x=>x&&typeof x.toMillis==='function'?x.toMillis():0;
    joinReqs=snap.docs.map(x=>{const d=x.data()||{};return {id:x.id,name:String(d.name||'').slice(0,100),phone:String(d.phone||'').slice(0,20),planId:typeof d.planId==='string'?d.planId.slice(0,40):'',at:ms(d.createdAt),...cleanProfile({...d,termsAt:null}),terms:Number.isInteger(d.terms)?d.terms:0}})
      .filter(r=>!handledReqs.has(r.id)).sort((a,b)=>a.at-b.at);
    if(phase==='ready')softRender();
  },e=>{if(e.code==='permission-denied'){joinReqs=[];return}onErr(e)}));
  // Today's visits only, so a fresh start reads one day, not a month. Past days and a member's history are
  // read once, when asked for (dayVisits, loadHistory). At midnight refreshDay moves the listener to the new day.
  let vu=null;
  relistenVisits=()=>{if(vu)vu();vu=onSnapshot(query(collection(db,...BASE,'visits'),where('at','>=',dayStart(today))),opts,snap=>{
    visits=snap.docs.map(visitOf).filter(v=>Number.isFinite(v.at)&&!hiddenVisits.has(v.id));
    deskPending.forEach((v,id)=>{if(visits.some(x=>x.id===id))deskPending.delete(id);else visits.push(v)});
    if(phase==='ready')softRender();
  },e=>{if(e.code==='permission-denied'){visits=[];return}onErr(e)})};
  relistenVisits();unsub.push(()=>{if(vu)vu();vu=null;relistenVisits=null});
}
let relistenVisits=null;
const dayStart=d=>new Date(d+'T00:00:00');
const visitOf=x=>{const d=x.data({serverTimestamps:'estimate'})||{},out=atMs(d.out);
  return {id:x.id,phone:String(d.phone||'').slice(0,10),no:memberNoOf(d.no),at:atMs(d.at),out:Number.isFinite(out)?out:null,how:d.how==='desk'?'desk':'qr'}};
// A member's visits, read once when their page opens: newest first, any age. Visits from before member numbers
// are matched by phone. Needs the (no, at) and (phone, at) indexes in firestore.indexes.json; until those are
// built, it reads the member's visits without ordering and sorts them here.
// The owner can look back 60 days (today included), and only when asked, so an ordinary page open reads nothing.
const HIST=60, histFrom=()=>addDays(today,-(HIST-1));
let hist={id:null,list:null,err:false,stats:undefined};
async function loadHistory(m){
  hist={id:m.id,list:null,err:false,stats:undefined};
  const col=collection(db,...BASE,'visits'),no=memberNoOf(m.memberNo),ph=String(m.phone||'').replace(/\D/g,'').slice(-10),from=dayStart(histFrom());
  const q=(f,v)=>getDocs(query(col,where(f,'==',v),where('at','>=',from),orderBy('at','desc'),limit(HIST)))
    .catch(e=>{if(e.code!=='failed-precondition')throw e;return getDocs(query(col,where(f,'==',v)))});
  // the member's visit goal progress, when goals are on: one more read
  const sid=goalOf(state.visitGoal)&&no&&state.checkinKey&&await greetId(state.checkinKey,no);
  if(sid)getDoc(doc(db,...BASE,'stats',sid)).then(x=>{if(hist.id===m.id){hist.stats=x.exists()?x.data():null;if(tab==='member'&&ui.member===m.id)softRender()}},e=>console.error(e));
  try{
    const snaps=await Promise.all([no&&q('no',no),ph.length===10&&q('phone',ph)].filter(Boolean));
    if(hist.id!==m.id)return;
    hist.list=snaps.flatMap(s=>s.docs.map(visitOf)).filter(v=>Number.isFinite(v.at)&&v.at>=from).sort((a,b)=>b.at-a.at);
  }catch(e){console.error(e);if(hist.id===m.id)hist.err=true}
  if(tab==='member'&&ui.member===m.id)softRender();
}
// When each member last came, for the Absent and Stopped coming filters. Kept on this phone as {to, last}: every day
// before `to` has been read (see addSeen). The first time reads 60 days; after that, once a day, only the days since.
// Today's check-ins come from the live list.
const SEEN='kratos-seen';
let seen=null,seenBusy=false,seenErr=false;
try{const s=JSON.parse(localStorage.getItem(SEEN));if(s&&isRealDate(s.to)&&s.last&&typeof s.last==='object')seen=s}catch(e){}
const seenReady=()=>!!seen&&seen.to>=today;
const keepSeen=()=>{try{localStorage.setItem(SEEN,JSON.stringify(seen))}catch(e){console.error(e)}};
async function loadSeen(){
  if(seenBusy||!db||!state.checkinKey||seenReady())return;
  seenBusy=true;seenErr=false;
  const to=today,from=seen&&seen.to>histFrom()?seen.to:histFrom();
  try{const s=await getDocs(query(collection(db,...BASE,'visits'),where('at','>=',dayStart(from)),where('at','<',dayStart(to))));
    if(s.metadata.fromCache)throw new Error('offline: check-ins may be missing');   // people who came would look absent
    seen={to,last:addSeen(seen?seen.last:{},s.docs.map(visitOf))};keepSeen()}
  catch(e){console.error(e);seenErr=true}
  seenBusy=false;if(phase==='ready')softRender();
}
const lastCame=m=>lastSeen(m,seen?seen.last:{},visits,hiddenVisits);
const absence=m=>m.active&&state.checkinKey&&seenReady()?absenceOf(lastCame(m),today,state.absence):null;
const daysAway=m=>daysBetween(lastCame(m),today);
const cameText=m=>`Last came ${fmtDay(lastCame(m))}, ${plural(daysAway(m),'day')} ago`;
// A removed check-in must not count from the phone's copy either (its id is `${day}_${number or phone}`).
function forgetSeen(id){const [d,k]=id.split('_');if(seen&&seen.last[k]){seen.last[k]=seen.last[k].filter(x=>x!==d);keepSeen()}}
// One past day for the In today list, read once (a range on one field needs no extra index).
let dayView=null;
async function dayVisits(d){
  if(d<histFrom())return;
  dayView={d,list:null,err:false};
  try{const s=await getDocs(query(collection(db,...BASE,'visits'),where('at','>=',dayStart(d)),where('at','<',dayStart(addDays(d,1)))));
    if(dayView.d===d)dayView.list=s.docs.map(visitOf).filter(v=>Number.isFinite(v.at))}
  catch(e){console.error(e);if(dayView.d===d)dayView.err=true}
  if(dlg.open&&document.getElementById('v-day'))inTodayDlg(d);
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
  // a signed-out phone gets no more notifications
  try{await Promise.race([pushDrop(),new Promise(r=>setTimeout(r,4000))])}catch(e){console.error(e)}
  stopSync();
  try{await terminate(db);await clearIndexedDbPersistence(db)}catch(e){}
  localStorage.removeItem(SEEN);
  try{await signOut(auth)}catch(e){}
  location.reload();
}

/* ---------- lookups & billing helpers ---------- */
const memberById=id=>state.members.find(m=>m.id===id);
const planById=id=>state.plans.find(p=>p.id===id);
const planOf=m=>planById(m.planId)||state.plans[0];
const planIdOr=id=>planById(id)?id:state.plans[0].id;
// Payments before PAY_CUT aren't kept live. They load read-only: one member's when their page asks,
// or all of them for reports, downloads and backups. They are never part of state.payments, so save() never touches them.
let PAY_CUT=addMonth(thisMonth,-6)+'-01';
const older={all:null,mine:new Map()};
const rowsOf=s=>s.docs.map(x=>({id:x.id,...x.data()}));
const olderKnown=id=>!!older.all||older.mine.has(id);
const olderOf=id=>older.all?older.all.filter(p=>p.memberId===id):older.mine.get(id)||[];
const paysOf=id=>[...state.payments.filter(p=>p.memberId===id),...olderOf(id)];
const allPays=()=>older.all?[...state.payments,...older.all]:state.payments;
const hasPlanPayment=id=>paysOf(id).some(p=>p.kind==='plan');
// A payment dated before PAY_CUT is written on its own and kept with the older ones: the live list would drop it.
function addPayment(p){
  if(p.date>=PAY_CUT){state.payments.push(p);return}
  const {id,...d}=clean(p),b=writeBatch(db);b.set(doc(db,...BASE,'payments',id),d);
  b.commit().catch(e=>{console.error(e);toast('Could not save the payment. Try again when online.')});
  if(older.all)older.all.push(p);else older.mine.set(p.memberId,[...olderOf(p.memberId),p]);
}
async function loadOlderFor(id){
  if(olderKnown(id)||!db)return;
  const s=await getDocs(query(collection(db,...BASE,'payments'),where('memberId','==',id)));
  older.mine.set(id,rowsOf(s).filter(p=>(p.date||'')<PAY_CUT));
}
async function loadOlder(){
  if(older.all||!db)return;
  older.all=rowsOf(await getDocs(query(collection(db,...BASE,'payments'),where('date','<',PAY_CUT))));
}
// Before a step that needs to know about every payment of a member (is this their first?), read the older ones once.
// Members who joined inside the window, or who already have a plan payment in it, need no read.
function withOlder(id,f){
  const m=memberById(id);
  if(!m||olderKnown(id)||hasPlanPayment(id)||(m.joined||'')>=PAY_CUT)return f();
  toast('Checking older payments…');
  loadOlderFor(id).then(f,e=>{console.error(e);toast('Couldn’t check older payments. Try again when online.')});
}
const PILL_CLASS={new:'none',active:'ok',soon:'up',today:'up',expired:'due'};
const statusChip=m=>{const s=statusOf(m.paidUntil,today);return `<span class="chip ${PILL_CLASS[s]}">${STATUS_LABEL[s]}</span>`};
// Nothing to collect yet: more than 3 days left on the membership.
const paidUp=m=>statusOf(m.paidUntil,today)==='active';
function statusText(m){
  const k=statusOf(m.paidUntil,today);
  if(k==='new')return 'No payment yet';
  const left=daysBetween(today,m.paidUntil);
  if(k==='expired')return plural(-left,'day')+' overdue';
  if(k==='today')return 'Ends today';
  return plural(left,'day')+' left';
}
// The weight plate: the ring is how much of the member's plan is left, the number is days left (or days overdue).
// The words beside it say the same, so it is hidden from screen readers.
function plate(m,big){
  const k=m.active?statusOf(m.paidUntil,today):'new', left=m.paidUntil?daysBetween(today,m.paidUntil):0;
  const share=k==='new'?0:Math.round(Math.min(1,Math.max(0,left/(planOf(m).days||30)))*1000)/10, text=!m.active?'–':k==='new'?'New':String(Math.abs(left));
  const unit=!big||k==='new'?'':`<em>${k==='today'?'ends today':(Math.abs(left)===1?'day ':'days ')+(left<0?'over':'left')}</em>`;
  return `<span class="plate ${PILL_CLASS[k]}${big?' big':''}${text.length>2?' long':''}" aria-hidden="true"><svg viewBox="0 0 56 56"><circle class="disc" cx="28" cy="28" r="26"/><circle class="rail" cx="28" cy="28" r="21"/>${share?`<circle class="left" cx="28" cy="28" r="21" pathLength="100" stroke-dasharray="${share} 100" transform="rotate(-90 28 28)"/>`:''}</svg><i>${text}</i>${unit}</span>`;
}
// The same status in coloured words.
const statusWords=m=>`<span class="chip ${PILL_CLASS[statusOf(m.paidUntil,today)]}">${statusText(m)}</span>`;
const fill=(tpl,vals)=>tpl.replace(/\{(\w+)\}/g,(x,k)=>vals[k]??x);
const fillMsg=m=>fill(state.waTemplate||DEFAULT_MSG,{name:m.name,id:m.memberNo?String(m.memberNo):'—',amount:rupee(planOf(m).price),expiry:fmtDate(m.paidUntil)||'—'});
const fillReceipt=(m,p)=>fill(state.receiptTemplate||DEFAULT_RECEIPT,{name:m.name,id:m.memberNo?String(m.memberNo):'—',amount:rupee(p.amount),date:fmtDate(p.date),mode:p.mode,expiry:fmtDate(p.coverEnd||m.paidUntil)||'—',plan:(planById(p.planId)||{}).name||''});
const fillMkt=e=>fill(state.marketingTemplate||DEFAULT_MKT,{name:e.name});
const fillAbsent=(m,days)=>fill(state.absentTemplate||DEFAULT_ABSENT,{name:m.name,id:m.memberNo?String(m.memberNo):'—',days});
const waLink=(m,text)=>'https://wa.me/'+waNumber(m.phone)+'?text='+encodeURIComponent(text);
const sendReceipt=(m,p)=>{if(waNumber(m.phone))window.open(waLink(m,fillReceipt(m,p)),'_blank')};
const welcomeMsg=m=>`Hi ${m.name}, welcome to Kratos Gym! Your member ID is ${m.memberNo}. Use it to check in when you come to train.`;
const sampleMember=()=>state.members.find(m=>m.active&&m.paidUntil)||{name:'Arjun',memberNo:12,planId:state.plans[0].id,paidUntil:addDays(today,3)};
// The three to-collect lists (active members only), most urgent first inside each list
function collectLists(){
  const act=state.members.filter(m=>m.active), k=m=>statusOf(m.paidUntil,today), byDate=(a,b)=>a.paidUntil.localeCompare(b.paidUntil)||byName(a,b);
  return {
    soon:act.filter(m=>k(m)==='soon').sort(byDate),
    today:act.filter(m=>k(m)==='today').sort(byName),
    expired:act.filter(m=>k(m)==='expired').sort((a,b)=>b.paidUntil.localeCompare(a.paidUntil)||byName(a,b)),
    fresh:act.filter(m=>k(m)==='new').sort(byName),
  };
}

/* ---------- UI bits ---------- */
let toastT;
// An open modal dialog hides and silences everything outside it, so while one is open the toast moves
// inside it. It is a popover, so it stays in the viewport's corner above the dialog wherever it sits.
let toastEl;
// A delete happens on screen at once and only reaches the cloud when its Undo runs out (UNDO_MS), so Undo puts it back where it was.
const UNDO_MS=5000;
let undoJob=null, undoT=0;
function finishUndo(){clearTimeout(undoT);const j=undoJob;undoJob=null;if(j&&j.commit)j.commit()}
function withUndo(msg,restore,commit){finishUndo();undoJob={restore,commit};toast(msg,UNDO_MS,true);undoT=setTimeout(finishUndo,UNDO_MS)}
addEventListener('pagehide',finishUndo);
function toast(msg,ms=2400,undo=false){const t=toastEl=toastEl||document.getElementById('toast'),host=dlg.open?dlg:document.body;
  if(!undo&&undoJob)finishUndo();
  if(!t.dataset.wired){t.dataset.wired='1';
    // hovering or focusing the toast holds it (and its Undo) on screen; leaving starts the time again
    const hold=()=>{clearTimeout(toastT);clearTimeout(undoT)};
    const resume=()=>{if(!t.classList.contains('show'))return;clearTimeout(toastT);toastT=setTimeout(()=>t.classList.remove('show'),t.dataset.ms);if(undoJob){clearTimeout(undoT);undoT=setTimeout(finishUndo,UNDO_MS)}};
    t.addEventListener('pointerenter',hold);t.addEventListener('focusin',hold);t.addEventListener('pointerleave',resume);t.addEventListener('focusout',resume)}
  if(t.parentNode!==host)host.append(t);
  if(t.showPopover&&!t.matches(':popover-open'))t.showPopover();
  if(undo){t.replaceChildren(Object.assign(document.createElement('span'),{textContent:msg}),Object.assign(document.createElement('button'),{type:'button',className:'toast-undo',textContent:'Undo'}));t.lastChild.dataset.act='undo'}
  else t.textContent=msg;
  t.dataset.ms=ms;t.classList.add('show');clearTimeout(toastT);toastT=setTimeout(()=>t.classList.remove('show'),ms)}
const empty=(title,text,action)=>`<div class="empty"><h3>${title}</h3>${text?`<p>${text}</p>`:''}${action||''}</div>`;
function backupBanner(){
  if(!state.members.length)return'';
  const lb=state.lastBackup, days=lb?Math.floor((Date.now()-new Date(lb))/864e5):null;
  if(lb&&days<30)return'';
  return `<div class="banner"><span class="grow">${lb?`Last backup ${days} days ago.`:'No backup file yet.'}</span><button class="btn sm" data-act="backup">Back up now</button></div>`;
}
const monthInput=id=>`<label class="field month"><span>Month</span><input type="month" id="${id}" value="${ui.month}" max="${addMonth(thisMonth,1)}"></label>`;
const demoLink=()=>IS_PROD?'':'<p class="hint" style="margin-top:14px"><a href="#" data-act="demo">Load sample data</a></p>';

/* ---------- Home: join requests, who is in today, payments to collect ---------- */
// Age, gender and terms on a join request card, from the form the person filled in.
function reqFacts(r){const g=GENDER_LABEL[r.gender],a=r.age?(g?`${g}, age ${r.age}`:`Age ${r.age}`):g;
  const t=[a,r.terms?'Terms accepted':''].filter(Boolean).join('. ');return t?`<small>${esc(t)}</small>`:''}
function joinRequestsHtml(){
  if(!joinReqs.length)return'';
  const same=r=>{const n=waNumber(r.phone);return n&&state.members.find(m=>m.active&&waNumber(m.phone)===n)};
  const when=r=>r.at?new Date(r.at).toLocaleString('en-IN',{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'}):'';
  return `<h2 class="sect" id="l-join">Join requests <span class="n">(${joinReqs.length})</span></h2><div class="list">${joinReqs.map(r=>{const m=same(r);
    return `<div class="item"><span class="grow"><b>${esc(r.name||'No name')}</b><small>${esc(r.phone)}${when(r)?', sent '+when(r):''}</small><small>${esc(planById(r.planId)?.name||'No plan chosen')}</small>${reqFacts(r)}${m?`<small class="warnt">Same phone as ${esc(m.name)}</small>`:''}</span>
      <span class="actions"><button class="btn sm ghost" data-act="jr-delete" data-id="${esc(r.id)}" aria-label="Delete request from ${esc(r.name||'No name')}">Delete</button><button class="btn sm" data-act="jr-enquiry" data-id="${esc(r.id)}" aria-label="Move ${esc(r.name||'No name')} to enquiries">Enquiry</button><button class="btn primary sm" data-act="jr-approve" data-id="${esc(r.id)}" aria-label="Approve ${esc(r.name||'No name')}">Approve</button></span></div>`}).join('')}</div>`;
}
/* ---------- Enquiries ---------- */
const enqPlan=e=>planById(e.planId)?.name||'Not sure about the plan';
function enqBar(){
  const sel=[...ui.enqSel].filter(id=>state.enquiries.some(e=>e.id===id)), q=marketingQueue(state.enquiries,sel), nop=sel.length-q.length;
  const all=state.enquiries.length&&sel.length===state.enquiries.length;
  return `<div class="enqbar" id="enq-bar"><label class="tickl"><input type="checkbox" class="tick" data-act="enq-all"${all?' checked':''}> Select all</label>
    <button class="btn primary" data-act="enq-send">Send message (${q.length})</button>${nop?`<span class="hint">${nop} without a phone</span>`:''}</div>`;
}
function viewEnquiries(){
  if(!state.enquiries.length)return empty('No enquiries yet','Tap Enquiry on a join request to add one.');
  const list=[...state.enquiries].sort((a,b)=>(b.received||'').localeCompare(a.received||'')||byName(a,b));
  return `<h2 class="sect">Enquiries <span class="n">(${list.length})</span></h2>${enqBar()}<p class="sr" id="enq-live" aria-live="polite"></p><div class="list" id="enq-list">${list.map(e=>`<div class="item">
    <label class="tickhit"><input type="checkbox" class="tick" data-act="enq-toggle" data-id="${esc(e.id)}" aria-label="Select ${esc(e.name||'No name')}"${ui.enqSel.has(e.id)?' checked':''}></label>
    <span class="grow"><b>${esc(e.name||'No name')}</b><small>${esc(e.phone||'No phone')}, ${esc(enqPlan(e))}</small><small>Asked ${fmtDate(e.received)}</small>${e.lastMessaged?`<span class="chip ok">Messaged ${fmtDay(e.lastMessaged)}</span>`:'<span class="chip up">Not messaged yet</span>'}</span>
    <span class="actions"><button class="btn sm ghost" data-act="enq-delete" data-id="${esc(e.id)}" aria-label="Delete enquiry from ${esc(e.name||'No name')}">Delete</button><button class="btn primary sm" data-act="enq-member" data-id="${esc(e.id)}" aria-label="Make ${esc(e.name||'No name')} a member">Make member</button></span></div>`).join('')}</div>`;
}
const refreshEnqBar=()=>{const b=document.getElementById('enq-bar');if(b)b.outerHTML=enqBar();const l=document.getElementById('enq-live');if(l)l.textContent=ui.enqSel.size+' selected'};
const QR={
  join:{key:'joinKey',page:'join.html',title:'Join QR code',hint:'Requests appear on Home.',print:['Join Kratos Gym','Scan with your phone camera and send your name and number.']},
  checkin:{key:'checkinKey',page:'checkin.html',title:'Attendance QR code',hint:'Put it at the door. Members scan it to check in and out.',print:['Check in and out','Scan with your phone camera when you come in and when you leave.']}};
let qrKind='join';
const qrUrl=()=>new URL(QR[qrKind].page+'?k='+encodeURIComponent(state[QR[qrKind].key]||''),location.href).href;
function qrDialog(kind=qrKind){
  qrKind=kind;const q=QR[kind];
  if(!state[q.key]){state[q.key]=randomKey(24);save()}
  const url=qrUrl();
  openDlg(`<h2>${q.title}</h2>
    <p class="hint">${q.hint}</p>
    <div class="qr">${qrSvg(url,6)}</div>
    <p class="qr-url" id="qr-link">${esc(url)}</p>
    <div class="qr-acts"><button type="button" class="btn" data-act="qr-copy">Copy link</button><button type="button" class="btn" data-act="qr-print">Print</button></div>
    ${kind==='checkin'?`<p class="qr-desk">For a shared phone at the desk. <button type="button" class="link u" data-act="qr-desk">Copy desk link</button></p>`:''}
    <p class="qr-foot"><button type="button" class="link u" data-act="qr-new">Make a new code</button></p>`,()=>false,true);
  dlg.querySelector('[data-act=qr-copy]').focus();
}
// Who Send reminders goes to: people who stopped coming are left alone.
function toRemind(){const L=collectLists();return [...L.today,...L.soon,...L.expired].filter(m=>waNumber(m.phone)&&absence(m)!=='gone')}
function viewCollect(){
  if(!state.members.length)return joinRequestsHtml()+empty('Add your first member','',`<button class="btn primary" data-act="member-new">Add a member</button>${scanOn()?SCAN_BTN.replace('data-act="scan"','data-act="scan-new"'):''}${demoLink()}`);
  const L=collectLists(), dueList=[...L.today,...L.soon,...L.expired], stopped=dueList.filter(m=>absence(m)==='gone').length, queue=toRemind(), noPhone=dueList.length-stopped-queue.length;
  const due=dueList.reduce((t,m)=>t+Number(planOf(m).price||0),0);
  const inc=received(thisMonth).total;
  let h=backupBanner()+joinRequestsHtml()+inTodayRow()+`<h2 class="sect">To collect</h2>${due?`<p class="owed"><b data-n="${due}">${rupee(due)}</b></p>`:''}
    <div class="meter" aria-hidden="true"><i style="width:${inc+due?(inc/(inc+due)*100).toFixed(1):0}%"></i></div><p class="hint got">${rupee(inc)} received in ${monthLabel(thisMonth).split(' ')[0]}</p>`;
  if(queue.length)h+=`<div class="rowline" style="margin:0 2px 6px"><button class="btn primary" data-act="remind-all">Send reminders (${queue.length})</button>${noPhone||stopped?`<span class="hint" style="margin:0">${[noPhone&&`${noPhone} without a phone`,stopped&&`${stopped} stopped coming`].filter(Boolean).join(', ')}</span>`:''}</div>`;
  else if(dueList.length)h+=`<p class="hint" style="margin:0 2px 6px">${stopped?'No one to remind.':'No phone numbers to remind.'}</p>`;
  else h+='<p class="hint" style="text-align:center;margin:8px 0">All paid up.</p>';
  const row=m=>{const p=planOf(m),ph=waNumber(m.phone);
    return `<div class="item" data-key="${esc(m.id)}">${plate(m)}<span class="grow"><button class="link name" data-act="open-member" data-id="${esc(m.id)}">${esc(m.name)}</button><small>${esc(p.name)}, ${rupee(p.price)}</small>${statusWords(m)}</span>
      <span class="actions">${ph?`<button class="btn sm text" data-act="remind" data-id="${esc(m.id)}" aria-label="Remind ${esc(m.name)}">Remind</button>`:'<span class="hint" style="margin:0">No phone</span>'}<button class="btn line sm" data-act="pay" data-id="${esc(m.id)}" aria-label="Take payment, ${esc(m.name)}">Pay</button></span></div>`};
  const sect=(id,t,a)=>a.length?`<h2 class="sect" id="${id}">${t} <span class="n">(${a.length})</span></h2><div class="list">${a.map(row).join('')}</div>`:'';
  return h+sect('l-soon','Expires soon',L.soon)+sect('l-today','Expires today',L.today)+sect('l-expired','Expired',L.expired)+sect('l-new','Not paid yet',L.fresh)
    +`<button class="item compact reports-row" style="margin-top:16px" data-act="tab" data-id="reports"><span class="grow"><b>Reports &amp; income</b><small>Income by month, Excel downloads</small></span><span class="chev" aria-hidden="true">›</span></button>`;
}

/* ---------- Check-in ---------- */
const timeOf=ms=>new Date(ms).toLocaleTimeString('en-IN',{hour:'numeric',minute:'2-digit'});
const dayLabel=ms=>{const d=dayOf(ms);return d===today?'Today':d===addDays(today,-1)?'Yesterday':fmtDay(d)};
// Shown once check-in is set up (a code exists) or anyone has checked in.
function inTodayRow(){
  if(!state.checkinKey&&!visits.length)return '';
  const n=todayVisits(visits,state.members,today).length;
  return `<button class="item compact intoday" data-act="in-today"><span class="grow"><b>In today: ${n}</b>${n?'':'<small>No one yet</small>'}</span><span class="chev" aria-hidden="true">›</span></button>`;
}
// "1 h 20 min", "45 min"
const stayed=ms=>{const m=Math.max(0,Math.round(ms/6e4)),h=Math.floor(m/60);return h?`${h} h ${m%60} min`:`${m} min`};
const leftText=v=>v.out?`Left ${timeOf(v.out)}, stayed ${stayed(v.out-v.at)}`:'';
const visitWho=v=>v.member?`#${v.member.memberNo} ${v.member.name}`:v.no?`#${v.no}`:'';
// One line for the person, one for the visit. The status shows only when there is something to collect.
function visitRow(v){
  const m=v.member,who=m?m.name:v.no?`#${v.no}, not a member`:'Not a member';
  return `<li><span class="grow"><b>${esc(who)}</b><small>${m?`#${m.memberNo}, `:!v.no&&v.phone?esc(fmtPhone(v.phone))+', ':''}<time>${timeOf(v.at)}</time>${v.how==='desk'?', at the desk':''}</small>${v.out?`<small>${leftText(v)}</small>`:''}${m&&m.active&&!paidUp(m)?statusChip(m):''}</span>
    <button type="button" class="dlg-x vdel" data-act="visit-del" data-id="${esc(v.id)}" aria-label="Remove ${esc(who)}, ${timeOf(v.at)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/></svg></button></li>`;
}
function showDay(d){
  if(!isRealDate(d)||d>today)return;
  if(d<histFrom()){toast(`Check-ins go back ${HIST} days`);return}
  if(d===today)inTodayDlg();else if(dayView&&dayView.d===d&&!dayView.err)inTodayDlg(d);else{dayView={d,list:null,err:false};inTodayDlg(d);dayVisits(d)}
}
function inTodayDlg(d=today){
  const live=d===today, dv=!live&&dayView&&dayView.d===d?dayView:null;
  const list=live?todayVisits(visits,state.members,today):dv&&dv.list?todayVisits(dv.list,state.members,d):null, inNow=live?list.filter(v=>!v.out).length:0;
  const body=!live&&dv&&dv.err?'<p class="hint">Couldn’t load that day. Check the connection and pick it again.</p>'
    :!list?'<p class="hint">Loading…</p>'
    :list.length?`<p class="hint vsum">${plural(list.length,'person','people')}${live?`, ${inNow} in now`:''}</p><ul class="vlist">${list.map(visitRow).join('')}</ul>`
    :`<p class="hint">${live?'No one yet today.':'No check-ins that day.'}</p>`;
  const had=dlg.open&&document.activeElement?.dataset.act==='v-step'?document.activeElement.dataset.id:'';   // the arrow in use keeps the focus when the day loads
  const step=(n,label,path,off)=>`<button type="button" class="dlg-x" data-act="v-step" data-id="${n}" aria-label="${label}"${off?' disabled':n<0?' autofocus':''}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg></button>`;
  openDlg(`<h2>${live?'In today':'Check-ins, '+esc(fmtDay(d))}</h2>
    <div class="vday">${step(-1,'Day before','M15 5l-7 7 7 7',d<=histFrom())}<input type="date" id="v-day" aria-label="Day" value="${d}" min="${histFrom()}" max="${today}">${step(1,'Day after','M9 5l7 7-7 7',live)}</div>${body}`,()=>false,true);
  if(had)(dlg.querySelector(`[data-act=v-step][data-id="${had}"]:not(:disabled)`)||dlg.querySelector('[data-act=v-step]:not(:disabled)'))?.focus();
}
// A desk check-in counts toward the member's visit goal, like a scan at the door (the owner writes it, without the key).
async function deskGoal(no){
  const g=goalOf(state.visitGoal),ck=state.checkinKey;if(!g||!ck||!db)return;
  try{const ref=doc(db,...BASE,'stats',await greetId(ck,no)),snap=await getDoc(ref),old=snap.exists()?snap.data():null;
    if(old&&old.key){delete old.key}
    const step=nextStats(old,today,no,g);if(!step)return;
    const b=writeBatch(db);b.set(ref,step.stats);await b.commit();
    if(hist.id&&memberById(hist.id)&&memberNoOf(memberById(hist.id).memberNo)===no){hist.stats=step.stats;softRender()}
  }catch(e){console.error(e)}
}
// After a new check-in code, goal progress moves to ids made from the new code (the ids are hashes of the code).
async function moveStats(oldKey,newKey){
  if(!db||!oldKey)return;
  try{const snap=await getDocs(collection(db,...BASE,'stats')),b=writeBatch(db);let n=0;
    for(const x of snap.docs){const d=x.data(),no=memberNoOf(d.no);if(!no)continue;
      if(x.id!==await greetId(oldKey,no))continue;
      const {key,...rest}=d;b.set(doc(db,...BASE,'stats',await greetId(newKey,no)),rest);b.delete(doc(db,...BASE,'stats',x.id));n++}
    if(n)await b.commit();
  }catch(e){console.error(e)}
}
// The member's goal progress on their page, once the visits are loaded.
function goalLine(st){
  const g=goalOf(state.visitGoal);if(!g||st===undefined)return '';
  const p=progress(st,today,g),sk=streakText(p.streak,p.per);
  return `<p class="goalline"><b>${esc(progressText(p))}</b>${sk?`, ${esc(sk)}`:''}${p.total?`. ${plural(p.total,'visit')} since goals started.`:''}</p>`;
}
// today's live visits (desk check-ins show at once) plus the history read on the member page
function visitsOf(m){const h=hist.id===m.id?hist:{}, seen=new Set();return [...memberVisits(visits,m),...memberVisits(h.list||[],m)].filter(v=>!seen.has(v.id)&&seen.add(v.id)).sort((a,b)=>b.at-a.at)}
function visitsCard(m){
  const h=hist.id===m.id?hist:{}, list=visitsOf(m);
  const rows=list.length?`<ul class="vlist">${list.map(v=>`<li><span class="grow"><b>${dayLabel(v.at)}</b>${v.out?`<small>${leftText(v)}</small>`:''}</span><time class="vt">${timeOf(v.at)}${v.how==='desk'?', at the desk':''}</time></li>`).join('')}</ul>`:'';
  const more=!db?'':h.err?'<p class="hint">Couldn’t load visits. Check the connection.</p><button class="btn sm ghost" data-act="hist-load" data-id="'+esc(m.id)+'">Try again</button>'
    :h.list?(list.length?`<p class="hint">Last ${HIST} days, ${plural(list.length,'visit')}.</p>`:`<p class="hint">No visits in the last ${HIST} days.</p>`)
    :h.id?'<p class="hint">Loading visits…</p>':`<button class="btn sm ghost" data-act="hist-load" data-id="${esc(m.id)}">Show check-ins, last ${HIST} days</button>`;
  return `<div class="card" id="visits"><h2>Visits</h2>${absence(m)?`<p class="hint">${cameText(m)}.</p>`:''}${goalLine(h.stats)}${rows}${more}</div>`;
}

/* ---------- Members ---------- */
// The two away filters show once check-in is set up; without check-ins nobody can be told apart.
const AWAY=['absent','gone'];
const filters=()=>state.checkinKey?[...STATUS_FILTERS,...AWAY]:STATUS_FILTERS;
const awayList=(members,k)=>members.filter(m=>absence(m)===k).sort((a,b)=>daysAway(a)-daysAway(b)||byName(a,b));
function viewMembers(){
  let h=`<div class="bar"><input class="grow" id="s-search" type="search" value="${esc(ui.search)}" placeholder="Name, phone or ID" aria-label="Search members" style="flex:1 1 180px">
    <button class="btn primary" data-act="member-new">+ Add member</button></div>`;
  const cur=state.members.filter(m=>m.active);
  if(cur.length){
    h+=`<p class="sub" style="margin:2px 2px 10px"><b style="color:var(--ink)">${plural(cur.length,'member')}</b></p>`;
    const c=statusCounts(cur,today);
    if(seenReady())AWAY.forEach(k=>c[k]=cur.filter(m=>absence(m)===k).length);
    h+=`<div class="chips" role="group" aria-label="Show members by status">${filters().map(k=>`<button type="button" class="fchip" data-act="status" data-id="${k}" aria-pressed="${ui.status===k}">${CHIP_LABEL[k]} <span class="n">${c[k]??''}</span></button>`).join('')}</div>`;
  }
  return h+`<div id="s-list">${memberListHtml()}</div>`;
}
function memberListHtml(){
  const q=ui.search.toLowerCase().trim(), arch=state.members.filter(m=>!m.active).length;
  const found=state.members.filter(m=>(ui.showArchived||m.active)&&(!q||m.name.toLowerCase().includes(q)||(m.phone||'').includes(q)||(memberNoOf(q)&&m.memberNo===memberNoOf(q))));
  // a status chip shows current members only, in the order that chip needs (see filterByStatus)
  const away=AWAY.includes(ui.status);
  if(away&&!seenReady())return seenErr?empty('Couldn’t load check-ins','Connect to the internet and try again.','<button class="btn" data-act="seen-load">Try again</button>'):'<p class="hint">Loading check-ins…</p>';
  const list=away?awayList(found,ui.status):ui.status==='all'?found.sort(byName):filterByStatus(found.filter(m=>m.active),ui.status,today);
  let h='';
  if(ui.status==='absent'&&!q&&list.length){const n=list.filter(m=>waNumber(m.phone)).length,no=list.length-n;
    h+=`<div class="rowline" style="margin:0 2px 12px">${n?`<button class="btn primary" data-act="absent-all">Send messages (${n})</button>`:''}${no?`<span class="hint" style="margin:0">${no} without a phone</span>`:''}</div>`}
  if(!list.length&&ui.status!=='all'&&!q)h+=empty('No one here',EMPTY_STATUS[ui.status],'<button class="btn" data-act="status" data-id="all">Show all members</button>');
  else if(!list.length)h+=empty(q?'No matches':'No members yet',q?`No member name, phone or ID matches “${esc(q)}”.`:'Add your members and choose their plan.',q?'<button class="btn" data-act="search-clear">Clear search</button>':demoLink());
  else h+='<div class="list">'+list.map(m=>`<button class="item" data-act="open-member" data-id="${esc(m.id)}">${plate(m)}<span class="grow"><b>${esc(m.name)}</b>${m.active?'':' <span class="pill">left</span>'}<small>${m.memberNo?`#${m.memberNo}, `:''}${away?cameText(m).replace('Last','last'):esc(planOf(m).name)}</small>${m.active?statusWords(m):''}</span><span class="chev" aria-hidden="true">›</span></button>`).join('')+'</div>';
  if(arch&&ui.status==='all')h+=`<p style="text-align:center;margin-top:16px"><button class="link u" data-act="toggle-arch">${ui.showArchived?'Hide':'Show'} past members (${arch})</button></p>`;
  return h;
}
// Details on the member page, as labelled rows: only what is filled in, plus whether the terms were accepted.
function detailsCard(m){
  const g=GENDER_LABEL[m.gender], rows=[['Joined',fmtDate(m.joined)||'—'],['Phone',m.phone],['Second phone',m.phone2&&fmtPhone(m.phone2)],['Notes',m.notes],['Admission no.',m.admissionNo],
    ['Age',m.age&&`${m.age}${g?', '+g.toLowerCase():''}`],['Gender',!m.age&&g],['Address',m.address],['Guardian',[m.guardianName,m.guardianPhone&&fmtPhone(m.guardianPhone)].filter(Boolean).join(', ')],
    ['Experience',m.experience],['Goal',m.goal],['Health',m.health],['Terms',m.termsAt?`Accepted ${fmtDate(m.termsAt)} (${m.termsHow==='online'?'join page':'paper'})`:'Not recorded']].filter(r=>r[1]);
  // a long health note shows 3 lines and Show all; unclampFacts drops the button when it all fits
  return `<div class="card" id="details"><h2>Details</h2><dl class="dets">${rows.map(([k,v])=>`<div><dt>${k}</dt><dd>${k==='Health'?`<span class="clamp">${esc(v)}</span><button type="button" class="link u" data-act="facts-more">Show all</button>`:esc(v)}</dd></div>`).join('')}</dl></div>`;
}
const olderBtn=m=>olderKnown(m.id)||(m.joined||'')>=PAY_CUT?'':`<button class="btn sm ghost older" data-act="older-member" data-id="${esc(m.id)}">Show payments before ${esc(monthLabel(PAY_CUT.slice(0,7)))}</button>`;
const unclampFacts=()=>document.querySelectorAll('.dets .clamp').forEach(l=>{if(l.scrollHeight<=l.clientHeight+1){l.classList.remove('clamp');l.nextElementSibling.remove()}});
const icon=d=>`<i><svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg></i>`;
const ICON={remind:icon('<path d="M4 20l1.4-4A8 8 0 1 1 8.600 19z"/>'),absent:icon('<circle cx="12" cy="12" r="8.500"/><path d="M12 7.500V12l3 2"/>'),
  call:icon('<path d="M6 3h3l1.500 5-2 1.500a11 11 0 0 0 6 6l1.500-2 5 1.500v3a2 2 0 0 1-2 2A16 16 0 0 1 4 5a2 2 0 0 1 2-2z"/>'),check:icon('<path d="M5 12.500l4.500 4.500L19 7.500"/>')};
// What can be done with one payment: Receipt when there is a WhatsApp number, Undo when it is the latest.
const payActs=(x,m)=>[x.kind==='plan'&&waNumber(m.phone)&&'receipt',canUndo(state.payments,x.id)&&'pay-undo'].filter(Boolean);
function viewMember(){
  const m=memberById(ui.member);
  if(!m)return'';
  const p=planOf(m), ph=waNumber(m.phone), gone=absence(m);
  const pays=paysOf(m.id).sort((a,b)=>(b.date||'').localeCompare(a.date||'')||(b.kind==='plan')-(a.kind==='plan'));
  const payRow=x=>{const pl=planById(x.planId);
    return `<div class="item compact"><span class="grow"><b>${fmtDate(x.date)}</b><small>${x.kind==='join'?'Joining fee':`${esc(pl?pl.name:'Membership')}, until ${fmtDate(x.coverEnd)}`}</small></span><small class="mode">${esc(x.mode)}</small><b class="amt">${rupee(x.amount)}</b>${payActs(x,m).length?`<button class="btn sm text dots" data-act="pay-menu" data-id="${esc(x.id)}" aria-label="More for the payment of ${fmtDate(x.date)}">⋮</button>`:'<span class="dots"></span>'}</div>`};
  const no=memberNoOf(m.memberNo), st=PILL_CLASS[statusOf(m.paidUntil,today)], id=esc(m.id);
  const act=(a,name,label)=>`<button data-act="${a}" data-id="${id}">${ICON[name]}${label}</button>`;
  const acts=(ph?act('remind','remind','Remind'):'')+(ph&&gone==='absent'?act('absent-msg','absent','Absent'):'')+(ph?`<a href="tel:+${ph}">${ICON.call}Call</a>`:'')
    +(!no?'':visitsOf(m).some(v=>dayOf(v.at)===today)?`<span class="okt">${ICON.check}In today</span>`:act('mark-in','check','Check in'));
  return `<div class="toprow">${backBtn()}<button class="btn sm text" data-act="member-edit" data-id="${id}">Edit</button></div>
    <div class="hero">${plate(m,true)}<h2 class="pname">${esc(m.name)}${m.active?'':' <span class="pill">left</span>'}</h2>
      <p class="until">${m.paidUntil?`${m.active?`<span class="sr">${statusText(m)}.</span> `:''}${paidUp(m)?'<span class="okt" aria-hidden="true">✓ </span>':''}Paid until <b class="${m.active?st:''}">${fmtDate(m.paidUntil)}</b>`:'No payment yet'}</p>
      <p>${esc(p.name)} ${rupee(p.price)}${m.memberNo?`, ID ${m.memberNo}`:''}</p></div>
    <button class="btn${paidUp(m)?'':' primary'} wide" data-act="pay" data-id="${id}">${paidUp(m)?'Pay in advance':'Take payment'}</button>
    ${acts?`<div class="acts">${acts}</div>`:''}
    <div class="card" id="payments"><h2>Payments</h2>${pays.length?'<div class="list">'+pays.map(payRow).join('')+'</div>':`<p class="hint">${olderKnown(m.id)||(m.joined||'')>=PAY_CUT?'No payments yet.':'No payments in the last 6 months.'}</p>`}${olderBtn(m)}</div>${visitsCard(m)}${detailsCard(m)}`;
}

/* ---------- Reports ---------- */
// money actually received (by payment date)
const received=mon=>{const ps=allPays().filter(p=>(p.date||'').slice(0,7)===mon),by={};let total=0,join=0;ps.forEach(p=>{const a=Number(p.amount)||0;total+=a;if(p.kind==='join')join+=a;by[p.mode||'Other']=(by[p.mode||'Other']||0)+a});return{total,join,by,n:ps.length}};
const fyStart=m=>{const y=+m.slice(0,4),mo=+m.slice(5,7);return (mo>=4?y:y-1)+'-04'};
function viewReports(){
  const m=ui.month, inc=received(m), fs=fyStart(m), fe=addMonth(fs,11);
  const cutM=PAY_CUT.slice(0,7), partial=!older.all&&(fs<cutM||m<cutM||addMonth(m,-11)<cutM);
  const fyTotal=allPays().reduce((t,p)=>{const pm=(p.date||'').slice(0,7);return pm>=fs&&pm<=fe?t+(Number(p.amount)||0):t},0);
  const last12=[...Array(12)].map((_,i)=>addMonth(m,i-11)).map(x=>[x,received(x).total]), mx=Math.max(1,...last12.map(x=>x[1]));
  return `${backBtn()}
    <div class="bar">${monthInput('r-month')}</div>
    ${partial?`<div class="card note"><p class="hint" style="margin:0 0 10px">Showing payments from ${esc(monthLabel(cutM))} on. Older ones load only when you ask, which keeps the app inside the free plan.</p><button class="btn sm" data-act="older-all">Load older payments</button></div>`:''}
    <div class="card"><h2>Money received</h2>
      <div class="stats" style="margin-bottom:6px"><div class="stat ok"><small>${monthLabel(m)}</small><b>${rupee(inc.total)}</b><small>${plural(inc.n,'payment')}${inc.join?', joining fees '+rupee(inc.join):''}${Object.keys(inc.by).length?', '+Object.entries(inc.by).map(([k,v])=>`${esc(k)} ${rupee(v)}`).join(', '):''}</small></div>
      <div class="stat"><small>Financial year ${fs.slice(0,4)}–${String(+fs.slice(0,4)+1).slice(2)}</small><b>${rupee(fyTotal)}</b><small>Apr – Mar</small></div></div>
      <h3 class="chart-t">Received per month, last 12 months</h3>
      <div class="bars" aria-hidden="true">${last12.map(([x,v])=>`<div class="barc${x===m?' cur':''}${!older.all&&x<cutM?' na':''}" title="${monthLabel(x)}: ${!older.all&&x<cutM?'not loaded':rupee(v)}"><span class="bv">${x===m&&v?rupee(v):''}</span><div class="ibar" style="--h:${(v/mx).toFixed(3)}"></div><small>${shortMonth(x).slice(0,3)}</small></div>`).join('')}</div>
      <table class="sr"><caption>Received per month</caption><tr><th scope="col">Month</th><th scope="col">Received</th></tr>${last12.map(([x,v])=>`<tr><td>${monthLabel(x)}</td><td>${rupee(v)}</td></tr>`).join('')}</table></div>
    <div class="card"><h2>Download for Excel</h2><div class="row"><button class="btn" data-act="csv-pay">All payments (CSV)</button><button class="btn ghost" data-act="csv-members">Members (CSV)</button></div></div>`;
}

/* ---------- Settings ---------- */
function viewSettings(){
  const s=sampleMember(), lb=state.lastBackup;
  return `<div class="card"><h2>Plans</h2><div class="list">${state.plans.map(p=>`<button class="item compact" data-act="plan-edit" data-id="${esc(p.id)}"><span class="grow"><b>${esc(p.name)}</b><small>${rupee(p.price)} for ${termLabel(p.days)}</small><small>${Number(p.joinFee)>0?'Joining fee '+rupee(p.joinFee):'No joining fee'}</small></span><span class="chev" aria-hidden="true">›</span></button>`).join('')}</div>
    <p class="hint" style="margin-top:10px">The joining fee is added to a member's first payment only.</p>
    <button class="btn primary" data-act="plan-new">+ Add plan</button></div>
  <div class="card"><h2>WhatsApp messages</h2>
    <div class="tpl"><label class="field" for="set-msg"><span>Renewal reminder</span></label>
    <textarea id="set-msg" rows="4">${esc(state.waTemplate)}</textarea>
    <p class="preview-label">Preview</p><div class="preview" id="msg-preview">${esc(fillMsg(s))}</div>
    <p class="hint">Keep <code>{name}</code> <code>{amount}</code> <code>{expiry}</code>. Add <code>{id}</code> for the member ID. They fill in automatically. <button class="link u" data-act="reset-msg">Reset</button></p></div>
    <div class="tpl"><label class="field" for="set-receipt"><span>Payment receipt</span></label>
    <textarea id="set-receipt" rows="4">${esc(state.receiptTemplate)}</textarea>
    <p class="preview-label">Preview</p><div class="preview" id="receipt-preview">${esc(fillReceipt(s,{amount:planOf(s).price,date:today,mode:'UPI',coverEnd:s.paidUntil,planId:planOf(s).id}))}</div>
    <p class="hint">Keep <code>{name}</code> <code>{amount}</code> <code>{date}</code> <code>{expiry}</code>. Add <code>{id}</code> for the member ID. They fill in automatically. <button class="link u" data-act="reset-receipt">Reset</button></p></div>
    <div class="tpl"><label class="field" for="set-mkt"><span>Message to enquiries</span></label>
    <textarea id="set-mkt" rows="4">${esc(state.marketingTemplate)}</textarea>
    <p class="preview-label">Preview</p><div class="preview" id="mkt-preview">${esc(fillMkt({name:'Asha'}))}</div>
    <p class="warn" id="mkt-warn"${state.marketingTemplate.includes('{name}')?' hidden':''}>This message has no <code>{name}</code>, so it won't greet people by name.</p>
    <p class="hint">Keep <code>{name}</code>. It fills in automatically. Send it from the Enquiries page. <button class="link u" data-act="reset-mkt">Reset</button></p></div>
    <div class="tpl"><label class="field" for="set-absent"><span>Message to absent members</span></label>
    <textarea id="set-absent" rows="4">${esc(state.absentTemplate)}</textarea>
    <p class="preview-label">Preview</p><div class="preview" id="absent-preview">${esc(fillAbsent(s,state.absence.absent+2))}</div>
    <p class="hint">Keep <code>{name}</code> <code>{days}</code>. Add <code>{id}</code> for the member ID. They fill in automatically. Send it from Members, Absent. <button class="link u" data-act="reset-absent">Reset</button></p></div></div>
  <button class="item" data-act="join-qr" style="margin-bottom:12px"><span class="grow"><b>Join QR code</b><small>New members scan it to send their details</small></span><span class="chev" aria-hidden="true">›</span></button>
  <button class="item" data-act="checkin-qr" style="margin-bottom:12px"><span class="grow"><b>Attendance QR code</b><small>Members scan it to check in and out</small></span><span class="chev" aria-hidden="true">›</span></button>
  <label class="field" style="margin:0 0 12px"><span>Seconds the welcome stays on a member's phone</span><input type="number" id="ck-screen" inputmode="numeric" min="10" max="60" value="${state.visitGoal.screen}"></label>
  <div class="card" id="away-card"><h2>Absent members</h2><p class="hint">Counted from the last check-in. People who stopped coming are left out of Send reminders.</p>
    <div class="row"><label class="field grow"><span>Absent after more than (days)</span><input type="number" id="away-absent" inputmode="numeric" min="2" max="30" value="${state.absence.absent}"></label>
    <label class="field grow"><span>Stopped coming from (days)</span><input type="number" id="away-gone" inputmode="numeric" min="${state.absence.absent+2}" max="45" value="${state.absence.gone}"></label></div></div>
  ${goalCard()}
  <button class="item compact reports-row" style="margin-bottom:16px" data-act="tab" data-id="reports"><span class="grow"><b>Reports &amp; income</b><small>Income by month, Excel downloads</small></span><span class="chev" aria-hidden="true">›</span></button>
  ${pushCard()}
  <div class="card"><h2>Backup</h2><p class="hint">Your data is safe in your account and on all your devices. A backup file is an extra copy, so download one now and then.</p>
    <div class="rowline"><button class="btn" data-act="backup">Download backup</button><span class="hint" style="margin:0">Last: ${lb?fmtDate(lb):'never'}</span></div></div>
  <div class="card"><h2>Account</h2><div class="rowline"><span class="grow" style="min-width:0;overflow-wrap:anywhere">${esc(user&&user.email||'')}${IS_PROD?'':` <span class="pill">${esc(ENV.name)}</span>`}</span><button class="btn sm" data-act="signout">Sign out</button></div>
    <p class="hint" style="margin:10px 0 0">${navigator.onLine?'Online. Changes sync to all your devices.':'Offline. Changes are saved and will sync when you reconnect.'}</p>
    <details class="adv"><summary>Advanced</summary>
      <p class="hint">${plural(state.members.length,'member')}, ${plural(state.payments.length,'payment')} since ${esc(monthLabel(PAY_CUT.slice(0,7)))}</p>
      <div class="row"><label class="btn sm">Restore from backup<input type="file" id="import-file" accept=".json,application/json" hidden></label>${state.members.length||IS_PROD?'':'<button class="btn sm" data-act="demo">Load sample data</button>'}<button class="btn sm danger" data-act="wipe">Erase all data</button></div>
      <p class="hint" style="margin-top:8px">Restoring a backup replaces everything on all devices.</p></details></div>`;
}

/* ---------- morning notification: one summary a day, on the phones that turn it on (tools/notify.mjs sends it) ---------- */
const PUSH='kratos-push';                                    // {id, day}: this phone's doc in devices, and when its token was last checked
const pushSaved=()=>{try{return JSON.parse(localStorage.getItem(PUSH))}catch(e){return null}};
const pushOk=()=>'serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window;
let pushBusy=false;
function pushCard(){
  const on=pushSaved()&&pushOk()&&Notification.permission==='granted';
  const why=!pushOk()?(/iPhone|iPad/.test(navigator.userAgent)?'On iPhone, add this app to your home screen first: Share, then Add to Home Screen.':'This browser can’t show notifications.')
    :Notification.permission==='denied'?'Notifications are blocked. Allow them for this app in your phone’s settings.':'';
  return `<div class="card" id="push-card"><h2>Morning notification</h2><p class="hint">Who expires today or soon, who expired yesterday, and join requests. Sent each morning to this phone.</p>
    ${why?`<p class="hint" style="margin:0"><b>${why}</b></p>`:`<button class="btn" data-act="${on?'push-off':'push-on'}"${pushBusy?' disabled':''}>${pushBusy?'One moment…':on?'Turn off':'Turn on'}</button>`}</div>`;
}
const deviceRef=id=>doc(db,...BASE,'devices',id);
// Store this phone's token, and drop the one it replaces.
async function pushStore(){
  const t=await (await import('./push.js')).token(fbApp),id=await keyHash(t),was=pushSaved();
  const b=writeBatch(db);b.set(deviceRef(id),{t});if(was&&was.id!==id)b.delete(deviceRef(was.id));await b.commit();
  localStorage.setItem(PUSH,JSON.stringify({id,day:today}));
}
async function pushDrop(){
  const was=pushSaved();if(!was)return;
  const b=writeBatch(db);b.delete(deviceRef(was.id));await b.commit();localStorage.removeItem(PUSH);
  await (await import('./push.js')).forget(fbApp).catch(e=>console.error(e));
}
async function pushDo(f,ok){
  if(pushBusy)return;if(!navigator.onLine){toast('Connect to the internet first.');return}
  pushBusy=true;render();
  try{await f();toast(ok)}catch(e){console.error(e);toast('Couldn’t change notifications. Try again.')}
  pushBusy=false;render();
}
// Tokens can change, so check once a day while the app is open.
function pushRefresh(){const p=pushSaved();if(p&&p.day!==today&&pushOk()&&Notification.permission==='granted'&&navigator.onLine)pushStore().catch(e=>console.error(e))}
if('serviceWorker' in navigator)navigator.serviceWorker.addEventListener('message',e=>{if(e.data&&e.data.open==='collect'&&!dlg.open)ACT.tab('collect')});

function goalCard(){
  const g=state.visitGoal,off=g.on?'':' disabled',hol=g.holidays.filter(d=>d>=today);
  return `<div class="card" id="goal-card"><h2>Visit goals</h2><p class="hint">When members check in, they see how close they are to their goal, their streak, and a medal at the visit counts you pick.</p>
    <label class="check"><input type="checkbox" id="goal-on"${g.on?' checked':''}> Show visit goals at check-in</label>
    <div class="bar" style="margin:10px 0 0"><label class="field grow"><span>Goal period</span><select id="goal-per"${off}>${Object.keys(PERIODS).map(k=>`<option value="${k}"${k===g.per?' selected':''}>${PERIOD_LABEL[k]}</option>`).join('')}</select></label>
    <label class="field grow"><span>Visits to reach it</span><input id="goal-n" type="number" inputmode="numeric" min="1" max="${PERIODS[g.per]}" value="${g.n}"${off}></label></div>
    <p class="hint" style="margin:0">Sundays are off, so a goal is at most 6 a week, 12 every 2 weeks or 24 a month. Changing the period starts everyone's count again. Total visits are kept.</p>
    <label class="check"><input type="checkbox" id="goal-grace"${g.grace?' checked':''}${off}> Keep a streak going after one missed ${g.per==='month'?'month':g.per==='fortnight'?'2 weeks':'week'}</label>
    <label class="check"><input type="checkbox" id="goal-confetti"${g.confetti?' checked':''}${off}> Confetti when a member wins</label>
    <fieldset class="miles"${off}><legend>Medals at these visit counts</legend><div class="chips">${MILESTONES.map(m=>`<label class="check mile"><input type="checkbox" id="goal-mile-${m}"${g.miles.includes(m)?' checked':''}> ${m}</label>`).join('')}</div></fieldset>
    <div class="holidays"><p class="label">Holidays</p><p class="hint" style="margin:0 0 8px">When there are holidays, the goal drops to the days you're open.</p>
    <div class="chips" id="hol-list">${hol.map(d=>`<span class="chip none">${esc(fmtDate(d))}<button type="button" class="x" data-act="hol-del" data-d="${d}" aria-label="Remove ${esc(fmtDate(d))}"${off}>×</button></span>`).join('')}</div>
    <div class="bar"><label class="field grow"><span>Closed on</span><input type="date" id="hol-date" min="${today}"${off}></label><button class="btn sm" data-act="hol-add"${off}>Add holiday</button></div></div></div>`;
}
/* ---------- liquid tab indicator ---------- */
const navEl=document.querySelector('nav'), pill=document.createElement('span');
pill.className='navpill';navEl.prepend(pill);
const reduceMotion=matchMedia('(prefers-reduced-motion: reduce)'), isPhone=matchMedia('(max-width:640px)');
let pillPos=null, pillTab=null, pillAnim=null;
const setPill=(x,w,extra='')=>{pill.style.transform=`translateX(${x}px)${extra}`;pill.style.width=w+'px'};
function placePill(animate){
  const btn=navEl.querySelector('button.on');if(!btn||navEl.hidden)return;
  const to={x:btn.offsetLeft,w:btn.offsetWidth};
  if(animate&&pillPos&&!reduceMotion.matches&&Math.abs(pillPos.x-to.x)>1){
    // Slide with transform only (no layout work per frame). A second tap mid-slide starts from where the line is now.
    const running=pillAnim&&pillAnim.playState==='running', m=running?new DOMMatrix(getComputedStyle(pill).transform):null;
    const x0=m?m.m41:pillPos.x, w0=(m?m.a:1)*(pill.offsetWidth||pillPos.w);
    if(pillAnim)pillAnim.cancel();
    setPill(to.x,to.w);pill.style.willChange='transform';
    pillAnim=pill.animate([{transform:`translateX(${x0}px) scaleX(${w0/to.w})`,transformOrigin:'0 50%'},{transform:`translateX(${to.x}px) scaleX(1)`,transformOrigin:'0 50%'}],
      {duration:200,easing:'cubic-bezier(.65,0,.35,1)'});
    pillAnim.onfinish=pillAnim.oncancel=()=>{pill.style.willChange=''};
  }else setPill(to.x,to.w);
  pillPos=to;
}
// drag along the bar to scrub between tabs (phone)
let drag=null, eatClick=false;
const nearestTab=x=>[...navEl.querySelectorAll('button[data-act=tab]')].reduce((a,b)=>Math.abs(b.offsetLeft+b.offsetWidth/2-x)<Math.abs(a.offsetLeft+a.offsetWidth/2-x)?b:a);
navEl.addEventListener('pointerdown',e=>{if(!isPhone.matches||!pillPos)return;drag={x0:e.clientX,id:e.pointerId,moved:false}});
navEl.addEventListener('pointermove',e=>{
  if(!drag||e.pointerId!==drag.id)return;
  if(!drag.moved&&Math.abs(e.clientX-drag.x0)<10)return;
  if(!drag.moved){drag.moved=true;navEl.setPointerCapture(e.pointerId);pill.classList.add('drag')}
  const x=e.clientX-navEl.getBoundingClientRect().left, w=pillPos.w;
  const nx=Math.max(6,Math.min(navEl.clientWidth-w-6,x-w/2));
  setPill(nx,w,' scale(1.1,1.12)');pillPos={x:nx,w};
  const nb=nearestTab(x);navEl.querySelectorAll('button[data-act=tab]').forEach(b=>b.classList.toggle('near',b===nb));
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
const VIEWS={collect:viewCollect,members:viewMembers,enquiries:viewEnquiries,member:viewMember,reports:viewReports,settings:viewSettings};

/* ---------- pages that slide in over a tab (a member, Reports) and back out ---------- */
// Each one is also a browser history entry, so the phone's Back button goes back a page instead of leaving the app.
// Not in an iPhone home-screen app: its built-in swipe shows a blank page for in-app entries, so the edge drag below does it.
const TABNAME={collect:'Home',members:'Members',enquiries:'Enquiries',settings:'Settings',member:'Member',reports:'Reports'};
const EASE='cubic-bezier(.22,1,.36,1)', SLIDE='cubic-bezier(.32,.72,0,1)', mainEl=document.getElementById('main');
const stack=[], useHistory=navigator.standalone!==true;
let ownPops=0, motion=null, slideEnd=null;   // motion: {page:1|-1, y, focus}, set by the action that is about to render
const popHistory=n=>{if(useHistory){ownPops++;history.go(-n)}};
try{history.scrollRestoration='manual'}catch(e){}
const backBtn=()=>{const n=TABNAME[stack.at(-1)?.tab]||'Home';return `<button class="link back" data-act="back" aria-label="Back to ${n}"><span aria-hidden="true">‹</span>${n}</button>`};
function pushPage(id,from){stack.push({tab,member:ui.member,y:scrollY,from});if(useHistory)history.pushState({page:id},'');tab=id;motion={page:1}}
function popPage(animate){const p=stack.pop();tab=p.tab;ui.member=p.member;motion={page:-1,y:p.y,from:p.from,still:!animate}}
function dropPages(){if(!stack.length)return;popHistory(stack.length);tab=stack[0].tab;ui.member=null;stack.length=0}
addEventListener('popstate',e=>{if(ownPops){ownPops--;return}if(!stack.length)return;if(dlg.open)dlg.close();popPage(!e.hasUAVisualTransition);render()});
// a still copy of the screen being left, at its scroll position
function stillBox(paged,...els){
  const box=document.createElement('div');box.className='pagewas'+(paged?' paged':'');box.inert=true;box.setAttribute('aria-hidden','true');
  els.forEach(e=>{e.removeAttribute('id');e.querySelectorAll('[id]').forEach(x=>x.removeAttribute('id'))});return box;
}
function pageCopy(){
  const c=[document.querySelector('header'),mainEl].map(e=>[e.cloneNode(true),e.getBoundingClientRect()]).filter(([,r])=>r.height&&r.bottom>0);
  const box=stillBox(document.body.classList.contains('paged'),...c.map(x=>x[0]));
  c.forEach(([e,r])=>{e.style.cssText=`position:absolute;margin:0;top:${r.top}px;left:${r.left}px;width:${r.width}px`;box.append(e)});return box;
}
// phone: the whole screen moves. Wider screens: a short slide of the content.
const UNDER=[{transform:'none',filter:'brightness(1)'},{transform:'translateX(-28%)',filter:'brightness(.82)'}];
function slidePage(was,dir){
  if(!was){mainEl.animate([{opacity:0,transform:`translateX(${dir*40}px)`},{opacity:1,transform:'none'}],{duration:240,easing:EASE});return}
  const o={duration:380,easing:SLIDE}, root=document.documentElement, fwd=dir>0;
  root.classList.add('sliding');was.style.zIndex=fwd?2:4;mainEl.classList.toggle('over',fwd);document.body.append(was);
  (fwd?[was]:[mainEl,document.querySelector('header')]).forEach(e=>e.animate(fwd?UNDER:[...UNDER].reverse(),o));
  const a=(fwd?mainEl:was).animate(fwd?[{transform:'translateX(100%)'},{transform:'none'}]:[{transform:'none'},{transform:'translateX(100%)'}],{...o,fill:fwd?'none':'forwards'});
  slideEnd=()=>{slideEnd=null;a.onfinish=null;was.remove();root.classList.remove('sliding');mainEl.classList.remove('over')};
  a.onfinish=slideEnd;
}
// iPhone home-screen app: drag from the left edge and the page follows the finger over the real list; let go past the
// middle, or flick, to go back.
let swipe=null;
function pageUnder(){
  const p=stack.at(-1), hd=document.querySelector('header').cloneNode(true), m=document.createElement('main'), roll=document.createElement('div'), deep=stack.length>1;
  m.innerHTML=VIEWS[p.tab]();const box=stillBox(deep,hd,m);box.style.zIndex=2;
  if(deep)roll.className='paged';roll.style.cssText=`position:absolute;left:0;right:0;top:${-p.y}px`;roll.append(hd,m);box.append(roll);return box;
}
function swipeAt(x){const w=innerWidth,k=Math.min(1,Math.max(0,x/w));swipe.k=k;mainEl.style.transform=`translateX(${k*w}px)`;swipe.box.style.transform=`translateX(${-28*(1-k)}%)`;swipe.box.style.filter=`brightness(${.82+.18*k})`}
function swipeStop(go){
  const s=swipe;swipe=null;if(!s||!s.box)return;
  const o={duration:reduceMotion.matches?0:Math.max(120,260*Math.abs((go?1:0)-s.k)),easing:SLIDE,fill:'forwards'};
  const b=s.box.animate([{transform:s.box.style.transform,filter:s.box.style.filter},UNDER[go?0:1]],o);
  const a=mainEl.animate([{transform:mainEl.style.transform},{transform:`translateX(${go?innerWidth:0}px)`}],o);
  slideEnd=()=>{slideEnd=null;a.onfinish=null;if(go){popPage(false);render()}mainEl.style.transform='';a.cancel();b.cancel();s.box.remove();mainEl.classList.remove('over');document.documentElement.classList.remove('sliding')};
  a.onfinish=slideEnd;
}
if(!useHistory){
  addEventListener('touchstart',e=>{
    if(swipe||slideEnd||!stack.length||dlg.open||e.touches.length!==1||e.target.closest('nav'))return;
    const t=e.touches[0];if(t.clientX<32)swipe={x:t.clientX,y:t.clientY,lx:t.clientX,lt:e.timeStamp,v:0,k:0};
  },{passive:true});
  addEventListener('touchmove',e=>{
    if(!swipe)return;const t=e.touches[0],dx=t.clientX-swipe.x,dy=t.clientY-swipe.y;
    if(!swipe.box){
      if(Math.abs(dy)>10&&Math.abs(dy)>Math.abs(dx)){swipe=null;return}
      if(dx<6)return;
      swipe.box=pageUnder();document.body.append(swipe.box);mainEl.classList.add('over');document.documentElement.classList.add('sliding');
    }
    e.preventDefault();if(e.timeStamp>swipe.lt)swipe.v=(t.clientX-swipe.lx)/(e.timeStamp-swipe.lt);swipe.lx=t.clientX;swipe.lt=e.timeStamp;swipeAt(dx);
  },{passive:false});
  addEventListener('touchend',()=>{if(swipe)swipeStop(swipe.k>.45&&swipe.v>-.2||swipe.v>.35&&swipe.k>.2)});
  addEventListener('touchcancel',()=>{if(swipe)swipeStop(false)});
}
function gate(){
  const card=(t,p,a)=>`<div class="gate"><img src="icon-192.png" alt="" width="72" height="72"><h2>${t}</h2>${p?`<p>${p}</p>`:''}${a||''}</div>`;
  if(phase==='noconfig')return card('Not configured','This copy of the app has no Firebase settings (config.js).');
  if(phase==='signedout')return card(`Welcome to ${esc(GYM)}`,'','<button class="btn primary" data-act="signin">Sign in with Google</button>');
  if(phase==='denied')return card('No access',`<b>${esc(user&&user.email||'This account')}</b> doesn't have access.`,'<button class="btn primary" data-act="signout">Use a different account</button>');
  if(phase==='loading'&&!navigator.onLine)return card("You're offline",'Connect once to load your data. After that it works offline.');
  // Starting and loading: just the logo, nothing to read.
  return `<div class="splash" role="status"><img class="splash-logo" src="logo.svg" alt="" width="168" height="168"><span class="sr">Loading your data…</span>
    <p class="splash-by"><span>Powered by</span>${DURLIN_MARK?`<img src="${DURLIN_MARK}" alt="" width="18" height="18">`:''}<b>Durlin</b></p></div>`;
}
function navBadge(id,n,say){
  const b=document.querySelector(`nav [data-id=${id}]`);let nb=b.querySelector('.nbadge');
  if(n){if(!nb){nb=document.createElement('span');nb.className='nbadge';b.append(nb)}nb.innerHTML=`<span aria-hidden="true">${n>99?'99+':n}</span><span class="sr">, ${say(n)}</span>`}
  else if(nb)nb.remove();
}
// Durlin's mark beside "Powered by" (null hides it).
const DURLIN_MARK='durlin.svg';
// The page starts with body.splashing (index.html), so the header never shows before the splash.
// Leaving the splash: the header fades in instead of popping.
function endSplash(done){
  const b=document.body,was=b.classList.contains('splashing');
  b.classList.toggle('splashing',!done);
  if(done&&was)b.classList.add('unsplash');
}
function render(){
  pendingRender=false;
  const ready=phase==='ready';
  document.querySelector('nav').hidden=!ready;
  if(!ready){
    const m=document.getElementById('main');m.innerHTML=gate();
    endSplash(!m.querySelector('.splash'));return}
  endSplash(true);
  // the member on screen was deleted, here or on another phone: leave their page
  if(tab==='member'&&!memberById(ui.member)){if(stack.length)dropPages();else tab='members'}
  if(slideEnd&&motion)slideEnd();
  const mo=motion;motion=null;
  const still=!mo||mo.still||reduceMotion.matches, was=still||!isPhone.matches?null:pageCopy();
  document.body.classList.toggle('paged',!!stack.length);
  const navTab=stack.length?stack[0].tab:tab;
  document.querySelectorAll('nav button').forEach(b=>{const on=b.dataset.id===navTab;b.classList.toggle('on',on);if(on)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current')});
  placePill(pillTab!==null&&pillTab!==navTab);pillTab=navTab;
  navBadge('collect',joinReqs.length,n=>plural(n,'join request'));
  navBadge('enquiries',state.enquiries.filter(e=>!e.lastMessaged).length,n=>plural(n,'enquiry','enquiries')+' not messaged yet');
  // Same page redrawn: keep open sections open and keep focus where it was.
  const main=document.getElementById('main'), page=tab+':'+(ui.member||''), same=main.dataset.page===page;
  const open=same?[...main.querySelectorAll('details[open]')].map(d=>d.className):[], a=document.activeElement, fid=same&&main.contains(a)&&a.id;
  main.innerHTML=VIEWS[tab]();main.dataset.page=page;
  open.forEach(c=>main.querySelector(`details${c?'.'+c.trim().split(/\s+/).join('.'):''}`)?.setAttribute('open',''));
  if(fid)document.getElementById(fid)?.focus({preventScroll:true});
  if(mo){
    scrollTo(0,mo.y||0);
    // focus follows: to the page that opened, or back to the row it came from
    ((mo.page<0&&mo.from&&main.querySelector(`[data-act="open-member"][data-id="${CSS.escape(mo.from)}"]`))||main).focus({preventScroll:true});
    if(!still)slidePage(was,mo.page);
  }
  // the filters can be wider than a phone: keep the chosen one in sight, and glide the line to it
  const seg=main.querySelector('.fchip[aria-pressed=true]');
  if(seg){const box=seg.parentNode,x=seg.offsetLeft;if(box.scrollWidth>box.clientWidth)box.scrollLeft=x-box.clientWidth/2+seg.offsetWidth/2;
    if(segWas&&segWas.x!==x&&!reduceMotion.matches)seg.animate([{transform:`translateX(${segWas.x-x}px) scaleX(${segWas.w/seg.offsetWidth})`},{transform:'none'}],{duration:180,easing:EASE,pseudoElement:'::after'});
    segWas={x,w:seg.offsetWidth}}else segWas=null;
  // the plates fill once, the first time they are seen
  if(!plated&&main.querySelector('.plate .left')){plated=true;if(!reduceMotion.matches)main.querySelectorAll('.plate .left').forEach((e,i)=>e.animate([{strokeDasharray:'0 100'},{strokeDasharray:e.getAttribute('stroke-dasharray')}],{duration:500,delay:Math.min(i,8)*25,easing:EASE,fill:'backwards'}))}
  document.querySelectorAll('.tpl textarea').forEach(fitBox);
  unclampFacts();
  if(pulseNext){const el=main.querySelector(pulseNext);pulseNext=null;if(el){el.classList.remove('pulse');void el.offsetWidth;el.classList.add('pulse')}}
}
// Set before a render to pulse what the last action changed (one pulse, on top of the toast's words).
let pulseNext=null, segWas=null, plated=false;
// Grow a message box to fit its text, so nothing hides behind a scrollbar.
const fitBox=t=>{t.style.height='auto';t.style.height=t.scrollHeight+2+'px'};
addEventListener('resize',()=>document.querySelectorAll('.tpl textarea').forEach(fitBox));

/* ---------- dialogs ---------- */
const dlg=document.getElementById('dlg');
let dlgSubmit=null;
const DLG_X='<button type="button" class="dlg-x" data-act="dlg-close" aria-label="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>';
let opener=null; // the control that was last tapped, so the Join QR dialog can grow out of it
// A phone: the heading takes the focus, so no keyboard or menu comes up until a field is tapped.
const noKeyboard=matchMedia('(pointer:coarse),(max-width:640px)');
function openDlg(html,onSubmit,pop,from){
  if(growing)growing();   // still shrinking from the last Cancel
  // every dialog gets a close X beside its title
  html=html.replace(/^\s*<h2>([\s\S]*?)<\/h2>/,(_,t)=>`<div class="dlg-head"><h2>${t}</h2>${DLG_X}</div>`);
  dlg.innerHTML=`<form>${html}</form>`;dlgSubmit=onSubmit;
  if(dlg.open)return;
  const h=!pop&&noKeyboard.matches&&dlg.querySelector('h2');if(h){h.tabIndex=-1;h.autofocus=true}
  growBtn=from&&from.isConnected&&!dlg.contains(from)&&!reduceMotion.matches?from:null;
  dlg.classList.toggle('pop',!!pop);dlg.classList.toggle('grown',!!growBtn);dlg.style.transformOrigin='';dlg.showModal();
  if(growBtn)growOpen();
  if(document.activeElement?.matches('.dlg-x:not([autofocus])'))dlg.querySelector('input,select,textarea,button:not(.dlg-x)')?.focus();
  if(pop&&opener&&opener.isConnected&&!dlg.contains(opener)){
    dlg.style.animation='none';const r=dlg.getBoundingClientRect(),b=opener.getBoundingClientRect();dlg.style.animation='';
    dlg.style.transformOrigin=`${b.left+b.width/2-r.left}px ${b.top+b.height/2-r.top}px`;
  }
}
// Take payment and Add member: the tapped button itself grows into the dialog, and Cancel shrinks it back into the button.
// The fields work from the first frame.
let growBtn=null, growing=null;
const atBtn=()=>{const b=growBtn.getBoundingClientRect(),d=dlg.getBoundingClientRect();return{transformOrigin:'0 0',transform:`translate(${b.left-d.left}px,${b.top-d.top}px) scale(${b.width/d.width},${b.height/d.height})`}};
const atRest={transformOrigin:'0 0',transform:'none'};
function growOpen(){
  dlg.animate([atBtn(),atRest],{duration:620,easing:'cubic-bezier(.5,.05,.15,1)'});
  dlg.animate([{background:'var(--accent)'},{background:'var(--card)'}],{duration:300,easing:'ease-in-out'});
  [...dlg.firstElementChild.children].forEach((e,i)=>e.animate([{opacity:0,transform:'translateY(14px)'},{opacity:1,transform:'none'}],{duration:340,delay:270+Math.min(i,6)*40,easing:EASE,fill:'backwards'}));
  growBtn.style.visibility='hidden';
}
function closeDlg(){
  if(!growBtn||!growBtn.isConnected||!dlg.open){dlg.close();return}
  if(growing)return;
  dlg.getAnimations({subtree:true}).forEach(a=>a.finish());dlg.classList.add('out');
  const to=atBtn(), f=dlg.firstElementChild.animate([{opacity:1},{opacity:0}],{duration:120,fill:'forwards'});
  const a=dlg.animate([atRest,to],{duration:360,easing:'cubic-bezier(.5,0,.2,1)',fill:'forwards'});
  growing=()=>{growing=null;a.onfinish=null;dlg.close();a.cancel();f.cancel()};a.onfinish=growing;
}
dlg.addEventListener('cancel',e=>{if(growBtn&&e.target===dlg){e.preventDefault();closeDlg()}});
dlg.addEventListener('close',()=>{dlg.classList.remove('grown','out');if(growBtn){growBtn.style.visibility='';growBtn=null}});
// Join QR only: a click on the backdrop closes it (form dialogs stay open so typing isn't lost).
// Close only when the press both starts and ends on the backdrop (not after selecting text inside).
let downOnBackdrop=false;
dlg.addEventListener('pointerdown',e=>{downOnBackdrop=e.target===dlg});
dlg.addEventListener('click',e=>{if(e.target===dlg&&downOnBackdrop&&dlg.classList.contains('pop'))dlg.close()});
dlg.addEventListener('close',()=>{if(scanCtl)scanCtl.abort();setPeek(null);queue=null;if(pendingRender){pendingRender=false;render()}});
// a submit handler may return false (stay open) or a function to run after the save
dlg.addEventListener('submit',e=>{let then;e.preventDefault();if(dlgSubmit&&(then=dlgSubmit(new FormData(e.target)))!==false){dlg.close();save();render();if(typeof then==='function')then()}});
const cancelBtns=label=>`<button type="button" class="btn ghost" data-act="dlg-close">Cancel</button><button class="btn primary">${label}</button>`;
const planOptions=sel=>state.plans.map(p=>`<option value="${esc(p.id)}"${p.id===sel?' selected':''}>${esc(p.name)}, ${rupee(p.price)}, ${termLabel(p.days)}</option>`).join('');

const GENDER_LABEL={male:'Male',female:'Female',other:'Other'};
const TERMS_KEYS=['termsAt','termsVersion','termsHow'];
// Suggested admission no.: the highest numeric one so far, plus 1.
function nextAdmissionNo(){return String(Math.max(0,...state.members.map(m=>/^\d{1,9}$/.test(m.admissionNo||'')?+m.admissionNo:0))+1)}
// Warning lines for a new or edited member that looks like someone already in the list. Saving still works.
function dupesFor(d,selfId){
  const out=[],others=state.members.filter(x=>x.id!==selfId),same=v=>String(v||'').trim().toLowerCase().replace(/\s+/g,' ');
  const ph=normPhone(d.phone);let o;
  if(ph&&(o=others.find(x=>normPhone(x.phone)===ph)))out.push(`Same phone as ${o.name}.`);
  const no=String(d.admissionNo||'').trim();
  if(no&&(o=others.find(x=>x.admissionNo===no)))out.push(`Admission no. ${no} is already ${o.name}’s.`);
  if(same(d.name)&&(o=others.find(x=>same(x.name)===same(d.name))))out.push(`Same name as ${o.name}.`);
  return out;
}
// Shows msg under the field `name` of the open dialog and keeps the dialog open.
function fieldErr(name,msg){
  const f=dlg.querySelector('form'),el=f.elements[name],lab=el.closest('label');
  f.querySelectorAll('[aria-invalid]').forEach(x=>{x.removeAttribute('aria-invalid');x.removeAttribute('aria-describedby')});
  let e=f.querySelector('#mf-err');if(!e){e=document.createElement('span');e.id='mf-err';e.className='err';e.setAttribute('role','alert')}
  e.textContent=msg;lab.append(e);el.setAttribute('aria-invalid','true');el.setAttribute('aria-describedby','mf-err');
  const det=el.closest('details');if(det)det.open=true;el.focus();return false;
}

// Form scan: on only where the env turns it on and an App Check site key is set (TEST, until we move to a paid tier).
const scanOn=()=>!!(ENV&&ENV.scan&&ENV.scan.enabled===true&&ENV.scan.model&&ENV.scan.recaptchaKey&&!/^REPLACE/.test(ENV.scan.recaptchaKey));
const SCAN_BTN=`<button type="button" class="btn scan-btn" data-act="scan"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M8 9h8M8 12h8M8 15h5"/></svg><span>Scan a paper form</span></button>`;
// Android's photo picker offers no camera, so there Scan opens the camera and a second button opens the gallery.
// iPhone's own menu has both.
const ANDROID=/Android/.test(navigator.userAgent);
const SCAN_PICK=ANDROID?'<button type="button" class="btn scan-btn scan-pick" data-act="scan-pick">Choose from gallery</button>':'';
// Scan sounds. Phones only play sound that a tap started, so the Scan tap starts the audio: harp notes run up
// and down with the scanner line while the form is read, and a rising roll plays with the tick. An iPhone on silent stays silent.
let audio=null;
const primeBeep=()=>{try{audio=audio||new AudioContext();audio.resume()}catch(e){}};
function tone(freq,type,vol,len,wait=0){
  if(!audio)return;
  const o=audio.createOscillator(),g=audio.createGain(),t=audio.currentTime+wait;
  o.type=type;o.frequency.value=freq;
  g.gain.setValueAtTime(0.0001,t);g.gain.exponentialRampToValueAtTime(vol,t+0.008);g.gain.exponentialRampToValueAtTime(0.0001,t+len);
  o.connect(g).connect(audio.destination);o.start(t);o.stop(t+len+0.01);
}
// a plucked string: the note, plus a quiet octave above that fades sooner
const pluck=(f,vol,wait=0)=>{tone(f,'triangle',vol,1.1,wait);tone(2*f,'sine',vol/4,0.5,wait)};
const HARP=[523,659,784,880,1047,1319,1568,1760],NOTE_MS=250;       // 8 notes = one 2 s pass of .scan-line
const harp=i=>pluck(HARP[i%16<8?i%16:15-i%16],0.06),success=()=>[784,1047,1319,1568,2093].forEach((f,i)=>pluck(f,0.08,0.2+i*0.07));
// The scan code, App Check and reCAPTCHA start loading on the Scan tap, while the camera is open.
let scanMod=null,scanCtl=null,scanCam=false;
const warmScan=()=>scanMod=scanMod||import('./scan.js').then(s=>{s.warm(fbApp,ENV.scan);return s}).catch(e=>{scanMod=null;throw e});
// The picker sits in the page (inside the open dialog, so it is not inert) until a photo is chosen or the
// picker is closed: iPhone Safari can drop an off-page file input while the owner browses the photo library.
let pick=null;
function startScan(camera){
  scanCam=camera;primeBeep();warmScan().catch(()=>{});
  if(camera&&navigator.mediaDevices?.getUserMedia)openCamera();else pickPhoto(camera);
}
// Android camera apps often ignore capture="environment" and open the selfie camera, so the app shows its own
// camera on the back lens. If it can't open, the phone's camera app is one tap away.
function openCamera(){
  const view=document.createElement('dialog');view.className='scan-view cam-view';view.setAttribute('aria-label','Photo of the paper form');
  view.innerHTML=`<div class="scan-stage"><video autoplay playsinline muted></video></div>
    <div class="scan-foot"><b class="scan-title" role="status">Opening the camera…</b><span class="scan-sub"></span>
      <div class="scan-acts"><button type="button" class="btn">Cancel</button><button type="button" class="btn primary" disabled>Take photo</button></div></div>`;
  const q=sel=>view.querySelector(sel),video=q('video'),[cancel,shoot]=view.querySelectorAll('button');
  let stream=null;const stop=()=>stream&&stream.getTracks().forEach(t=>t.stop());
  const fail=e=>{console.error(e);stop();video.hidden=true;q('.scan-title').textContent='Can’t open the camera';
    q('.scan-sub').textContent=e.name==='NotAllowedError'?'Allow the camera for this app in your browser settings, or use the phone’s camera.':'Use the phone’s camera instead.';
    shoot.textContent='Use phone camera';shoot.disabled=false;shoot.onclick=()=>{view.close();pickPhoto(true)};shoot.focus()};
  view.addEventListener('close',()=>{stop();view.remove()});
  dlg.addEventListener('close',()=>view.close(),{once:true});
  cancel.onclick=()=>view.close();
  shoot.onclick=()=>{
    const c=document.createElement('canvas');c.width=video.videoWidth;c.height=video.videoHeight;c.getContext('2d').drawImage(video,0,0);shoot.disabled=true;
    c.toBlob(b=>{if(!view.isConnected)return;if(!b)return fail(new Error('no photo'));stop();view.close();runScan(b)},'image/jpeg',0.92)};
  document.body.append(view);view.showModal();cancel.focus();
  navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:2560},height:{ideal:1440}}}).then(async s=>{
    stream=s;if(!view.isConnected)return stop();
    s.getVideoTracks()[0].addEventListener('ended',()=>{if(view.isConnected)fail(new Error('camera ended'))});
    video.srcObject=s;await video.play();
    q('.scan-title').textContent='Fit the whole form in view';shoot.disabled=false;shoot.focus();
  }).catch(e=>{if(view.isConnected)fail(e)});
}
function pickPhoto(camera){
  if(pick)pick.remove();
  const inp=pick=document.createElement('input');inp.type='file';inp.accept='image/*';inp.hidden=true;if(camera)inp.setAttribute('capture','environment');
  const done=()=>{inp.remove();if(pick===inp)pick=null};
  inp.addEventListener('change',()=>{const f=inp.files[0];done();if(f)runScan(f)});
  inp.addEventListener('cancel',done);
  (dlg.open?dlg:document.body).append(inp);inp.click();
}
const secs=ms=>(ms/1000).toFixed(1)+' s',clock=ms=>{const s=Math.floor(ms/1000);return Math.floor(s/60)+':'+String(s%60).padStart(2,'0')};
async function runScan(file){
  const form=dlg.querySelector('form');if(!form||!form.querySelector('[data-act=scan]')||scanCtl)return;
  if(!navigator.onLine){toast('Scanning needs internet.');return}   // before loading the scan code, which needs the network too
  const url=URL.createObjectURL(file),ctl=scanCtl=new AbortController(),t0=performance.now(),times={};
  // Full screen over the form: the photo with a scanner line while the model reads, then a tick, or the reason it failed.
  const view=document.createElement('dialog');view.className='scan-view';view.setAttribute('aria-label','Scan a paper form');
  view.innerHTML=`<div class="scan-stage"><span class="scan-photo"><img src="${url}" alt=""><i class="scan-line"></i></span>
      <svg class="scan-tick" viewBox="0 0 96 96" aria-hidden="true"><circle cx="48" cy="48" r="44" pathLength="1"/><path d="M29 49.5l13 13 25-27" pathLength="1"/></svg></div>
    <div class="scan-foot"><b class="scan-title" aria-hidden="true">Reading the form…</b><span class="scan-sub scan-time" aria-hidden="true">0:00</span>
      <span class="sr" role="status"></span>
      <div class="scan-acts"><button type="button" class="btn" data-act="scan-cancel">Cancel scan</button></div></div>`;
  const q=sel=>view.querySelector(sel),say=t=>{q('[role=status]').textContent=t};
  document.body.append(view);view.showModal();q('button').focus();
  // screen readers announce a status area when its text changes, not when it arrives already filled
  setTimeout(()=>{if(!view.classList.contains('done')&&!view.classList.contains('failed'))say('Reading the form…')},100);
  let i=0;harp(i);const iv=setInterval(()=>{harp(++i);q('.scan-time').textContent=clock(performance.now()-t0)},NOTE_MS);
  // Cancel, Escape and the back button all land here, at once, even while the scan code is still loading
  let ended=false,kept=false;   // kept: the photo went on to the form's photo strip, which releases it
  const end=()=>{if(ended)return;ended=true;clearInterval(iv);if(scanCtl===ctl)scanCtl=null;
    view.close();view.remove();if(!kept)URL.revokeObjectURL(url);(dlg.querySelector('.scan-note')||dlg.querySelector('[data-act=scan]'))?.focus({preventScroll:true})};
  ctl.signal.addEventListener('abort',end);view.addEventListener('close',()=>ctl.abort());
  const show=(state,title,sub)=>{clearInterval(iv);view.classList.add(state);q('.scan-title').textContent=title;
    const el=q('.scan-sub');el.classList.remove('scan-time');el.textContent=sub;say(`${title} ${state==='done'?sub:''}`)};
  try{
    const scan=await warmScan();times.setup=performance.now()-t0;
    const raw=await scan.readForm(fbApp,ENV.scan,file,{signal:ctl.signal,times}),got=pickScan(raw),boxes=pickBoxes(raw.boxes,got);
    if(ctl.signal.aborted)return;                                  // cancelled after the reply was already on its way
    const n=Object.keys(got).length;
    if(!n)throw Object.assign(new Error(),{userMsg:'No details found. Try a clearer photo.'});
    if(!dlg.open||dlg.querySelector('form')!==form)return end();   // the form underneath is gone
    const took=performance.now()-t0;
    // the form is filled behind the tick, so it is ready the moment the scan screen goes
    const typed=Object.fromEntries([...new FormData(form)].filter(([k,v])=>v!==''));     // termsPaper too: a ticked box stays ticked
    if(got.phone)got.phone=fmtPhone(got.phone);
    // TEST shows where the time went, to tune the scan; PROD keeps the short line
    // with boxes, the form keeps the photo and shows where each value was written
    const peek=Object.keys(boxes).length?{url,boxes}:null;kept=!!peek;
    memberForm(null,{...typed,...got},new Set(Object.keys(got)),'Check these against the paper form, then tap Add.'
      +(ENV.name==='test'?` Took ${secs(took)}: setup ${secs(times.setup)}, photo ${secs(times.photo)}, model ${times.tries.map(secs).join(' + ')} (${times.note})`:''),peek);
    show('done','Scan complete',`${plural(n,'detail')} found`);success();
    await new Promise(r=>{setTimeout(r,1200);ctl.signal.addEventListener('abort',r)});
    end();
  }catch(e){
    if(e.cancelled||ctl.signal.aborted)return;                    // Cancel scan
    if(!e.userMsg)console.error(e);
    const msg=e.userMsg||'Couldn’t read the form. Try a clearer photo.',why=e.cause||e;
    // TEST adds the real error, so a failing scan on a phone can be diagnosed without a console
    const tries=times.tries&&times.tries.length?`model ${times.tries.map(secs).join(' + ')} (${times.note}). `:'';
    show('failed',msg,ENV.name==='test'?`${tries}Error: ${String(why&&why.message||why).slice(0,200)}`:'');
    q('.scan-acts').innerHTML='<button type="button" class="btn" data-act="scan-cancel">Type it instead</button><button type="button" class="btn primary" data-act="scan-retry">'+(ANDROID&&!scanCam?'Choose another':'Retake')+'</button>';
    q('[data-act=scan-retry]').focus();
  }
}

// The scanned photo shown on Add member: kept in memory as a blob URL only while that form is open, never saved.
let peekUrl=null;
const setPeek=url=>{if(peekUrl&&peekUrl!==url)URL.revokeObjectURL(peekUrl);peekUrl=url||null};
const PEEK_LABEL={name:'Name',phone:'Phone',joined:'Joined on',admissionNo:'Admission no.',address:'Address',phone2:'Second phone',gender:'Gender',
  age:'Age',guardianName:'Guardian name',guardianPhone:'Guardian phone',experience:'Gym experience',goal:'Goal'};
// m: member to edit (none = new). prefill: values to put in the form (a scan). scanned: keys the scan filled. note: line shown above them.
// peek: {url, boxes} from a scan, to show on a photo strip where each scanned value was written.
function memberForm(m,prefill={},scanned=new Set(),note='',peek=null){
  setPeek(peek&&peek.url);
  const isNew=!m; m=m||{name:'',phone:'',joined:today,planId:state.plans[0].id,paidUntil:null,notes:'',active:true,admissionNo:nextAdmissionNo()};
  const v={...m,...prefill},val=k=>esc(v[k]??'');
  const canSetPaid=isNew||!hasPlanPayment(m.id);
  const mark=k=>!scanned.has(k)?'':peek&&peek.boxes[k]?`<span class="scan-mark"><small class="from-scan">From scan, check</small><button type="button" class="link peek-go" data-act="peek-go" data-id="${k}">Show on photo</button></span>`
    :'<small class="from-scan">From scan, check</small>';
  const fl=(k,label,input,cls='')=>`<label class="field${cls}${scanned.has(k)?' scanned':''}"><span>${label}</span>${input}${mark(k)}</label>`;
  const tx=(k,label,max,extra='')=>fl(k,label,`<input name="${k}" maxlength="${max}" value="${val(k)}" autocomplete="off"${extra}>`);
  const tel=(k,label)=>fl(k,label,`<input name="${k}" type="tel" inputmode="tel" maxlength="20" autocomplete="off" value="${esc(v[k]?fmtPhone(v[k]):'')}">`);
  const terms=m.termsHow==='online'?`<p class="hint">Terms accepted online, ${fmtDate(m.termsAt)}.</p>`
    :`<label class="tickl"><input type="checkbox" class="tick" name="termsPaper"${m.termsHow==='paper'||v.termsPaper?' checked':''}><span>Signed paper terms</span></label>`;
  openDlg(`<h2>${isNew?'Add member':'Edit member'}</h2>
    ${isNew&&scanOn()?SCAN_BTN+SCAN_PICK:''}${note?`<p class="scan-note" tabindex="-1">${esc(note)}</p>`:''}
    ${peek?`<button type="button" class="peek" data-act="peek-size" aria-expanded="false" aria-label="Photo of the paper form. Tap to make it bigger."><span class="peek-win"><img src="${peek.url}" alt=""><i class="peek-box"></i></span><span class="peek-cap" aria-hidden="true"><span class="peek-what"></span><span class="peek-hint">Tap to enlarge</span></span></button>`:''}
    ${fl('name','Name',`<input name="name" required maxlength="100" value="${val('name')}" autocomplete="off">`)}
    ${fl('phone','Phone, for WhatsApp reminders',`<input name="phone" type="tel" inputmode="tel" maxlength="20" value="${val('phone')}" placeholder="98765 43210">`)}
    <label class="field"><span>Plan</span><select name="planId">${planOptions(v.planId)}</select></label>
    ${fl('joined','Joined on',`<input name="joined" type="date" required value="${val('joined')}">`)}
    ${canSetPaid?`<label class="field"><span>Last paid on (optional)</span><input name="lastPaid" type="date" max="${today}" value="${val('lastPaid')}"></label>
    <div id="lp-more" hidden><div class="bar" style="margin:0"><label class="field grow"><span>Amount paid (₹)</span><input name="lastAmount" type="number" min="0" inputmode="numeric" value="${val('lastAmount')}"></label>
      <label class="field grow"><span>Mode</span><select name="lastMode">${MODES.map(x=>`<option${x===(v.lastMode||ui.lastMode)?' selected':''}>${x}</option>`).join('')}</select></label></div>
      <div class="paybox" id="lp-summary" style="margin-top:12px" aria-live="polite"></div></div>`:''}
    <label class="field"><span>Notes (optional)</span><textarea name="notes" rows="2" maxlength="500">${val('notes')}</textarea></label>
    <details class="more"${isNew||scanned.size?' open':''}><summary>Admission details</summary>
      <div class="pair">${tx('admissionNo','Admission no.',20)}${fl('age','Age when joining',`<input name="age" type="number" inputmode="numeric" min="5" max="100" autocomplete="off" value="${val('age')}">`)}</div>
      <div class="pair">${fl('gender','Gender',`<select name="gender"><option value="">Not given</option>${Object.entries(GENDER_LABEL).map(([k,l])=>`<option value="${k}"${v.gender===k?' selected':''}>${l}</option>`).join('')}</select>`)}${tel('phone2','Second phone')}</div>
      ${fl('address','Address',`<textarea name="address" rows="2" maxlength="300" autocomplete="off">${val('address')}</textarea>`)}
      <div class="pair">${tx('guardianName','Guardian name',100)}${tel('guardianPhone','Guardian phone')}</div>
      <div class="pair">${tx('experience','Gym experience',100)}${tx('goal','Goal',200)}</div>
      ${fl('health','Health notes',`<textarea name="health" rows="2" maxlength="500" autocomplete="off">${val('health')}</textarea>`)}
      ${terms}
    </details>
    <p class="warn" id="mf-dupe" role="status" aria-live="polite"></p>
    <div class="dlg-actions">${isNew?'':`<span class="left"><button type="button" class="btn sm" data-act="member-archive" data-id="${esc(m.id)}">${m.active?'Mark as left':'Re-join'}</button><button type="button" class="btn danger sm" data-act="member-delete" data-id="${esc(m.id)}">Delete</button></span>`}${cancelBtns(isNew?'Add':'Save')}</div>`,
  fd=>{const phoneIn=fd.get('phone').trim(),np=normPhone(phoneIn);
    if(np===null&&(isNew||phoneIn!==(m.phone||'')))return fieldErr('phone','Enter a 10-digit phone or leave empty.');
    const d={name:fd.get('name').trim(),phone:phoneIn===(m.phone||'')?phoneIn:np?fmtPhone(np):'',planId:fd.get('planId'),joined:fd.get('joined'),notes:fd.get('notes').trim()};
    if(!d.name||!isRealDate(d.joined))return false;
    const raw=Object.fromEntries(PROFILE.map(f=>[f.key,(fd.get(f.key)??'').trim()]));
    for(const k of ['phone2','guardianPhone'])if(normPhone(raw[k])===null)return fieldErr(k,'Enter a 10-digit phone or leave empty.');
    // a payment made before they were added here: recorded like any other, counted from the day they paid, with no joining fee
    const paidOn=canSetPaid?fd.get('lastPaid')||'':'',pl=planById(d.planId)||planOf(m),paidAmt=Math.max(0,Number(fd.get('lastAmount'))||0);
    if(paidOn){
      if(!isRealDate(paidOn)||paidOn>today)return fieldErr('lastPaid','Pick today or an earlier date.');
      if(d.joined>paidOn)return fieldErr('joined','This is after the last payment. Check the date.');
      if((paidAmt===0||paidAmt>pl.price*5)&&!confirm(`Save a payment of ${rupee(paidAmt)}? The ${pl.name} plan is ${rupee(pl.price)}.`))return false;
    }
    const addLastPaid=x=>{if(!paidOn)return;
      const [p]=paymentRecords({member:{id:x.id,paidUntil:null},plan:pl,payments:[],date:paidOn,amount:paidAmt,joinFee:0,mode:fd.get('lastMode'),newId:uid});
      p.prevPaidUntil=x.paidUntil||null;addPayment(p);x.paidUntil=p.coverEnd;ui.lastMode=p.mode};
    // terms: a tick keeps or records paper acceptance; untick removes it. Online acceptance is never touched here.
    const terms=m.termsHow==='online'?null:fd.get('termsPaper')?(m.termsHow==='paper'?{termsAt:m.termsAt,termsVersion:m.termsVersion,termsHow:'paper'}:{termsAt:today,termsVersion:TERMS_VERSION,termsHow:'paper'}):{};
    const prof=cleanProfile({...raw,...terms});
    if(isNew){const id=uid(),x={id,active:true,...d,paidUntil:null,...prof};state.members.push(x);addLastPaid(x);return ()=>memberAdded(id)}
    else{const t=memberById(m.id)||m;Object.assign(t,d);addLastPaid(t);PROFILE.forEach(f=>delete t[f.key]);if(terms)TERMS_KEYS.forEach(k=>delete t[k]);Object.assign(t,prof)}},false,isNew&&opener?.matches('main [data-act=member-new]')?opener:null);
  const form=dlg.querySelector('form'),dupe=form.querySelector('#mf-dupe');
  const upd=()=>{const w=dupesFor({name:form.elements.name.value,phone:form.elements.phone.value,admissionNo:form.elements.admissionNo.value},m.id);dupe.textContent=w.join(' ')};
  // Last paid on: the amount follows the plan until it is typed over, and the paid-until date shows before saving
  const f=form.elements,lp=f.lastPaid;let own=!!lp&&!!lp.value&&!state.plans.some(p=>p.price===Number(f.lastAmount.value));
  const updPaid=()=>{if(!lp)return;
    const p=planById(f.planId.value)||planOf(m),on=lp.value;form.querySelector('#lp-more').hidden=!on;
    if(!own)f.lastAmount.value=p.price;
    if(!isRealDate(on))return;
    const c=coverFor(null,on,p.days),s=statusOf(c.coverEnd,today);
    form.querySelector('#lp-summary').innerHTML=`<span>Paid until</span><b>${fmtDate(c.coverEnd)}</b><small>${s==='active'?'':STATUS_LABEL[s]+'. '}Recorded as a payment on ${fmtDate(on)}</small>`};
  form.addEventListener('input',e=>{if(e.target===f.lastAmount)own=true;else if(e.target===lp||e.target===f.planId)updPaid()});
  if(lp)lp.addEventListener('change',()=>{if(isRealDate(lp.value)&&lp.value<=today&&f.joined.value>lp.value)f.joined.value=lp.value});
  updPaid();
  form.addEventListener('input',e=>{
    const l=e.target.closest('label.scanned');if(l){l.classList.remove('scanned');l.querySelector('.from-scan').remove()}   // checked now
    if(['name','phone','admissionNo'].includes(e.target.name))upd()});upd();
  if(peek)peekStrip(form,peek,scanned);
}

// The photo strip: a scanned field in focus slides its spot on the photo into the middle, boxed.
// A scanned field the model gave no box for leaves the photo where it is and says so.
function peekStrip(form,peek,scanned){
  const pk=form.querySelector('.peek'),win=pk.querySelector('.peek-win'),img=win.querySelector('img'),bx=win.querySelector('.peek-box'),what=pk.querySelector('.peek-what');
  let cur=SCAN_KEYS.find(k=>peek.boxes[k]);
  const go=k=>{cur=k;const b=peek.boxes[k],label=PEEK_LABEL[k]||k;
    pk.classList.toggle('nobox',!b);pk.dataset.k=k;
    what.textContent=b?`${label}, as written`:`${label}: not marked on the photo`;
    if(!b||!img.naturalWidth||!win.clientWidth)return;
    const v=peekView(b,win.clientWidth,win.clientHeight,img.naturalHeight/img.naturalWidth);
    img.style.transform=`translate(${v.x}px,${v.y}px) scale(${v.scale})`;
    bx.style.transform=`translate(${v.bx}px,${v.by}px)`;bx.style.width=v.bw+'px';bx.style.height=v.bh+'px'};
  if(img.complete)go(cur);else img.addEventListener('load',()=>go(cur),{once:true});
  form.addEventListener('focusin',e=>{const n=e.target.name;if(n&&scanned.has(n))go(n)});
  // a phone turned sideways, or the strip made bigger
  const ro=new ResizeObserver(()=>{if(!pk.isConnected)return ro.disconnect();go(cur)});ro.observe(win);
}

function planForm(p){
  const isNew=!p; p=p||{name:'',price:'',days:30,joinFee:0};
  const mon=monthsOf(p.days);
  const used=!isNew&&state.members.some(m=>m.planId===p.id);
  openDlg(`<h2>${isNew?'New plan':'Edit plan'}</h2>
    <label class="field"><span>Plan name</span><input name="name" required maxlength="50" value="${esc(p.name)}" placeholder="e.g. Half-yearly" autocomplete="off"></label>
    <div class="bar" style="margin:0"><label class="field grow"><span>Price (₹)</span><input name="price" type="number" min="0" step="50" inputmode="numeric" required value="${esc(p.price)}"></label>
    <label class="field grow"><span>Joining fee (₹)</span><input name="joinFee" type="number" min="0" step="50" inputmode="numeric" value="${esc(p.joinFee)}"></label></div>
    <div class="bar" style="margin:0"><label class="field grow"><span>Length</span><input name="len" type="number" min="1" inputmode="numeric" required value="${mon||esc(p.days)}"></label>
    <label class="field grow"><span>Months or days</span><select name="unit"><option value="m"${mon?' selected':''}>Months</option><option value="d"${mon?'':' selected'}>Days</option></select></label></div>
    <div class="dlg-actions">${isNew||used||state.plans.length<2?'':`<span class="left"><button type="button" class="btn danger sm" data-act="plan-delete" data-id="${esc(p.id)}">Delete</button></span>`}${cancelBtns(isNew?'Add plan':'Save')}</div>`,
  fd=>{const d={name:fd.get('name').trim(),price:Math.max(0,Number(fd.get('price'))||0),days:0,joinFee:Math.max(0,Number(fd.get('joinFee'))||0)};
    const n=Math.round(Number(fd.get('len'))),max=fd.get('unit')==='m'?60:3650;
    if(!d.name)return false;
    if(!(n>=1&&n<=max))return fieldErr('len',max===60?'Up to 60 months.':'Up to 3650 days.');
    d.days=max===60?planDays(n):n;
    if(isNew)state.plans=[...state.plans,{id:uid(),...d}];
    else state.plans=state.plans.map(x=>x.id===p.id?{...x,...d}:x);
    toast('Plan saved')});
}

// Payment dialog: amount and joining fee come from the plan and stay editable; the new paid-until
// date is shown before saving.
// the member the open payment dialog is for, so live updates know who it is
let payMember=null;
// After someone joins: their member ID to read out, a welcome message, and the first payment. save() has given the ID.
function memberAdded(id){
  const m=memberById(id);if(!m)return;
  openDlg(`<h2>Member added</h2>
    <div class="paybox newid" role="status"><span>${esc(m.name)}</span><b>${m.memberNo||'—'}</b><small>Member ID, used to check in</small></div>
    ${waNumber(m.phone)&&m.memberNo?`<button type="button" class="btn" data-act="welcome" data-id="${esc(id)}">Send welcome on WhatsApp</button>`:''}
    <div class="dlg-actions"><button type="button" class="btn ghost" data-act="dlg-close">Done</button>${paidUp(m)?'':`<button type="button" class="btn primary" data-act="pay" data-id="${esc(id)}">Take payment</button>`}</div>`,()=>false);
}
const dlgMember=()=>payMember;
function payForm(mid){
  const m=memberById(mid);if(!m)return;
  payMember=mid;
  const plan=planOf(m), first=!hasPlanPayment(m.id);
  openDlg(`<h2>${paidUp(m)?'Pay in advance':'Take payment'}</h2><p class="hint" style="margin:-6px 0 0">${esc(m.name)}${m.paidUntil?', paid until '+fmtDate(m.paidUntil):', first payment'}</p>
    <label class="field"><span>Plan</span><select name="planId" id="pay-plan">${planOptions(plan.id)}</select></label>
    <div class="bar" style="margin:0"><label class="field grow"><span>Membership (₹)</span><input name="amount" id="pay-amount" type="number" min="0" inputmode="numeric" required value="${plan.price}"></label>
    ${first?`<label class="field grow"><span>Joining fee (₹)</span><input name="joinFee" id="pay-join" type="number" min="0" inputmode="numeric" value="${plan.joinFee}"></label>`:''}</div>
    <div class="bar" style="margin:0"><label class="field grow"><span>Received on</span><input name="date" id="pay-date" type="date" required value="${today}" max="${addDays(today,31)}"></label>
    <label class="field grow"><span>Mode</span><select name="mode">${MODES.map(x=>`<option${x===ui.lastMode?' selected':''}>${x}</option>`).join('')}</select></label></div>
    <div class="paybox" id="pay-summary" aria-live="polite"></div>
    ${waNumber(m.phone)?`<label class="check"><input type="checkbox" name="receipt"> Send receipt on WhatsApp</label>`:''}
    <div class="dlg-actions">${cancelBtns('Save payment')}</div>`,
  fd=>{const pl=planById(fd.get('planId'))||plan, date=fd.get('date');
    if(!isRealDate(date)){toast('Check the date');return false}
    const amt=Math.max(0,Number(fd.get('amount'))||0);
    // catch a typo like 10000 for 1000, or a payment saved with no amount
    if((amt===0||amt>pl.price*5)&&!confirm(`Save a payment of ${rupee(amt)}? The ${pl.name} plan is ${rupee(pl.price)}.`))return false;
    ui.lastMode=fd.get('mode');
    const recs=paymentRecords({member:m,plan:pl,payments:paysOf(m.id),date,amount:amt,joinFee:first?Math.max(0,Number(fd.get('joinFee'))||0):0,mode:fd.get('mode'),newId:uid});
    state.payments.push(...recs);
    const last=recs[recs.length-1];m.paidUntil=last.coverEnd;m.planId=pl.id;
    const amount=recs.reduce((t,r)=>t+r.amount,0);
    toast('Payment saved. Paid until '+fmtDate(last.coverEnd));
    if(fd.get('receipt')){sendReceipt(m,{...last,amount});if(tab==='member')pulseNext='.until';return}
    const was=homeSnap();return()=>playHome(was,playLift(m.name,amount,last.coverEnd))},false,opener?.matches('main [data-act=pay]')?opener:null);
  paySummary(m);
}
// A saved payment: two plates slide onto a bar, with the new date under it. The payment is already stored, nothing waits for
// this, any tap or key ends it and still does its own job, and payments in quick succession get a short version.
let liftEnd=null, liftLast=0;
function playLift(name,amount,until){
  if(liftEnd)liftEnd();
  if(reduceMotion.matches)return 0;
  const quick=Date.now()-liftLast<45000;liftLast=Date.now();
  const T=quick?{go:40,hit:260,out:760,exit:180}:{go:160,hit:600,out:1640,exit:260};
  const disc=(x,h,c)=>`<rect class="${c}" x="${x}" y="${50-h/2}" width="13" height="${h}" rx="4"/>`;
  const el=document.createElement('div');el.className='lift';el.setAttribute('aria-hidden','true');
  el.innerHTML=`<div class="liftbox"><svg viewBox="0 0 300 100"><rect class="rod" x="4" y="46" width="292" height="8" rx="4"/>${disc(74,64,'on')}${disc(213,64,'on')}<g class="l">${disc(58,92,'new')}</g><g class="r">${disc(229,92,'new')}</g></svg><b>${rupee(amount)}</b><span>${esc(name)}</span><strong>Paid until ${fmtDate(until)}</strong></div>`;
  document.body.append(el);document.body.classList.add('lifting');
  const q=c=>el.querySelector(c), go=(e,k,o)=>e.animate(k,{fill:'both',...o});
  go(el,[{opacity:0},{opacity:1}],{duration:quick?80:140});
  for(const [c,d] of [['.l',-1],['.r',1]])go(q(c),[{transform:`translateX(${d*90}px)`,opacity:0},{opacity:1,offset:.3},{transform:'none',opacity:1}],{duration:T.hit-T.go,delay:T.go,easing:'cubic-bezier(.6,0,.9,.5)'});
  q('svg').animate([{transform:'none'},{transform:'translateY(6px)'},{transform:'none'}],{duration:180,delay:T.hit,easing:'ease-out'});
  go(q('strong'),[{opacity:0,transform:'translateY(8px)'},{opacity:1,transform:'none'}],{duration:200,delay:T.hit,easing:EASE});
  const buzz=setTimeout(()=>{try{navigator.vibrate&&navigator.vibrate(18)}catch(e){}},T.hit);
  const end=()=>{if(liftEnd!==end)return;liftEnd=null;clearTimeout(buzz);el.remove();toastEl?.classList.remove('show');document.body.classList.remove('lifting');
    removeEventListener('pointerdown',end,true);removeEventListener('keydown',end,true);
    mainEl.getAnimations({subtree:true}).forEach(a=>{if(a.effect.getTiming().delay>=T.out)a.finish()})};
  liftEnd=end;addEventListener('pointerdown',end,true);addEventListener('keydown',end,true);
  el.animate([{opacity:1},{opacity:0}],{duration:T.exit,delay:T.out,easing:'ease-in',fill:'forwards'}).onfinish=end;
  return T.out;
}
// Then Home catches up: the rows close the gap, the bar grows and the total counts down.
const homeSnap=()=>({rows:new Map([...mainEl.querySelectorAll('.item[data-key]')].map(e=>[e.dataset.key,e.getBoundingClientRect().top])),
  owed:Number(mainEl.querySelector('.owed b')?.dataset.n), bar:mainEl.querySelector('.meter i')?.offsetWidth});
function playHome(was,delay){
  if(reduceMotion.matches)return;
  mainEl.querySelectorAll('.item[data-key]').forEach(e=>{const o=was.rows.get(e.dataset.key),y=e.getBoundingClientRect().top;
    if(o!==undefined&&Math.abs(o-y)>1&&y<innerHeight+80&&y>-80)e.animate([{transform:`translateY(${o-y}px)`},{transform:'none'}],{duration:240,delay,easing:EASE,fill:'backwards'})});
  const bar=mainEl.querySelector('.meter i');
  if(bar&&was.bar!==undefined&&bar.offsetWidth)bar.animate([{transform:`scaleX(${was.bar/bar.offsetWidth})`},{transform:'none'}],{duration:300,delay,easing:EASE,fill:'backwards'});
  const el=mainEl.querySelector('.owed b'), to=el&&Number(el.dataset.n);
  if(!el||!(was.owed>=0)||was.owed===to)return;
  el.textContent=rupee(was.owed);const t0=performance.now()+delay;
  const step=t=>{const p=liftEnd&&t<t0?0:!liftEnd&&t<t0?1:Math.min(1,(t-t0)/300);el.textContent=rupee(Math.round(to+(was.owed-to)*(1-p)**3));if(p<1&&el.isConnected)requestAnimationFrame(step)};requestAnimationFrame(step);
}
function paySummary(m){
  const box=document.getElementById('pay-summary');if(!box)return;
  const pl=planById(document.getElementById('pay-plan').value)||planOf(m), date=document.getElementById('pay-date').value;
  const amt=Math.max(0,Number(document.getElementById('pay-amount').value)||0), jf=document.getElementById('pay-join');
  const join=jf?Math.max(0,Number(jf.value)||0):0;
  if(!isRealDate(date)){box.textContent='Pick the date the money was received.';return}
  const c=coverFor(m.paidUntil||null,date,pl.days,m.joined);
  box.innerHTML=`<span>New paid-until date</span><b id="pay-until">${fmtDate(c.coverEnd)}</b><small>Covers ${fmtDate(c.coverStart)} – ${fmtDate(c.coverEnd)} (${termLabel(pl.days)})${join?`. Total ${rupee(amt+join)} incl. joining fee`:''}</small>`;
}

/* ---------- reminder queue: one WhatsApp chat at a time ---------- */
let queue=null;
function showQueue(){
  const q=queue;
  if(q.i>=q.ids.length){
    openDlg(`<h2>${q.kind?'Messages done':'Reminders done'}</h2><p>${plural(q.opened,'chat')} opened${q.skipped?`, ${q.skipped} skipped`:''}.</p><div class="dlg-actions"><button type="button" class="btn primary" data-act="dlg-close">Close</button></div>`,()=>{});
    dlg.querySelector('.btn.primary').focus();
    return;
  }
  const mkt=q.kind==='mkt', abs=q.kind==='absent', m=mkt?state.enquiries.find(e=>e.id===q.ids[q.i]):memberById(q.ids[q.i]);
  if(!m||(abs&&!q.sent&&absence(m)!=='absent')){q.i++;return showQueue()}   // came in meanwhile: no message
  const ph=waNumber(m.phone);
  openDlg(`<h2>${q.kind?'Send messages':'Send reminders'}</h2><p class="hint" style="margin:-6px 0 0" id="q-pos">${q.i+1} of ${q.ids.length}</p>
    <div class="rowline"><span class="grow"><b id="q-name">${esc(m.name)}</b><small style="display:block;color:var(--muted)">${mkt?esc(enqPlan(m)):abs?cameText(m):statusText(m)+(m.paidUntil?', paid until '+fmtDate(m.paidUntil):'')}</small></span></div>
    ${ph?`<div class="preview" id="q-msg">${esc(mkt?fillMkt(m):abs?fillAbsent(m,daysAway(m)):fillMsg(m))}</div>
      <p class="hint" style="margin:0">${q.sent?'Send it in WhatsApp, then come back.':''}</p>`
      :'<p class="warn" id="q-nophone">No valid phone number. This member will be skipped.</p>'}
    <div class="dlg-actions"><span class="left"><button type="button" class="btn ghost" data-act="dlg-close">Stop</button></span>
      ${ph&&!q.sent?`<button type="button" class="btn" data-act="q-next">Skip</button><button type="button" class="btn primary" data-act="q-open">Open WhatsApp</button>`
        :mkt&&ph?`<button type="button" class="btn" data-act="q-next">Not sent</button><button type="button" class="btn primary" data-act="q-sent">Sent</button>`
        :`<button type="button" class="btn primary" data-act="q-next">${q.i+1<q.ids.length?'Next':'Finish'}</button>`}</div>`,()=>false);
  // the dialog content was replaced, so put keyboard focus back on the next step's main button
  dlg.querySelector('.btn.primary').focus();
}

/* ---------- files ---------- */
function download(name,text,type){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([text],{type}));a.download=name;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},1000)}
const csv=rows=>'﻿'+rows.map(r=>r.map(v=>{v=String(v??'');if(/^[=+\-@\t\r]/.test(v))v="'"+v;// stop Excel running a cell as a formula
    return /[",\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v}).join(',')).join('\r\n');
const EMPTY_STATUS={pay:'All paid up.',active:'Nobody has more than 3 days left.',absent:'Everyone who checks in has come lately.',gone:'Nobody has stopped coming.'};
const CHIP_LABEL={all:'All',pay:'To pay',active:'Active',absent:'Absent',gone:'Stopped coming'};
const STATUS_LABEL={new:'Not paid yet',active:'Active',soon:'Expires soon',today:'Expires today',expired:'Expired'};

/* ---------- sample data (test environment only) ---------- */
function loadDemo(){
  const mon=state.plans.find(p=>p.id==='monthly')||state.plans[0], qtr=state.plans.find(p=>p.id==='quarterly')||state.plans[0];
  // [name, phone, plan, days left on the paid-until date (null = never paid)]
  const people=[['Arjun Shetty','9876500001',mon,20],['Vikram Rao','9876500002',mon,2],['Neha Kulkarni','9876500003',qtr,3],['Rahul Menon','9876500004',mon,0],
    ['Sana Qureshi','9876500005',mon,-1],['Karan Gill','',mon,-12],['Pooja Iyer','9876500007',qtr,60],['Imran Khan','9876500008',mon,null],['Divya Nair','9876500009',mon,1]];
  state.members=[];state.payments=[];
  people.forEach(([name,phone,plan,left],i)=>{
    const m={id:uid(),name,phone,joined:addDays(today,-120),planId:plan.id,paidUntil:null,notes:'',active:true};
    state.members.push(m);
    if(left===null)return;
    const until=addDays(today,left), n=monthsOf(plan.days)||1, dates=i%2?[nextDue(until,-n)]:[nextDue(until,-2*n),nextDue(until,-n)];
    dates.forEach(d=>{const recs=paymentRecords({member:m,plan,payments:state.payments,date:d,amount:plan.price,joinFee:plan.joinFee,mode:i%3?'Cash':'UPI',newId:uid});
      state.payments.push(...recs);m.paidUntil=recs[recs.length-1].coverEnd});
    m.paidUntil=state.payments[state.payments.length-1].coverEnd=until;   // a short month can move it by a day or two
  });
  ui.member=null;save();render();toast('Sample data loaded');
}

/* ---------- actions ---------- */
const ACT={
  tab:id=>{if(id==='reports'){if(tab!==id){pushPage(id);render()}return}dropPages();tab=id;render();window.scrollTo(0,0)},
  back:()=>{if(!stack.length)return;popHistory(1);popPage(true);render()},
  signin:()=>signIn(),
  // asked straight from the tap: iPhone ignores the request otherwise
  'push-on':()=>Notification.requestPermission().then(p=>p==='granted'?pushDo(pushStore,'Morning notification on'):(render(),toast('Notifications are not allowed on this phone'))),
  'push-off':()=>pushDo(pushDrop,'Morning notification off'),
  signout:()=>{if(phase==='ready'&&!confirm(`Sign out of ${GYM} on this device?`))return;doSignOut()},
  'dlg-close':()=>closeDlg(),
  'toggle-arch':()=>{ui.showArchived=!ui.showArchived;render()},
  'open-member':id=>{pushPage('member',id);ui.member=id;hist={id:null,list:null,err:false};render()},
  'member-new':()=>memberForm(),
  'scan':()=>startScan(ANDROID),
  'scan-pick':()=>startScan(false),
  'scan-cancel':()=>scanCtl&&scanCtl.abort(),
  'scan-retry':()=>{if(scanCtl)scanCtl.abort();startScan(scanCam)},
  'scan-new':()=>{memberForm();startScan(ANDROID)},
  'peek-go':k=>{if(SCAN_KEYS.includes(k))dlg.querySelector(`[name="${k}"]`)?.focus()},
  'peek-size':(_,t)=>{const big=t.classList.toggle('big');t.setAttribute('aria-expanded',big);
    t.setAttribute('aria-label',`Photo of the paper form. Tap to make it ${big?'smaller':'bigger'}.`);t.querySelector('.peek-hint').textContent=big?'Tap to shrink':'Tap to enlarge'},
  'member-edit':id=>withOlder(id,()=>memberForm(memberById(id))),
  'facts-more':()=>{const l=document.querySelector('.dets .clamp');l.classList.remove('clamp');l.nextElementSibling.remove()},
  'member-archive':id=>{const m=memberById(id);m.active=!m.active;if(m.active)delete m.left;else m.left=today;dlg.close();save();render();toast(m.name+(m.active?' is back':' marked as left, history kept'))},
  'member-delete':id=>{
    const m=memberById(id);
    if(!confirm(`Delete ${m.name} permanently?\n\nTheir payment history will be removed too. Use “Mark as left” instead if they have just stopped coming.`))return;
    noteNumbers();state.members=state.members.filter(x=>x.id!==id);
    state.payments=state.payments.filter(p=>p.memberId!==id);
    if(ui.member===id)ui.member=null;   // render() leaves the page of a member who is gone
    dlg.close();
    const gone=async()=>{const extra=[];
      try{await loadOlderFor(id);olderOf(id).forEach(p=>extra.push(doc(db,...BASE,'payments',p.id)))}catch(e){console.error(e)}
      const sid=state.checkinKey&&await greetId(state.checkinKey,m.memberNo);if(sid)extra.push(doc(db,...BASE,'stats',sid));
      if(older.all)older.all=older.all.filter(p=>p.memberId!==id);older.mine.delete(id);save(extra)};
    db?gone():save();render();
  },
  'plan-new':()=>planForm(),
  'plan-edit':id=>planForm(planById(id)),
  'plan-delete':id=>{if(state.members.some(m=>m.planId===id)||state.plans.length<2)return;if(!confirm('Delete this plan?'))return;state.plans=state.plans.filter(p=>p.id!==id);dlg.close();save();render()},
  pay:id=>withOlder(id,()=>payForm(id)),
  welcome:id=>{const m=memberById(id);if(m)window.open(waLink(m,welcomeMsg(m)),'_blank')},
  'pay-menu':id=>{const p=allPays().find(x=>x.id===id),m=p&&memberById(p.memberId);if(!m)return;const a=payActs(p,m);
    openDlg(`<h2>${rupee(p.amount)}, ${fmtDate(p.date)}</h2><div class="menu">${a.includes('receipt')?`<button type="button" class="btn" data-act="receipt" data-id="${esc(id)}">Receipt on WhatsApp</button>`:''}${a.includes('pay-undo')?`<button type="button" class="btn danger" data-act="pay-undo" data-id="${esc(id)}">${p.kind==='join'?'Undo joining fee':'Undo payment'}</button>`:''}</div>`,()=>false)},
  receipt:id=>{const p=allPays().find(x=>x.id===id),m=p&&memberById(p.memberId);if(dlg.open)dlg.close();if(m)sendReceipt(m,p)},
  'pay-undo':id=>{
    const p=state.payments.find(x=>x.id===id);if(!p||!canUndo(state.payments,id))return;
    if(!confirm(p.kind==='join'?'Remove this joining fee?':'Remove this payment? The paid-until date goes back to what it was before.'))return;
    const r=undoPayment(state.payments,id);state.payments=r.payments;
    if(r.paidUntil!==undefined){const m=memberById(p.memberId);if(m)m.paidUntil=r.paidUntil}
    if(dlg.open)dlg.close();
    save();render();toast('Payment removed');
  },
  remind:id=>{const m=memberById(id);if(!waNumber(m.phone)){toast('No valid phone number for '+m.name);return}window.open(waLink(m,fillMsg(m)),'_blank')},
  'join-qr':()=>qrDialog('join'),
  'checkin-qr':()=>qrDialog('checkin'),
  'in-today':()=>inTodayDlg(),
  // The desk checks in a member who has no phone with them. Same record as the check-in page, how:'desk'.
  'mark-in':id=>{const m=memberById(id),no=memberNoOf(m&&m.memberNo);if(!no||!db)return;const vid=visitIdNo(today,no);
    const b=writeBatch(db);b.set(doc(db,...BASE,'visits',vid),{no,at:serverTimestamp(),how:'desk'});
    b.commit().catch(e=>{console.error(e);deskPending.delete(vid);visits=visits.filter(v=>v.id!==vid);toast(e.code==='permission-denied'?'Already checked in today':'Couldn’t check in. Try again.');render()});
    const v={id:vid,phone:'',no,at:Date.now(),out:null,how:'desk'};deskPending.set(vid,v);if(!visits.some(x=>x.id===vid))visits.push(v);render();toast(m.name+' checked in');
    deskGoal(no)},
  // The desk removes a check-in made by mistake.
  'v-step':n=>{showDay(addDays(document.getElementById('v-day').value||today,Number(n)))},
  'visit-del':id=>{const d=document.getElementById('v-day')?.value||today,src=d===today?visits:(dayView&&dayView.list)||[];
    const v=todayVisits(src,state.members,d).find(x=>x.id===id);if(!v||!db)return;
    // gone from every list now; the delete is written when Undo runs out
    const was={live:visits.find(x=>x.id===id),day:dayView&&dayView.list&&dayView.list.find(x=>x.id===id),hist:hist.list&&hist.list.find(x=>x.id===id),desk:deskPending.get(id)};
    hiddenVisits.add(id);deskPending.delete(id);visits=visits.filter(x=>x.id!==id);if(dayView&&dayView.list)dayView.list=dayView.list.filter(x=>x.id!==id);
    if(hist.list)hist.list=hist.list.filter(x=>x.id!==id);inTodayDlg(d);
    const back=()=>{hiddenVisits.delete(id);if(was.desk)deskPending.set(id,was.desk);if(was.live&&!visits.some(x=>x.id===id))visits.push(was.live);
      if(was.day&&dayView&&dayView.list&&!dayView.list.some(x=>x.id===id))dayView.list.push(was.day);if(was.hist&&hist.list&&!hist.list.some(x=>x.id===id))hist.list.push(was.hist);
      if(dlg.open&&document.getElementById('v-day'))inTodayDlg(document.getElementById('v-day').value||today);else softRender()};
    withUndo(`Removed ${v.member?v.member.name:visitWho(v)||'the visit'}`,back,()=>{
      const b=writeBatch(db);b.delete(doc(db,...BASE,'visits',id));b.commit().then(()=>{forgetSeen(id);hiddenVisits.delete(id)},e=>{console.error(e);back();toast('Couldn’t remove. Try again.')})})},
  'qr-new':()=>{if(!confirm('Make a new code? Printed copies of the old code stop working.'))return;const k=QR[qrKind].key,was=state[k];state[k]=randomKey(24);save();
    if(k==='checkinKey')moveStats(was,state[k]);qrDialog();toast('New code made')},
  'hist-load':id=>{const m=memberById(id);if(m&&db){loadHistory(m);render()}},
  'older-member':async id=>{try{await loadOlderFor(id)}catch(e){console.error(e);toast('Couldn’t load older payments. Try again when online.')}render()},
  'older-all':async()=>{toast('Loading older payments…');try{await loadOlder()}catch(e){console.error(e);toast('Couldn’t load older payments. Try again when online.')}render()},
  'qr-desk':()=>{const url=qrUrl()+'&desk=1';(navigator.clipboard?navigator.clipboard.writeText(url):Promise.reject()).then(()=>toast('Desk link copied'),()=>toast('Copy failed. Add &desk=1 to the link.'))},
  'qr-copy':()=>{const url=qrUrl();(navigator.clipboard?navigator.clipboard.writeText(url):Promise.reject()).then(()=>toast('Link copied'),()=>{const p=document.getElementById('qr-link');if(p)getSelection().selectAllChildren(p);toast('Copy the selected link')})},
  'qr-print':()=>{const url=qrUrl(),pq=document.getElementById('print-qr'),[t,p]=QR[qrKind].print;
    pq.innerHTML=`<img src="logo.svg" alt="" width="96" height="96"><h1>${t}</h1><p>${p}</p><div class="qr">${qrSvg(url,10)}</div><p class="url">${esc(url)}</p>`;
    document.body.classList.add('print-qr');addEventListener('afterprint',()=>document.body.classList.remove('print-qr'),{once:true});window.print()},
  'jr-approve':id=>{
    const r=joinReqs.find(x=>x.id===id);if(!r||handledReqs.has(id))return;
    handledReqs.add(id);joinReqs=joinReqs.filter(x=>x.id!==id);
    const m={id:uid(),name:r.name||'New member',phone:fmtPhone(r.phone),joined:today,planId:planIdOr(r.planId),paidUntil:null,notes:'',active:true,
      ...cleanProfile({...r,admissionNo:nextAdmissionNo(),termsAt:r.terms?(r.at?ymd(new Date(r.at)):today):null,termsVersion:r.terms,termsHow:'online'})};
    state.members.push(m);
    save([doc(db,...BASE,'joinRequests',id)]);render();memberAdded(m.id);
  },
  'jr-enquiry':id=>{
    const r=joinReqs.find(x=>x.id===id);if(!r||handledReqs.has(id))return;
    handledReqs.add(id);joinReqs=joinReqs.filter(x=>x.id!==id);
    state.enquiries.push({id:uid(),name:r.name||'No name',phone:fmtPhone(r.phone),planId:planById(r.planId)?r.planId:'',received:today,lastMessaged:null,notes:''});
    save([doc(db,...BASE,'joinRequests',id)]);render();toast((r.name||'Request')+' moved to Enquiries');
  },
  'enq-member':id=>{
    const e=state.enquiries.find(x=>x.id===id);if(!e)return;
    const m={id:uid(),name:e.name||'New member',phone:fmtPhone(e.phone),joined:today,planId:planIdOr(e.planId),paidUntil:null,notes:e.notes||'',active:true};
    state.members.push(m);state.enquiries=state.enquiries.filter(x=>x.id!==id);ui.enqSel.delete(id);
    save();render();memberAdded(m.id);
  },
  'enq-delete':id=>{
    const e=state.enquiries.find(x=>x.id===id);if(!e)return;
    const i=state.enquiries.indexOf(e),sel=ui.enqSel.has(id);
    state.enquiries=state.enquiries.filter(x=>x.id!==id);ui.enqSel.delete(id);save();render();
    withUndo(`Deleted ${e.name||'the enquiry'}`,()=>{if(!state.enquiries.some(x=>x.id===id))state.enquiries.splice(Math.min(i,state.enquiries.length),0,e);if(sel)ui.enqSel.add(id);save();render()});
  },
  'enq-toggle':(id,t)=>{if(t.checked)ui.enqSel.add(id);else ui.enqSel.delete(id);refreshEnqBar()},
  'enq-all':(id,t)=>{ui.enqSel=new Set(t.checked?state.enquiries.map(e=>e.id):[]);document.querySelectorAll('[data-act=enq-toggle]').forEach(c=>c.checked=t.checked);refreshEnqBar();document.querySelector('[data-act=enq-all]')?.focus()},
  'enq-send':()=>{const ids=marketingQueue(state.enquiries,[...ui.enqSel]);if(!ids.length){toast(ui.enqSel.size?'None of them has a phone number':'Tick the people to message first');return}queue={kind:'mkt',ids,i:0,opened:0,skipped:0,sent:false};showQueue()},
  'jr-delete':id=>{
    const r=joinReqs.find(x=>x.id===id);if(!r)return;
    const i=joinReqs.indexOf(r);
    handledReqs.add(id);joinReqs=joinReqs.filter(x=>x.id!==id);render();
    withUndo(`Deleted ${r.name||'the'} request`,()=>{handledReqs.delete(id);if(!joinReqs.some(x=>x.id===id))joinReqs.splice(Math.min(i,joinReqs.length),0,r);render()},
      ()=>{const b=writeBatch(db);b.delete(doc(db,...BASE,'joinRequests',id));b.commit().catch(e=>{console.error(e);handledReqs.delete(id);joinReqs.push(r);render();toast('Couldn’t delete. Try again.')})});
  },
  'hol-add':()=>{const d=document.getElementById('hol-date').value;if(!isRealDate(d)||d<today){toast('Pick a day from today on');return}
    if(state.visitGoal.holidays.includes(d)){toast('Already a holiday');return}
    state.visitGoal=cleanGoal({...state.visitGoal,holidays:[...state.visitGoal.holidays,d]});save();render();toast(`Holiday added: ${fmtDate(d)}`)},
  'hol-del':(_,b)=>{const d=b.dataset.d;state.visitGoal=cleanGoal({...state.visitGoal,holidays:state.visitGoal.holidays.filter(x=>x!==d)});save();render();toast('Holiday removed')},
  undo:()=>{clearTimeout(undoT);const j=undoJob;undoJob=null;toastEl?.classList.remove('show');if(j)j.restore()},
  status:k=>{if(!filters().includes(k))return;ui.status=k;render();document.querySelector(`[data-act=status][data-id=${k}]`)?.focus()},
  'search-clear':()=>{ui.search='';render();document.getElementById('s-search')?.focus()},
  'remind-all':()=>{queue={ids:toRemind().map(m=>m.id),i:0,opened:0,skipped:0,sent:false};if(queue.ids.length)showQueue()},
  'seen-load':()=>{loadSeen();render()},
  'absent-all':()=>{queue={kind:'absent',ids:awayList(state.members,'absent').filter(m=>waNumber(m.phone)).map(m=>m.id),i:0,opened:0,skipped:0,sent:false};if(queue.ids.length)showQueue()},
  'absent-msg':id=>{const m=memberById(id);if(absence(m)==='absent')window.open(waLink(m,fillAbsent(m,daysAway(m))),'_blank')},
  'q-open':()=>{if(!queue)return;
    if(queue.kind==='mkt'){const e=state.enquiries.find(x=>x.id===queue.ids[queue.i]);if(!e)return;window.open(waLink(e,fillMkt(e)),'_blank')}
    else{const m=memberById(queue.ids[queue.i]);window.open(waLink(m,queue.kind==='absent'?fillAbsent(m,daysAway(m)):fillMsg(m)),'_blank')}
    queue.opened++;queue.sent=true;showQueue()},
  'q-sent':()=>{if(!queue)return;const e=state.enquiries.find(x=>x.id===queue.ids[queue.i]);if(e){e.lastMessaged=today;save()}queue.i++;queue.sent=false;showQueue()},
  'q-next':()=>{if(!queue)return;if(!queue.sent)queue.skipped++;queue.i++;queue.sent=false;showQueue()},
  'reset-msg':()=>{state.waTemplate=DEFAULT_MSG;save();render();toast('Message reset')},
  'reset-mkt':()=>{state.marketingTemplate=DEFAULT_MKT;save();render();toast('Message reset')},
  'reset-absent':()=>{state.absentTemplate=DEFAULT_ABSENT;save();render();toast('Message reset')},
  'reset-receipt':()=>{state.receiptTemplate=DEFAULT_RECEIPT;save();render();toast('Receipt reset')},
  'csv-pay':async()=>{
    if(!older.all){toast('Getting every payment…');try{await loadOlder()}catch(e){console.error(e);toast('Couldn’t load older payments. Try again when online.');return}}
    const out=[['Received on','Member','Type','Plan','Covers from','Covers to','Amount','Mode']];
    [...allPays()].sort((a,b)=>(a.date||'').localeCompare(b.date||'')).forEach(p=>{const m=memberById(p.memberId);
      out.push([p.date,m?m.name:'(deleted)',p.kind==='join'?'Joining fee':'Membership',(planById(p.planId)||{}).name||'',p.coverStart||'',p.coverEnd||'',p.amount,p.mode])});
    download('kratos-payments.csv',csv(out),'text/csv');
  },
  'csv-members':()=>{
    const out=[['Name','Phone','Plan','Joined','Paid until','Status','Current member','Admission no','Address','Second phone','Gender','Age','Guardian','Guardian phone','Experience','Goal','Health notes','Terms','Member ID']];
    const ph=x=>x?fmtPhone(x):'',terms=m=>m.termsAt?`${m.termsHow==='online'?'Online':'Paper'} ${m.termsAt}`:'';
    [...state.members].sort(byName).forEach(m=>out.push([m.name,m.phone,planOf(m).name,m.joined,m.paidUntil||'',STATUS_LABEL[statusOf(m.paidUntil,today)],m.active?'Yes':'No',
      m.admissionNo,m.address,ph(m.phone2),GENDER_LABEL[m.gender]||'',m.age,m.guardianName,ph(m.guardianPhone),m.experience,m.goal,m.health,terms(m),m.memberNo||'']));
    download('kratos-members.csv',csv(out),'text/csv');
  },
  backup:async()=>{
    if(!older.all){toast('Getting every payment…');try{await loadOlder()}catch(e){console.error(e);toast('Couldn’t load older payments. Try again when online.');return}}
    state.lastBackup=new Date().toISOString();save();const {joinKey,checkinKey,...rest}=state,file={...rest,payments:allPays()};download(`kratos-backup-${today}.json`,JSON.stringify(file,null,1),'application/json');render();toast('Backup downloaded. Keep it somewhere safe.')},
  demo:()=>{if(IS_PROD)return;if(state.members.length&&!confirm('Replace current data with sample data?'))return;loadDemo()},
  wipe:async()=>{if(!confirm('Erase ALL members and payments from your account (on every device)?'))return;if(prompt('Type ERASE to confirm')!=='ERASE')return;
    // payments outside the live window and goal progress are erased too
    let extra=[];try{await loadOlder();extra=older.all.map(p=>doc(db,...BASE,'payments',p.id));for(const x of (await getDocs(collection(db,...BASE,'stats'))).docs)extra.push(doc(db,...BASE,'stats',x.id))}catch(e){console.error(e);toast('Couldn’t reach every payment. Try again when online.');return}
    older.all=[];older.mine.clear();noteNumbers();state={...fresh(),lastMemberNo:state.lastMemberNo,joinKey:state.joinKey,checkinKey:state.checkinKey,visitGoal:state.visitGoal};ui.member=null;save(extra);render();toast('All data erased')},
};

document.addEventListener('keydown',e=>{const t=e.target;if((e.key==='Enter'||e.key===' ')&&t.matches&&t.matches('[role=button][data-act]')){e.preventDefault();t.click()}});
document.addEventListener('click',e=>{const t=e.target.closest('[data-act]');if(!t)return;opener=t;if(t.tagName==='A')e.preventDefault();const f=ACT[t.dataset.act];if(f)f(t.dataset.id,t)});
const previewMember=()=>sampleMember();
document.addEventListener('change',e=>{
  if(e.target.id==='v-day'){showDay(e.target.value);return}
  const t=e.target;
  if(t.id==='r-month'&&t.value){ui.month=t.value;render()}
  else if(t.id==='ck-screen'){state.visitGoal=cleanGoal({...state.visitGoal,screen:t.value});save();render();toast(`Welcome shows for ${state.visitGoal.screen} seconds`)}
  else if(t.id==='away-absent'||t.id==='away-gone'){const v=id=>document.getElementById(id).value;
    state.absence=cleanAbsence({absent:v('away-absent'),gone:v('away-gone')});save();render();toast(`Absent after ${state.absence.absent} days, stopped coming from ${state.absence.gone}`)}
  else if(t.id.startsWith('goal-')){
    const v=id=>document.getElementById(id),prev=state.visitGoal;
    state.visitGoal=cleanGoal({...prev,on:v('goal-on').checked,per:v('goal-per').value,n:v('goal-n').value,grace:v('goal-grace').checked,
      confetti:v('goal-confetti').checked,miles:MILESTONES.filter(m=>v('goal-mile-'+m).checked)});save();render();
    const g=state.visitGoal;
    if(t.id==='goal-per'&&g.on&&prev.per!==g.per)withUndo(`Goal is now ${PERIOD_LABEL[g.per].toLowerCase()}. Everyone's count starts again.`,()=>{state.visitGoal=prev;save();render()});
    else if(['goal-on','goal-per','goal-n'].includes(t.id))toast(g.on?`Goal set: ${g.n} ${g.n===1?'visit':'visits'} ${PERIOD_LABEL[g.per].toLowerCase()}`:'Visit goals turned off');
    else toast('Visit goals saved')}
  else if(t.id==='set-msg'){state.waTemplate=t.value.trim().slice(0,1000)||DEFAULT_MSG;save();toast('Message saved')}
  else if(t.id==='set-receipt'){state.receiptTemplate=t.value.trim().slice(0,1000)||DEFAULT_RECEIPT;save();toast('Receipt message saved')}
  else if(t.id==='set-mkt'){state.marketingTemplate=t.value.trim().slice(0,1000)||DEFAULT_MKT;save();toast('Message saved')}
  else if(t.id==='set-absent'){state.absentTemplate=t.value.trim().slice(0,1000)||DEFAULT_ABSENT;save();toast('Message saved')}
  else if(t.id==='pay-plan'){const pl=planById(t.value);if(pl){document.getElementById('pay-amount').value=pl.price;const j=document.getElementById('pay-join');if(j)j.value=pl.joinFee}paySummary(memberById(dlgMember()))}
  else if(t.id==='import-file'&&t.files[0]){
    const r=new FileReader();
    r.onload=async()=>{try{const d=sanitizeBackup(JSON.parse(r.result),fresh());
      if(!confirm(`Restore backup with ${plural(d.members.length,'member')}? This replaces ALL current data on every device.`))return;
      const keep=new Set(d.payments.map(p=>p.id));let extra=[];
      try{await loadOlder();extra=older.all.filter(p=>!keep.has(p.id)).map(p=>doc(db,...BASE,'payments',p.id))}catch(e){console.error(e);toast('Couldn’t reach every payment. Try again when online.');return}
      older.all=null;older.mine.clear();
      d.joinKey=state.joinKey;d.checkinKey=state.checkinKey;d.visitGoal=state.visitGoal;noteNumbers();d.lastMemberNo=Math.max(state.lastMemberNo,d.lastMemberNo||0);state=d;ui.member=null;save(extra);render();toast('Backup restored')}catch(_){toast('That file is not a valid backup')}};
    r.readAsText(t.files[0]);t.value='';
  }
});
document.addEventListener('input',e=>{
  const t=e.target;
  if(t.closest?.('.tpl')&&t.tagName==='TEXTAREA')fitBox(t);
  if(t.id==='s-search'){ui.search=t.value;const el=document.getElementById('s-list');if(el)el.innerHTML=memberListHtml()}
  else if(t.id==='set-msg'){const keep=state.waTemplate;state.waTemplate=t.value||DEFAULT_MSG;document.getElementById('msg-preview').textContent=fillMsg(previewMember());state.waTemplate=keep}
  else if(t.id==='set-mkt'){const keep=state.marketingTemplate;state.marketingTemplate=t.value||DEFAULT_MKT;document.getElementById('mkt-preview').textContent=fillMkt({name:'Asha'});document.getElementById('mkt-warn').hidden=t.value.includes('{name}')||!t.value.trim();state.marketingTemplate=keep}
  else if(t.id==='set-absent'){const keep=state.absentTemplate;state.absentTemplate=t.value||DEFAULT_ABSENT;document.getElementById('absent-preview').textContent=fillAbsent(previewMember(),state.absence.absent+2);state.absentTemplate=keep}
  else if(t.id==='set-receipt'){const s=previewMember(),keep=state.receiptTemplate;state.receiptTemplate=t.value||DEFAULT_RECEIPT;document.getElementById('receipt-preview').textContent=fillReceipt(s,{amount:planOf(s).price,date:today,mode:'UPI',coverEnd:s.paidUntil,planId:planOf(s).id});state.receiptTemplate=keep}
  else if(['pay-amount','pay-join','pay-date'].includes(t.id))paySummary(memberById(dlgMember()));
});

/* ---------- start ---------- */
function applyTheme(){
  const r=document.documentElement.style;
  [['--accent',THEME.accent],['--accent-dark',THEME.accentDark],['--accent-soft',THEME.accentText]].forEach(([k,v])=>{if(/^#[0-9a-f]{6}$/i.test(v||''))r.setProperty(k,v)});
  if(/^#[0-9a-f]{6}$/i.test(THEME.accent||''))document.querySelector('meta[name=theme-color]').setAttribute('content',THEME.accent);
  document.getElementById('brand').textContent=THEME.logoText||GYM;
  document.title=GYM+(ENV&&!IS_PROD?' ('+ENV.name+')':'');
}
function refreshDay(){
  const t=ymd(new Date());if(t===today)return;
  const wasMonth=ui.month===thisMonth;
  today=t;thisMonth=t.slice(0,7);
  if(relistenVisits)relistenVisits();
  loadSeen();
  if(wasMonth)ui.month=thisMonth;
  if(phase==='ready')softRender();
}
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')refreshDay()});
window.addEventListener('focus',refreshDay);
setInterval(refreshDay,60000);
window.addEventListener('online',()=>{if(phase==='ready')loadSeen();if(retryT)scheduleResync(true);if(phase!=='ready')render();else if(tab==='settings')softRender()});
window.addEventListener('offline',()=>{if(phase!=='ready')render();else if(tab==='settings')softRender()});
(async()=>{
  applyTheme();
  if(ENV&&!IS_PROD)document.getElementById('envtag').innerHTML=`<span class="envtag">${esc(ENV.name.toUpperCase())}</span>`;
  if(!ENV||!ENV.firebase||!ENV.firebase.apiKey||ENV.firebase.apiKey.startsWith('REPLACE')){phase='noconfig';render();return}
  const cfg={...ENV.firebase};
  // Sign in through this site's own /__/auth handler (Firebase Hosting) so redirects work in Safari/iOS PWAs
  if(!/^(localhost|127\.0\.0\.1)$/.test(location.hostname))cfg.authDomain=location.hostname;
  const app=fbApp=initializeApp(cfg);
  startAppCheck(app,siteKey(ENV));   // before Firestore, so its requests carry App Check tokens
  auth=getAuth(app);
  db=initializeFirestore(app,{localCache:persistentLocalCache({tabManager:persistentMultipleTabManager()})});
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
