// The visit goal block on the check-in screen, and its celebration. Everything moves with transform and opacity
// only, so it stays smooth on cheap phones; with reduced motion the final state shows at once, with no confetti.
import {progressText,streakText,milestoneText,medalTier} from './goals.js';

const el=(tag,props={},...kids)=>{const e=Object.assign(document.createElement(tag),props);e.append(...kids);return e};
const reduced=()=>typeof matchMedia==='function'&&matchMedia('(prefers-reduced-motion: reduce)').matches;
// a number that counts from `from` to its final value when the block is celebrated
const num=(to,from=to,cls='')=>{const b=el('b',{className:cls,textContent:String(to)});b.dataset.from=from;b.dataset.to=to;return b};

const flame=()=>{const f=el('span',{className:'flame'});f.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2c1 4 5 6 5 11a5 5 0 0 1-10 0c0-3 2-4 2-7 1.5 1 2 2.5 2 4 1-2 1-5 1-8z"/></svg>';return f};
// medal: a ribbon and a round face with a star, drawn in currentColor so the CSS picks the colours
const MEDAL='<svg viewBox="0 0 64 64" aria-hidden="true"><path class="rib" d="M20 4h10l6 18h-10zM44 4H34l-6 18h10z"/><circle class="face" cx="32" cy="40" r="20"/><circle class="ring" cx="32" cy="40" r="15"/><path class="star" d="m32 29 3.3 6.8 7.4 1-5.4 5.2 1.3 7.4L32 45.9l-6.6 3.5 1.3-7.4-5.4-5.2 7.4-1z"/></svg>';

export function winBlock(g){
  const a=g.after,b=g.before||a;
  const sec=el('section',{className:'goal'+(g.won?' won':'')+(g.milestone?' mile':'')});
  const said=[];
  if(g.won||g.milestone){
    const badge=el('div',{className:'badge '+medalTier(g.milestone)});badge.innerHTML=MEDAL;
    const title=g.milestone?`Visit ${g.milestone}!`:'Goal done!';
    badge.append(el('strong',{textContent:title}));sec.append(badge);said.push(title);
  }
  if(g.milestone){
    sec.append(el('div',{className:'big',ariaHidden:'true'},num(g.milestone,0,'count'),el('span',{textContent:'visits and counting'})));
    said.push(milestoneText(g.milestone));
  }
  const frac=x=>Math.min(1,x.c/x.n);
  const bar=el('i');bar.dataset.from=frac(b);bar.dataset.to=frac(a);bar.style.transform=`scaleX(${frac(a)})`;
  sec.append(el('div',{className:'g-row',ariaHidden:'true'},el('span',{textContent:a.label}),
    el('span',{className:'g-count'},num(a.c,b.c),` of ${a.n}`)),
    el('div',{className:'g-bar',ariaHidden:'true'},bar));
  said.push(progressText(a)+'.');
  const st=streakText(a.streak,a.per);
  if(st){
    const unit=st.replace(/^\d+ /,'');
    sec.append(el('p',{className:'g-streak',ariaHidden:'true'},flame(),num(a.streak,g.won?Math.max(0,a.streak-1):a.streak),' '+unit));
    said.push(st+'.');
  }
  sec.append(el('p',{className:'sr',textContent:said.join(' ')}));
  return sec;
}

function countUp(b,ms){
  const from=+b.dataset.from,to=+b.dataset.to;if(from===to)return;
  const t0=performance.now(),ease=x=>1-Math.pow(1-x,3);
  b.textContent=String(from);
  const step=t=>{const x=Math.min(1,(t-t0)/ms);b.textContent=String(Math.round(from+(to-from)*ease(x)));
    if(x<1)requestAnimationFrame(step);else{b.classList.remove('bump');void b.offsetWidth;b.classList.add('bump')}};
  requestAnimationFrame(step);
}

const COLORS=['#D7263D','#FF6B7D','#5fd394','#ffc94d','#ffffff','#7cc4ff'];
function confetti(from,count){
  const r=from.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
  const box=el('div',{className:'confetti',ariaHidden:'true'});
  for(let i=0;i<count;i++){
    const a=(i/count)*Math.PI*2+Math.random()*.5,v=90+Math.random()*170;
    const s=el('i');
    s.style.cssText=`left:${x}px;top:${y}px;background:${COLORS[i%COLORS.length]};`+
      `--dx:${Math.round(Math.cos(a)*v)}px;--up:${Math.round(Math.sin(a)*v*.7-120)}px;--dy:${Math.round(Math.sin(a)*v*.4+260+Math.random()*160)}px;`+
      `--rot:${Math.round(Math.random()*720-360)}deg;--d:${Math.round(Math.random()*120)}ms;--w:${6+Math.round(Math.random()*6)}px`;
    if(i%3===0)s.className='round';
    box.append(s);
  }
  document.body.append(box);
  setTimeout(()=>box.remove(),1900);
}

// g: what winBlock was given. The bar fills from yesterday's count to today's; a win then lights the bar,
// pops the medal and throws confetti (unless the gym turned confetti off); a milestone counts the big number up first.
export function celebrate(root,g,goal){
  const sec=root&&root.querySelector('.goal');if(!sec)return;
  const bar=sec.querySelector('.g-bar i'),nums=[...sec.querySelectorAll('b[data-to]')];
  if(reduced()){sec.classList.add('shown');if(g.won||g.milestone)sec.classList.add('hit');return}
  bar.style.transform=`scaleX(${bar.dataset.from})`;
  void bar.offsetWidth;
  const big=sec.querySelector('.big b');
  const lead=g.milestone?700:0;   // the milestone number counts up before the bar moves
  setTimeout(()=>sec.classList.add('shown'),60);
  if(big)setTimeout(()=>countUp(big,900),200);
  setTimeout(()=>{bar.style.transform=`scaleX(${bar.dataset.to})`;nums.filter(b=>b!==big).forEach(b=>countUp(b,520))},280+lead);
  if(g.won||g.milestone){
    setTimeout(()=>{
      sec.classList.add('hit');
      const badge=sec.querySelector('.badge');
      if(!goal||goal.confetti!==false)confetti(badge||bar,g.milestone?64:44);
      if(navigator.vibrate)try{navigator.vibrate([25,40,70])}catch(_){}
    },g.won?820+lead:300);
  }
}
