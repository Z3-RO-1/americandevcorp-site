// Services have their own menu. Overview highlights are projections, never a second price list.
const own = (o,k) => Object.prototype.hasOwnProperty.call(o || {}, k);
const str = value => typeof value === 'string' ? value : '';
const kinds = ['fixed','from','range','quote'];
const money = value => typeof value === 'string' && /^(?:0|[1-9]\d{0,6})(?:\.\d{1,2})?$/.test(value);
export function normalizeServicePrice(value) {
 const p=value && typeof value==='object' ? value : {};
 return {kind:kinds.includes(p.kind)?p.kind:'quote',amount:str(p.amount),maximum:str(p.maximum),currency:str(p.currency)||'USD'};
}
export function normalizeServiceCatalog(value) {
 return (Array.isArray(value)?value:[]).slice(0,24).map((s,i)=>({
  id:str(s?.id)||`service-${i}`,title:str(s?.title),body:str(s?.body),category:str(s?.category),image:str(s?.image),
  spanishTitle:str(s?.spanishTitle),spanishBody:str(s?.spanishBody),spanishCategory:str(s?.spanishCategory),
  highlighted:s?.highlighted!==false,pricing:normalizeServicePrice(s?.pricing),durationMinutes:s?.durationMinutes??null,
  variants:(Array.isArray(s?.variants)?s.variants:[]).slice(0,8).map((v,j)=>({id:str(v?.id)||`option-${j}`,title:str(v?.title),spanishTitle:str(v?.spanishTitle),pricing:normalizeServicePrice(v?.pricing),durationMinutes:v?.durationMinutes??null}))
 }));
}
export function serviceCatalogFields(source) {
 return {servicesEnabled:source?.servicesEnabled===true,...(own(source,'serviceCatalog')?{serviceCatalog:normalizeServiceCatalog(source.serviceCatalog)}:{})};
}
export function validateServiceCatalog(value) {
 if(value===undefined) return null;
 if(!Array.isArray(value)||value.length>24) return 'Use up to 24 services.';
 const ids=new Set();
 const priceError=p=>!p||!kinds.includes(p.kind)||typeof p.currency!=='string'||! /^[A-Z]{3}$/.test(p.currency)||typeof p.amount!=='string'||typeof p.maximum!=='string'||(p.kind!=='quote'&&!money(p.amount))||(p.kind==='range'&&(!money(p.maximum)||Number(p.maximum)<Number(p.amount)));
 const durationError=v=>v!=null&&(!Number.isInteger(v)||v<1||v>1440);
 for(const s of value) {
  if(!s||typeof s.id!=='string'||!s.id.trim()||s.id.length>80||ids.has(s.id)) return 'Each service needs a unique ID.';
  ids.add(s.id);
  for(const [key,max] of Object.entries({title:180,body:4000,category:80,spanishTitle:180,spanishBody:4000,spanishCategory:80,image:1500000})) if(typeof s[key]!=='string'||s[key].length>max) return 'A service field is missing or too long.';
  if(typeof s.highlighted!=='boolean'||priceError(s.pricing)||durationError(s.durationMinutes)) return 'Choose a valid service price, currency and optional duration.';
  if(s.image&&!/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(s.image)) return 'Service photos must be JPEG or PNG images.';
  if(!Array.isArray(s.variants)||s.variants.length>8) return 'Use up to 8 options per service.';
  const variantIDs=new Set();
  for(const v of s.variants) {
   if(!v||typeof v.id!=='string'||!v.id.trim()||v.id.length>80||variantIDs.has(v.id)||typeof v.title!=='string'||!v.title.trim()||v.title.length>180||typeof v.spanishTitle!=='string'||v.spanishTitle.length>180||priceError(v.pricing)||durationError(v.durationMinutes)) return 'Each service option needs a name, unique ID and valid price.';
   variantIDs.add(v.id);
  }
 }
 return null;
}
export function publicServiceCatalog(content) {
 if(!own(content,'serviceCatalog')) return undefined;
 return content.servicesEnabled ? normalizeServiceCatalog(content.serviceCatalog).filter(s=>s.title.trim()) : [];
}
export function serviceHighlights(content) {
 return (publicServiceCatalog(content)||[]).filter(s=>s.highlighted).slice(0,3);
}

export function servicesFromOverview(content) {
 const spanish=content.translations?.es?.services||[];
 return normalizeServiceCatalog((content.services||[]).filter(s=>s.title.trim()).map(s=>{
  const es=spanish.find(e=>e.id===s.id);
  return {...s,spanishTitle:es?.title||'',spanishBody:es?.body||'',highlighted:true,pricing:{kind:'quote',amount:'',maximum:'',currency:'USD'},variants:[]};
 }));
}
