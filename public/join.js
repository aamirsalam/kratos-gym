// Public join page (join.html?k=<joinKey>). No sign-in: it only creates a join request, which
// firestore.rules accept when the key matches the gym's current joinKey. The owner approves it in the app.
import {initializeApp} from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-app.js';
import {initializeFirestore,doc,getDoc,setDoc,serverTimestamp} from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-firestore.js';
import {startAppCheck,siteKey} from './appcheck.js';
import {waNumber,randomKey} from './billing.js';
import {normPhone,cleanProfile,TERMS,TERMS_VERSION} from './fields.js';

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
  const fb=initializeApp(ENV.firebase);
  startAppCheck(fb,siteKey(ENV));   // App Check: only this site can send join requests, not a script with the key
  const db=initializeFirestore(fb,{});

  const err=el('p',{className:'err',id:'j-err',role:'alert'});err.hidden=true;
  const name=el('input',{type:'text',id:'j-name',maxLength:100,autocomplete:'name',autocapitalize:'words',spellcheck:false,required:true});
  const phone=el('input',{type:'tel',id:'j-phone',maxLength:20,autocomplete:'tel',inputMode:'tel',required:true});
  const phone2=el('input',{type:'tel',id:'j-phone2',maxLength:20,inputMode:'tel',autocomplete:'off'});
  const gender=el('select',{id:'j-gender',autocomplete:'sex'},...[['','Prefer not to say'],['male','Male'],['female','Female'],['other','Other']].map(([v,t])=>el('option',{value:v,textContent:t})));
  const age=el('input',{type:'number',id:'j-age',min:5,max:100,inputMode:'numeric',autocomplete:'off'});
  const address=el('textarea',{id:'j-address',rows:2,maxLength:300,autocomplete:'street-address'});
  const guardian=el('input',{type:'text',id:'j-guardian',maxLength:100,autocapitalize:'words',autocomplete:'off'});
  const guardianPhone=el('input',{type:'tel',id:'j-guardian-phone',maxLength:20,inputMode:'tel',autocomplete:'off'});
  const plan=el('select',{id:'j-plan'},el('option',{value:'',textContent:'Not sure yet, just asking',selected:true}));
  const experience=el('input',{type:'text',id:'j-experience',maxLength:100,placeholder:'For example: none, 1 year'});
  const goal=el('input',{type:'text',id:'j-goal',maxLength:200,placeholder:'For example: lose weight, build strength'});
  const health=el('textarea',{id:'j-health',rows:2,maxLength:500});
  const terms=el('input',{type:'checkbox',id:'j-terms',required:true,ariaLabel:'I agree to the terms and conditions'});
  const trap=el('input',{type:'text',id:'j-web',tabIndex:-1,autocomplete:'off'});
  const btn=el('button',{type:'submit',textContent:'Send request'});
  const field=(label,input,hint)=>el('label',{className:'field'},el('span',{textContent:label}),input,...(hint?[el('small',{textContent:hint})]:[]));
  const group=(legend,...kids)=>el('fieldset',{},el('legend',{textContent:legend}),...kids);
  const pair=(...kids)=>el('div',{className:'pair'},...kids);
  // The terms open over the form. Agree there, or close them and tick the box on the page.
  const sheetTitle=el('h2',{id:'j-terms-title',textContent:'Terms and conditions',tabIndex:-1,autofocus:true});
  const sheet=el('dialog',{id:'j-terms-dlg'},sheetTitle,
    el('div',{className:'terms',id:'j-terms-box',role:'region',ariaLabel:'Terms and conditions',tabIndex:0},el('ol',{},...TERMS.map(t=>el('li',{textContent:t})))),
    el('div',{className:'sheet-btns'},el('button',{type:'button',className:'quiet',textContent:'Close',onclick:()=>sheet.close()}),
      el('button',{type:'button',textContent:'I agree',onclick:()=>{terms.checked=true;terms.dispatchEvent(new Event('change'));sheet.close()}})));
  sheet.setAttribute('aria-labelledby','j-terms-title');
  sheet.addEventListener('click',e=>{if(e.target===sheet)sheet.close()});   // a tap outside
  const openTerms=el('button',{type:'button',className:'link',id:'j-terms-open',textContent:'terms and conditions',ariaHasPopup:'dialog',onclick:()=>{sheet.showModal();sheet.querySelector('.terms').scrollTop=0}});
  const form=el('form',{noValidate:true},
    el('h1',{textContent:'Join Kratos Gym'}),
    el('p',{textContent:'Send your details, then pay at the desk.'}),
    group('You',field('Full name',name),field('Mobile number',phone),
      pair(field('Gender (optional)',gender),field('Age (optional)',age)),field('Second phone (optional)',phone2),field('Address (optional)',address)),
    group('Guardian',el('p',{className:'note',textContent:'A parent or someone we can call.'}),
      field('Name (optional)',guardian),field('Mobile number (optional)',guardianPhone)),
    group('Training',field('Plan',plan),field('Gym experience (optional)',experience),field('Goal (optional)',goal),
      field('Health notes (optional)',health,'Injuries, conditions or medicines.')),
    group('Terms',el('div',{className:'tickrow'},terms,el('p',{},el('label',{htmlFor:'j-terms',textContent:'I agree to the'}),' ',openTerms))),
    el('div',{className:'trap',ariaHidden:'true'},el('label',{},'Website',trap)),
    err,btn);
  main.append(form,sheet);
  // Plans come from the gym's public plan list. If it can't load, "Not sure yet" is still a valid answer.
  const rupee=n=>'₹'+Number(n).toLocaleString('en-IN');
  Promise.race([getDoc(doc(db,'studios',STUDIO,'public','plans')),new Promise((_,r)=>setTimeout(()=>r(new Error('timeout')),5000))]).then(snap=>{
    const list=snap.exists()&&Array.isArray(snap.data().plans)?snap.data().plans:[];
    plan.prepend(...list.filter(x=>x&&typeof x.id==='string'&&x.id).slice(0,20).map(x=>el('option',{value:x.id,textContent:`${String(x.name||'').slice(0,50)}, ${rupee(x.price)}`})));
  }).catch(()=>{});

  const fields=[name,phone,phone2,gender,age,address,guardian,guardianPhone,plan,experience,goal,health,terms];
  const fail=(text,bad)=>{err.textContent=text;err.hidden=false;(bad?bad.closest('.tickrow,label.field'):btn).insertAdjacentElement(bad?'afterend':'beforebegin',err);btn.disabled=false;btn.textContent='Send request';
    fields.forEach(f=>{if(f===bad){f.setAttribute('aria-invalid','true');f.setAttribute('aria-describedby','j-err')}else{f.removeAttribute('aria-invalid');f.removeAttribute('aria-describedby')}});bad?.focus()};
  terms.addEventListener('change',()=>{if(terms.checked&&terms.hasAttribute('aria-invalid')){err.hidden=true;terms.removeAttribute('aria-invalid');terms.removeAttribute('aria-describedby')}});
  const done=n=>{
    form.remove();
    const t=new Date().toLocaleString('en-IN',{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'});
    main.append(el('div',{className:'done ok',role:'status'},el('h1',{textContent:'Request sent'}),
      el('p',{textContent:`Thanks, ${n}. Show this screen at the desk.`}),el('time',{textContent:t})));
  };

  form.addEventListener('submit',async e=>{
    e.preventDefault();
    if(btn.disabled)return;
    const n=name.value.trim().replace(/\s+/g,' '),p=phone.value.trim();
    if(!n)return fail('Enter your name.',name);
    if(!waNumber(p))return fail('Enter a 10-digit mobile number.',phone);
    if(normPhone(phone2.value)===null)return fail('Enter a 10-digit mobile number or leave empty.',phone2);
    const a=age.value.trim();
    if(a&&!(/^\d{1,3}$/.test(a)&&+a>=5&&+a<=100))return fail('Enter your age, from 5 to 100.',age);
    if(normPhone(guardianPhone.value)===null)return fail('Enter a 10-digit mobile number or leave empty.',guardianPhone);
    if(!terms.checked)return fail('Tick to accept the terms.',terms);
    if(trap.value)return done(n);                       // bots fill the hidden field; people never see it
    if(!navigator.onLine)return fail('No internet. Try again.');
    err.hidden=true;btn.disabled=true;btn.textContent='Sending…';
    try{
      const write=setDoc(doc(db,'studios',STUDIO,'joinRequests',randomKey(20)),{name:n,phone:p,planId:plan.value,...cleanProfile({address:address.value,phone2:phone2.value,gender:gender.value,age:a,guardianName:guardian.value,guardianPhone:guardianPhone.value,experience:experience.value,goal:goal.value,health:health.value}),terms:TERMS_VERSION,key,createdAt:serverTimestamp()});
      await Promise.race([write,new Promise((_,r)=>setTimeout(()=>r({code:'timeout'}),15000))]);
      done(n);
    }catch(x){
      if(x&&x.code==='permission-denied')fail('This code is out of date. Ask at the desk for the new one.');
      else fail('No internet. Try again.');
    }
  });
}
start();
