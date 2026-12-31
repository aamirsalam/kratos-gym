// Public check-in page (checkin.html?k=<checkinKey>), opened from the QR code at the gym door. No sign-in:
// members type their member ID once; after that the scan alone checks them in, and a second scan offers Check out. firestore.rules accept the visit
// (and its check-out time, once) with the current check-in key. The page never reads member data: it only gets
// a first name by a hashed id (see visits.js), so it shows nothing else about anyone.
import {initializeApp} from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-app.js';
import {initializeFirestore,doc,getDoc,setDoc,updateDoc,serverTimestamp} from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-firestore.js';
import {startAppCheck,siteKey} from './appcheck.js';
import {visitIdNo,memberNoOf,dayOf,keyHash,greetId} from './visits.js';
import {goalOf,nextStats,progress} from './goals.js';
import {winBlock,celebrate} from './wins.js';

const STUDIO='kratos',SAVED='kratos-checkin-id',OUT='kratos-checkin-out',IN='kratos-checkin-in',NAME='kratos-checkin-name';
const ENV=window.KRATOS_ENV||null;
const main=document.getElementById('main');
const qs=new URLSearchParams(location.search),key=qs.get('k')||'';
// &desk=1: a shared phone at the counter. It keeps no ID and clears itself for the next member.
const DESK=qs.get('desk')==='1';
// A success screen goes back to the form, so an old screen can't be shown as today's: after 15 s on the desk
// phone, and after the time the gym set in Settings (10 to 60 s, 30 by default) on a member's own phone.
let resetMs=DESK?15000:30000;
// A phone that knows its member shows a welcome card for this long before saving, so "Not you?" on a borrowed
// phone is in time. The key and name are looked up meanwhile. A page that wakes up later than STALE_MS after the
// scan (a locked phone, opened at home) saves nothing.
const HOLD_MS=1200,STALE_MS=60000;
// On a member's own phone the code also leaves the address bar once used, so a reload or a restored tab at home
// can't check anyone in: it asks for a new scan.
const remember=(n,name)=>{if(DESK)return;localStorage.setItem(SAVED,String(n));localStorage.setItem(NAME,name);history.replaceState(null,'',location.pathname)};
const el=(tag,props={},...kids)=>{const e=Object.assign(document.createElement(tag),props);e.append(...kids);return e};
const time=()=>el('time',{textContent:new Date().toLocaleTimeString('en-IN',{hour:'numeric',minute:'2-digit'})});
const wait=(p,ms,code='timeout')=>Promise.race([p,new Promise((_,r)=>setTimeout(()=>r({code}),ms))]);

// one short line under a successful check-in; it changes daily so regulars don't read the same one every visit
const CHEERS=['Have a strong session.','You showed up. The hard part is done.','One more day in the book.','Train well, and drink water between sets.',
  'Good to see you again.','Glad you came in today.','Enjoy the session.','Warm up well before you lift.','Every visit counts.','Keep a steady pace today.'];
const cheer=()=>el('p',{className:'cheer',textContent:CHEERS[Math.floor(Date.now()/864e5)%CHEERS.length]});

// the ring on top of a card: turning while it works, a green tick once it is saved
const mark=ok=>{const m=el('div',{className:ok?'mark ok':'mark',ariaHidden:'true'});
  if(ok)m.innerHTML='<svg viewBox="0 0 24 24"><path d="m6 12.5 4 4 8-9"/></svg>';return m};
// ok: a tick and a green heading for a successful check-in; other screens keep a plain heading.
// After the welcome card, the result fills the same card, so nothing jumps.
function screen(title,ok,...text){
  main.querySelector('form')?.remove();
  let card=main.querySelector('.done');
  if(!card||!card.classList.contains('wait')){card?.remove();card=el('div',{role:'status'});main.append(card)}
  card.className=ok?'done ok':'done';
  card.replaceChildren(...(ok?[mark(true)]:[]),el('h1',{textContent:title}),...text);
}
const oldCode=()=>screen('Scan the code at the door',false,el('p',{textContent:'This link is out of date.'}));
async function start(){
  if(!ENV||!ENV.firebase||!ENV.firebase.apiKey||ENV.firebase.apiKey.startsWith('REPLACE'))
    return screen('Not set up yet',false,el('p',{textContent:'Sign the book at the desk today.'}));
  if(!key)return screen('Scan the code at the door',false,el('p',{textContent:'Scan it again to check in or out.'}));
  if(!/^[A-Za-z0-9]{24}$/.test(key))return oldCode();
  const fb=initializeApp(ENV.firebase);
  startAppCheck(fb,siteKey(ENV));   // so check-in keeps working once App Check is enforced on Firestore
  const db=initializeFirestore(fb,{});
  // The gym publishes a hash of the current key, so an old printed code is caught before anyone types,
  // and a refused write with a current key can only mean "already done today". null: couldn't check.
  let current=null,goal=null;
  const load=async()=>{try{
    const snap=await wait(getDoc(doc(db,'studios',STUDIO,'public','checkin')),5000);
    current=snap.exists()&&snap.data().keyHash===await keyHash(key);
    if(current)goal=goalOf(snap.data().goal);   // visit goals, when the gym has turned them on
    const sec=Math.round(Number(current&&snap.data().screen));
    if(!DESK&&sec>=10&&sec<=60)resetMs=sec*1000;
  }catch(e){}};
  let ready=load();

  let mode='in', timer=0;
  const err=el('p',{className:'err',id:'c-err',role:'alert'});err.hidden=true;
  const id=el('input',{type:'text',id:'c-id',maxLength:6,autocomplete:'off',inputMode:'numeric',pattern:'[0-9]*',enterKeyHint:'go',required:true});
  const btn=el('button',{type:'submit'});
  const h1=el('h1'), hint=el('p',{textContent:'This phone remembers your ID for next time.'});
  const swap=el('button',{type:'button',className:'link'});
  const form=el('form',{noValidate:true},h1,hint,el('label',{className:'field'},el('span',{textContent:'Member ID'}),id),err,btn,swap);
  const btnText=()=>mode==='in'?"I'm here":'Check out';
  // the check-in form, or the check-out form: same field, its own heading, button and way back
  function show(m){
    clearTimeout(timer);mode=m;main.querySelector('.done')?.remove();
    h1.textContent=m==='in'?'Check in':'Check out';hint.hidden=DESK||m!=='in';
    btn.disabled=false;btn.textContent=btnText();
    swap.textContent=m==='in'?'Check out':'Back to check in';swap.dataset.go=m==='in'?'out':'in';
    id.value=DESK?'':localStorage.getItem(SAVED)||'';clearErr();
    if(!form.isConnected)main.append(form);
    if(!id.value||m!=='in')id.focus();
  }
  swap.addEventListener('click',()=>show(mode==='in'?'out':'in'));
  // after a result the next member (desk) or the same member tomorrow starts on the check-in form
  const later=()=>{timer=setTimeout(()=>show('in'),resetMs)};
  const clearErr=()=>{err.hidden=true;id.removeAttribute('aria-invalid');id.removeAttribute('aria-describedby')};
  const fail=(text,bad)=>{err.textContent=text;err.hidden=false;btn.disabled=false;btn.textContent=btnText();
    if(bad){id.setAttribute('aria-invalid','true');id.setAttribute('aria-describedby','c-err');id.focus()}
    else{id.removeAttribute('aria-invalid');id.removeAttribute('aria-describedby')}};
  const done=(...a)=>{screen(...a);later()};
  // for a member's own phone: forget the remembered ID, for when someone else is using it
  const notMe=()=>{if(DESK)return [];const b=el('button',{type:'button',className:'link',textContent:'Not you?'});b.dataset.act='not-me';
    b.addEventListener('click',()=>{localStorage.removeItem(SAVED);localStorage.removeItem(NAME);show('in')});return [b]};
  // already checked in today: one tap checks out, on the same card
  const outButton=n=>{const b=el('button',{type:'button',className:'main',textContent:'Check out'});b.dataset.act='checkout';
    const say=el('p',{className:'err',role:'alert'});say.hidden=true;
    b.addEventListener('click',()=>{const other=main.querySelector('.done [data-act=not-me]');
      say.hidden=true;b.disabled=true;b.textContent='Checking out…';if(other)other.style.visibility='hidden';
      go('out',n,text=>{say.textContent=text;say.hidden=false;b.disabled=false;b.textContent='Check out';if(other)other.style.visibility=''})});
    return [say,b]};
  const outDay=n=>`${dayOf(Date.now())}_${n}`;
  // first name for this ID under the current code; '' when no member has it
  const nameOf=async n=>{const s=await wait(getDoc(doc(db,'studios',STUDIO,'greet',await greetId(key,n))),15000);
    return s.exists()&&typeof s.data().n==='string'?s.data().n.slice(0,30):''};
  // Visit goal progress: one read, and one write after a new visit. A slow or refused write only means no
  // progress is shown; the check-in itself has already been saved.
  const statsRef=async n=>doc(db,'studios',STUDIO,'stats',await greetId(key,n));
  async function goalAfter(n,count){
    if(!goal)return null;
    try{
      const ref=await statsRef(n),snap=await wait(getDoc(ref),6000),old=snap.exists()?snap.data():null,day=dayOf(Date.now());
      const before=progress(old,day,goal),step=count?nextStats(old,day,n,goal):null;
      if(!step)return {before,after:before};
      await wait(setDoc(ref,{...step.stats,key}),6000);
      return {before,after:progress(step.stats,day,goal),won:step.won,milestone:step.milestone};
    }catch(x){return null}
  }

  form.addEventListener('submit',async e=>{
    e.preventDefault();
    if(btn.disabled)return;
    const n=memberNoOf(id.value);
    if(!n)return fail('Enter your member ID, using numbers only.',true);
    if(!navigator.onLine)return fail('No internet. Try again.');
    clearErr();btn.disabled=true;btn.textContent=mode==='in'?'Checking in…':'Checking out…';
    go(mode,n,fail);
  });

  // Saves the check-in or check-out and shows the result. fail(text,bad) says what went wrong where the member is
  // looking; bad: the ID itself is the problem. before(name) runs just before saving; false stops it.
  async function go(mode,n,fail,before){
    const look=nameOf(n);look.catch(()=>{});
    await ready;
    if(current===false)return oldCode();
    let name;
    try{name=await look}catch(x){return fail('No internet. Try again.')}
    if(!name)return fail(`No member has ID ${n}. Check the number, or ask at the desk.`,true);
    if(before&&!await before(name))return;
    if(!navigator.onLine)return fail('No internet. Try again.');
    const ref=doc(db,'studios',STUDIO,'visits',visitIdNo(dayOf(Date.now()),n));
    try{
      if(mode==='in'){
        await wait(setDoc(ref,{no:n,at:serverTimestamp(),how:'qr',key}),15000);
        remember(n,name);
        if(!DESK)localStorage.setItem(IN,outDay(n));
        const g=await goalAfter(n,true);
        done(`Hearty welcome ${name}`,true,el('p',{textContent:"You're checked in."}),time(),...(g?[winBlock(g)]:[]),cheer(),...notMe());
        if(g)celebrate(main.querySelector('.done'),g,goal);
      }else{
        await wait(updateDoc(ref,{out:serverTimestamp(),key}),15000);
        remember(n,name);
        if(!DESK)localStorage.setItem(OUT,outDay(n));
        done(`See you next time, ${name}`,true,el('p',{textContent:"You're checked out."}),time());
      }
    }catch(x){
      const c=x&&x.code;
      if(mode==='out'&&c==='not-found')return fail(`No check-in today for ID ${n}.`,true);
      if(c==='permission-denied'){
        if(current===null)return fail('Couldn’t do that. Scan the code at the door again.');
        remember(n,name);
        if(!DESK)localStorage.setItem(IN,outDay(n));
        const g=mode==='in'?await goalAfter(n,false):null;
        const left=mode==='out'||(!DESK&&localStorage.getItem(OUT)===outDay(n));
        const info=[el('p',{textContent:`${name}, you checked ${left?'out':'in'} earlier today.`}),...(g?[winBlock(g)]:[])];
        if(DESK)done(left?'Already checked out':'Already checked in',false,...info);
        else if(left)done('Already checked out',false,...info,...notMe());
        // no timer: the Check out button stays until it is used
        else screen("You're checked in",true,...info,...outButton(n),...notMe());
        if(g)celebrate(main.querySelector('.done'),g,goal);
      }else fail('No internet. Try again.');
    }
  }

  // A phone that knows its member: the scan is enough. The card greets them, waits a moment for "Not you?",
  // then checks them in. A second scan the same day has nothing new to save, so it doesn't wait.
  function welcome(n){
    const again=localStorage.getItem(IN)===outDay(n),scanned=Date.now();
    let cancelled=false,endHold;
    const hold=new Promise(r=>{endHold=r;setTimeout(r,again?0:HOLD_MS)});
    // locked or pocketed right after the scan: save now, before the browser puts the page to sleep
    const hide=()=>{if(document.visibilityState==='hidden')endHold()};
    document.addEventListener('visibilitychange',hide);
    const h=el('h1'),greet=name=>{h.textContent=name?`Hi ${name}`:`Member ${n}`};greet(localStorage.getItem(NAME));
    const other=notMe();other[0].addEventListener('click',()=>{cancelled=true});
    main.querySelector('form,.done')?.remove();
    main.append(el('div',{className:'done wait',role:'status'},mark(false),h,
      el('p',{textContent:again?'One moment…':'Checking you in…'}),el('p',{className:'who'},'Member ID ',el('b',{textContent:String(n)})),...other));
    go('in',n,(text,bad)=>{
      if(cancelled)return;
      if(bad){show('in');return fail(text,true)}
      const b=el('button',{type:'button',className:'main',textContent:'Try again'});b.dataset.act='retry';
      b.addEventListener('click',()=>{if(current===null)ready=load();welcome(n)});
      screen("Couldn't check you in",false,el('p',{textContent:text}),b,...notMe());
    },async name=>{
      if(!cancelled)greet(name);
      await hold;document.removeEventListener('visibilitychange',hide);
      if(cancelled)return false;
      if(Date.now()-scanned>STALE_MS){screen('Scan the code at the door',false,el('p',{textContent:'Scan it again to check in or out.'}));return false}
      other[0].style.visibility='hidden';   // too late to stop it now; the space stays so nothing moves
      return true;
    });
  }

  const known=DESK?0:memberNoOf(localStorage.getItem(SAVED)||'');
  if(known)return welcome(known);
  await ready;
  if(current===false)return oldCode();
  show('in');
}
start();
