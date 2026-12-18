// Public check-in page (checkin.html?k=<checkinKey>), opened from the QR code at the gym door. No sign-in:
// it only adds today's visit for a mobile number, which firestore.rules accept with the current check-in key.
// It never reads member data, so it cannot show names; the owner matches numbers to members in the app.
import {initializeApp} from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-app.js';
import {initializeFirestore,doc,getDoc,setDoc,serverTimestamp} from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-firestore.js';
import {visitId,phone10,dayOf,keyHash,greetId} from './visits.js';

const STUDIO='kratos',SAVED='kratos-checkin-phone';
const ENV=window.KRATOS_ENV||null;
const main=document.getElementById('main');
const qs=new URLSearchParams(location.search),key=qs.get('k')||'';
// &desk=1: a shared phone at the counter. It keeps no number and clears itself for the next member.
const DESK=qs.get('desk')==='1';
const remember=n=>{if(!DESK)localStorage.setItem(SAVED,n)};
const el=(tag,props={},...kids)=>{const e=Object.assign(document.createElement(tag),props);e.append(...kids);return e};
const time=()=>el('time',{textContent:new Date().toLocaleTimeString('en-IN',{hour:'numeric',minute:'2-digit'})});

// one short line under a successful check-in; it changes daily so regulars don't read the same one every visit
const CHEERS=['Have a strong session.','You showed up. The hard part is done.','One more day in the book.','Train well, and drink water between sets.',
  'Good to see you again.','Glad you came in today.','Enjoy the session.','Warm up well before you lift.','Every visit counts.','Keep a steady pace today.'];
const cheer=()=>el('p',{className:'cheer',textContent:CHEERS[Math.floor(Date.now()/864e5)%CHEERS.length]});

// ok: green heading for a successful check-in; other screens keep a plain heading
function screen(title,ok,...text){
  main.querySelector('form,.done')?.remove();
  main.append(el('div',{className:ok?'done ok':'done',role:'status'},el('h1',{textContent:title}),...text));
}
const oldCode=()=>screen('Scan the code at the door',false,el('p',{textContent:'This link is out of date.'}));
const last4=n=>el('b',{textContent:'••••'+n.slice(-4)});

async function start(){
  if(!ENV||!ENV.firebase||!ENV.firebase.apiKey||ENV.firebase.apiKey.startsWith('REPLACE'))
    return screen('Not set up yet',false,el('p',{textContent:'Sign the book at the desk today.'}));
  if(!/^[A-Za-z0-9]{24}$/.test(key))return oldCode();
  const db=initializeFirestore(initializeApp(ENV.firebase),{});
  // The gym publishes a hash of the current key, so an old printed code is caught before anyone types,
  // and a refused write with a current key can only mean "already in today". null: couldn't check.
  let current=null;
  try{
    const snap=await Promise.race([getDoc(doc(db,'studios',STUDIO,'public','checkin')),new Promise((_,r)=>setTimeout(()=>r(new Error('timeout')),5000))]);
    current=snap.exists()&&snap.data().keyHash===await keyHash(key);
  }catch(e){}
  if(current===false)return oldCode();

  const err=el('p',{className:'err',id:'c-err',role:'alert'});err.hidden=true;
  const phone=el('input',{type:'tel',id:'c-phone',maxLength:20,autocomplete:'tel',inputMode:'tel',required:true,value:DESK?'':localStorage.getItem(SAVED)||''});
  const btn=el('button',{type:'submit',textContent:"I'm here"});
  const label=el('label',{className:'field'},el('span',{textContent:'Mobile number'}),phone);
  const form=el('form',{noValidate:true},
    el('h1',{textContent:'Check in'}),
    ...DESK?[]:[el('p',{textContent:'This phone remembers your number for next time.'})],
    label,err,btn);
  main.append(form);
  if(!phone.value)phone.focus();
  const next=()=>{if(!DESK)return;setTimeout(()=>{main.querySelector('.done')?.remove();phone.value='';btn.disabled=false;btn.textContent="I'm here";main.append(form);phone.focus()},8000)};

  const fail=(text,bad)=>{err.textContent=text;err.hidden=false;btn.disabled=false;btn.textContent="I'm here";
    if(bad){phone.setAttribute('aria-invalid','true');phone.setAttribute('aria-describedby','c-err');phone.focus()}
    else{phone.removeAttribute('aria-invalid');phone.removeAttribute('aria-describedby')}};

  form.addEventListener('submit',async e=>{
    e.preventDefault();
    if(btn.disabled)return;
    const n=phone10(phone.value);
    if(!n)return fail('Enter your 10-digit mobile number.',true);
    if(!navigator.onLine)return fail('No internet. Try again.');
    err.hidden=true;btn.disabled=true;btn.textContent='Checking in…';
    try{
      // look up the first name while the visit saves; no name (or no answer in 3 s) keeps the plain heading
      const hello=greetId(key,n).then(id=>Promise.race([getDoc(doc(db,'studios',STUDIO,'greet',id)),new Promise(r=>setTimeout(r,3000))]))
        .then(s=>s&&s.exists()&&typeof s.data().n==='string'?s.data().n.slice(0,30):'').catch(()=>'');
      const write=setDoc(doc(db,'studios',STUDIO,'visits',visitId(dayOf(Date.now()),n)),{phone:n,at:serverTimestamp(),how:'qr',key});
      await Promise.race([write,new Promise((_,r)=>setTimeout(()=>r({code:'timeout'}),15000))]);
      remember(n);
      const name=await hello;
      // the name already confirms the number, so it is shown only when there is no name
      screen(name?`Hello ${name}`:"You're in",true,name?el('p',{textContent:"You're checked in."}):el('p',{},'Checked in with ',last4(n),'.'),time(),cheer());
      next();
    }catch(x){
      if(x&&x.code==='permission-denied'){
        if(current===null)return fail('Couldn’t check you in. Scan the code at the door again.');
        remember(n);
        screen('Already checked in',false,el('p',{},'You checked in today with ',last4(n),'.'));
        next();
      }else fail('No internet. Try again.');
    }
  });
}
start();
