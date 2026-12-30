// Stand-in for Firebase AI Logic, used only by tests/e2e.py. The reply comes from localStorage 'fake-scan':
// a JSON string is returned as the model's answer; 'fail' throws; '429' throws a quota error.
// 'fake-scan-delay' (ms) makes the reply slow; aborting opts.signal rejects like the real SDK.
// 'fake-appcheck': 'hang' never answers and ignores opts.signal, 'error' throws, 'once' throws the first time only, like the real SDK while it
// waits for the App Check token (it only looks at the signal once it has the token).
// 'fake-no-thinking': a model built with a thinking level fails with the real API's 400.
export class GoogleAIBackend{}
const sch=t=>o=>({type:t,...o});
export const Schema={object:sch('object'),string:sch('string'),integer:sch('integer'),enumString:sch('string'),array:sch('array')};
export function getAI(app,opts){window.__aiOpts=opts;return{app}}
export function getGenerativeModel(ai,cfg){window.__aiModel=cfg;window.__aiModels=(window.__aiModels||0)+1;return{async generateContent(parts,opts={}){
  const tl=cfg.generationConfig&&cfg.generationConfig.thinkingConfig&&cfg.generationConfig.thinkingConfig.thinkingLevel;
  if(tl&&localStorage.getItem('fake-no-thinking'))throw new Error(`AI: Error fetching from https://example/models/${cfg.model}:generateContent: [400 ] Thinking level ${tl} is not supported for this model.`);
  window.__aiImage=parts.find(p=>p&&p.inlineData)?.inlineData;window.__aiReqOpts=opts;
  const ac=localStorage.getItem('fake-appcheck');
  if(ac==='hang')await new Promise(()=>{});
  if(ac==='once')localStorage.removeItem('fake-appcheck');
  if(ac==='error'||ac==='once')throw new Error('AppCheck: ReCAPTCHA error. (appCheck/recaptcha-error).');
  const ms=+localStorage.getItem('fake-scan-delay')||0;
  if(ms)await new Promise((ok,no)=>{const t=setTimeout(ok,ms);opts.signal?.addEventListener('abort',()=>{clearTimeout(t);window.__aiAborted=true;no(new DOMException('Aborted','AbortError'))})});
  const r=localStorage.getItem('fake-scan');
  if(r==='429')throw new Error('[429 ] Resource has been exhausted (e.g. check quota).');
  if(!r||r==='fail')throw new Error('fake failure');
  return{response:{text:()=>r}}}}}
