// Stand-in for Firebase AI Logic, used only by tests/e2e.py. The reply comes from localStorage 'fake-scan':
// a JSON string is returned as the model's answer; 'fail' throws; '429' throws a quota error.
// 'fake-scan-delay' (ms) makes the reply slow; aborting opts.signal rejects like the real SDK.
export class GoogleAIBackend{}
const sch=t=>o=>({type:t,...o});
export const Schema={object:sch('object'),string:sch('string'),integer:sch('integer'),enumString:sch('string')};
export function getAI(app,opts){window.__aiOpts=opts;return{app}}
export function getGenerativeModel(ai,cfg){window.__aiModel=cfg;return{async generateContent(parts,opts={}){
  window.__aiImage=parts.find(p=>p&&p.inlineData)?.inlineData;window.__aiReqOpts=opts;
  const ms=+localStorage.getItem('fake-scan-delay')||0;
  if(ms)await new Promise((ok,no)=>{const t=setTimeout(ok,ms);opts.signal?.addEventListener('abort',()=>{clearTimeout(t);window.__aiAborted=true;no(new DOMException('Aborted','AbortError'))})});
  const r=localStorage.getItem('fake-scan');
  if(r==='429')throw new Error('[429 ] Resource has been exhausted (e.g. check quota).');
  if(!r||r==='fail')throw new Error('fake failure');
  return{response:{text:()=>r}}}}}
