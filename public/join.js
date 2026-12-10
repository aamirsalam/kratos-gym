// Public join page (join.html?k=<joinKey>). No sign-in: it only creates a join request, which
// firestore.rules accept when the key matches the gym's current joinKey. The owner approves it in the app.
import {initializeApp} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {initializeFirestore,doc,setDoc,serverTimestamp} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const STUDIO='kratos';
const ENV=window.KRATOS_ENV||null;
const main=document.getElementById('main');
const key=new URLSearchParams(location.search).get('k')||'';
const waNumber=p=>{let n=(p||'').replace(/\D/g,'').replace(/^0+/,'');if(n.length===10)n='91'+n;return n.length>=11?n:''};
const randomId=()=>{const a='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';return [...crypto.getRandomValues(new Uint8Array(20))].map(b=>a[b%62]).join('')};
const el=(tag,props={},...kids)=>{const e=Object.assign(document.createElement(tag),props);e.append(...kids);return e};

function message(title,text){
  main.querySelector('form,.done')?.remove();
  main.append(el('div',{className:'done'},el('h1',{textContent:title}),el('p',{textContent:text})));
}

function start(){
  if(!ENV||!ENV.firebase||!ENV.firebase.apiKey||ENV.firebase.apiKey.startsWith('REPLACE'))
    return message('Not set up yet','This page is not connected to the gym yet. Ask at the desk.');
  if(!/^[A-Za-z0-9]{24}$/.test(key))
    return message('Scan the code at the desk','Open this page by scanning the QR code at Kratos Gym.');
  const db=initializeFirestore(initializeApp(ENV.firebase),{});

  const err=el('p',{className:'err',id:'j-err',role:'alert'});err.hidden=true;
  const name=el('input',{type:'text',id:'j-name',maxLength:100,autocomplete:'name',autocapitalize:'words',spellcheck:false,required:true});
  const phone=el('input',{type:'tel',id:'j-phone',maxLength:20,autocomplete:'tel',inputMode:'tel',required:true});
  const consent=el('input',{type:'checkbox',id:'j-consent'});
  const trap=el('input',{type:'text',id:'j-web',tabIndex:-1,autocomplete:'off'});
  const btn=el('button',{type:'submit',textContent:'Send request'});
  const form=el('form',{noValidate:true},
    el('h1',{textContent:'Join Kratos Gym'}),
    el('p',{textContent:'Send your name and number. The desk adds you and takes your first payment.'}),
    el('label',{className:'field'},el('span',{textContent:'Full name'}),name),
    el('label',{className:'field'},el('span',{textContent:'Mobile number'}),phone),
    el('label',{className:'check'},consent,el('span',{textContent:'Kratos Gym may message me on WhatsApp about my membership.'})),
    el('div',{className:'trap',ariaHidden:'true'},el('label',{},'Website',trap)),
    err,btn);
  main.append(form);

  const fields=[name,phone,consent];
  const fail=(text,bad)=>{err.textContent=text;err.hidden=false;btn.disabled=false;btn.textContent='Send request';
    fields.forEach(f=>{if(f===bad){f.setAttribute('aria-invalid','true');f.setAttribute('aria-describedby','j-err')}else{f.removeAttribute('aria-invalid');f.removeAttribute('aria-describedby')}});bad?.focus()};
  const done=n=>{
    form.remove();
    const t=new Date().toLocaleString('en-IN',{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'});
    main.append(el('div',{className:'done',role:'status'},el('h1',{textContent:'Request sent'}),
      el('p',{textContent:`Thanks, ${n}. Show this screen at the desk.`}),el('time',{textContent:t})));
  };

  form.addEventListener('submit',async e=>{
    e.preventDefault();
    if(btn.disabled)return;
    const n=name.value.trim().replace(/\s+/g,' '),p=phone.value.trim();
    if(!n)return fail('Enter your name.',name);
    if(!waNumber(p))return fail('Enter a 10-digit mobile number.',phone);
    if(!consent.checked)return fail('Tick the box so the gym can message you.',consent);
    if(trap.value)return done(n);                       // bots fill the hidden field; people never see it
    if(!navigator.onLine)return fail('No internet. Try again.');
    err.hidden=true;btn.disabled=true;btn.textContent='Sending…';
    try{
      const write=setDoc(doc(db,'studios',STUDIO,'joinRequests',randomId()),{name:n,phone:p,consent:true,key,createdAt:serverTimestamp()});
      await Promise.race([write,new Promise((_,r)=>setTimeout(()=>r({code:'timeout'}),15000))]);
      done(n);
    }catch(x){
      if(x&&x.code==='permission-denied')fail('This code is out of date. Ask at the desk for the new one.');
      else fail('No internet. Try again.');
    }
  });
}
start();
