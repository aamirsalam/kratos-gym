// Public join page (join.html?k=<joinKey>). No sign-in: it only creates a join request, which
// firestore.rules accept when the key matches the gym's current joinKey. The owner approves it in the app.
import {initializeApp} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {initializeFirestore,doc,getDoc,setDoc,serverTimestamp} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import {waNumber,randomKey} from './billing.js';

const STUDIO='kratos';
const ENV=window.KRATOS_ENV||null;
const main=document.getElementById('main');
const key=new URLSearchParams(location.search).get('k')||'';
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
  const plan=el('select',{id:'j-plan'},el('option',{value:'',textContent:'Not sure yet, just asking',selected:true}));
  const trap=el('input',{type:'text',id:'j-web',tabIndex:-1,autocomplete:'off'});
  const btn=el('button',{type:'submit',textContent:'Send request'});
  const form=el('form',{noValidate:true},
    el('h1',{textContent:'Join Kratos Gym'}),
    el('p',{textContent:'Send your name, number and plan. The desk adds you and takes your first payment.'}),
    el('label',{className:'field'},el('span',{textContent:'Full name'}),name),
    el('label',{className:'field'},el('span',{textContent:'Mobile number'}),phone),
    el('label',{className:'field'},el('span',{textContent:'Plan'}),plan),
    el('div',{className:'trap',ariaHidden:'true'},el('label',{},'Website',trap)),
    err,btn);
  main.append(form);
  // Plans come from the gym's public plan list. If it can't load, "Not sure yet" is still a valid answer.
  const rupee=n=>'₹'+Number(n).toLocaleString('en-IN');
  Promise.race([getDoc(doc(db,'studios',STUDIO,'public','plans')),new Promise((_,r)=>setTimeout(()=>r(new Error('timeout')),5000))]).then(snap=>{
    const list=snap.exists()&&Array.isArray(snap.data().plans)?snap.data().plans:[];
    plan.prepend(...list.filter(x=>x&&typeof x.id==='string'&&x.id).slice(0,20).map(x=>el('option',{value:x.id,textContent:`${String(x.name||'').slice(0,50)}, ${rupee(x.price)}`})));
  }).catch(()=>{});

  const fields=[name,phone,plan];
  const fail=(text,bad)=>{err.textContent=text;err.hidden=false;(bad?bad.closest('label'):btn).insertAdjacentElement(bad?'afterend':'beforebegin',err);btn.disabled=false;btn.textContent='Send request';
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
    if(trap.value)return done(n);                       // bots fill the hidden field; people never see it
    if(!navigator.onLine)return fail('No internet. Try again.');
    err.hidden=true;btn.disabled=true;btn.textContent='Sending…';
    try{
      const write=setDoc(doc(db,'studios',STUDIO,'joinRequests',randomKey(20)),{name:n,phone:p,planId:plan.value,key,createdAt:serverTimestamp()});
      await Promise.race([write,new Promise((_,r)=>setTimeout(()=>r({code:'timeout'}),15000))]);
      done(n);
    }catch(x){
      if(x&&x.code==='permission-denied')fail('This code is out of date. Ask at the desk for the new one.');
      else fail('No internet. Try again.');
    }
  });
}
start();
