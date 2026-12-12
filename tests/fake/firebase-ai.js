// Stand-in for Firebase AI Logic, used only by tests/e2e.py. The reply comes from localStorage 'fake-scan':
// a JSON string is returned as the model's answer; 'fail' throws; '429' throws a quota error.
export class GoogleAIBackend{}
const sch=t=>o=>({type:t,...o});
export const Schema={object:sch('object'),string:sch('string'),integer:sch('integer'),enumString:sch('string')};
export function getAI(app,opts){window.__aiOpts=opts;return{app}}
export function getGenerativeModel(ai,cfg){window.__aiModel=cfg;return{async generateContent(parts){
  window.__aiImage=parts.find(p=>p&&p.inlineData)?.inlineData;
  const r=localStorage.getItem('fake-scan');
  if(r==='429')throw new Error('[429 ] Resource has been exhausted (e.g. check quota).');
  if(!r||r==='fail')throw new Error('fake failure');
  return{response:{text:()=>r}}}}}
