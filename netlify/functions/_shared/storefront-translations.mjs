// Authored storefront copy only. No automatic translation or per-view AI request.
const copyKeys = ['businessSummary','aboutStory','headline','introduction','servicesLabel','servicesHeading','approachHeading','approachBody','closingHeading','closingBody'];
const overviewKeys = copyKeys.filter(key => !['businessSummary','aboutStory'].includes(key));
export function normalizeStorefrontTranslations(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const source = value.es;
  if (!source || typeof source !== 'object' || Array.isArray(source)) return {};
  const es = {};
  for (const key of copyKeys) if (typeof source[key] === 'string' && source[key].trim()) es[key] = source[key];
  for (const [key,limit] of [['services',12],['steps',6]]) {
    if (Array.isArray(source[key]) && source[key].length) es[key] = source[key].slice(0,limit).map((entry,index) => ({
      id: typeof entry?.id === 'string' && entry.id.trim() ? entry.id : `${key}-es-${index}`,
      title: typeof entry?.title === 'string' ? entry.title : '', body: typeof entry?.body === 'string' ? entry.body : ''
    }));
  }
  return Object.keys(es).length ? {es} : {};
}
export function publicStorefrontTranslations(value, {overviewEnabled,aboutEnabled}) {
  const result=normalizeStorefrontTranslations(value);
  if (result.es) {
    if (!overviewEnabled) for (const key of [...overviewKeys,'services','steps']) delete result.es[key];
    if (!aboutEnabled) delete result.es.aboutStory;
    if (!Object.keys(result.es).length) delete result.es;
  }
  return result;
}
export function validateStorefrontTranslations(value) {
  if (value === undefined) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'Invalid storefront translations.';
  if (Object.keys(value).some(key=>key!=='es')) return 'Choose a supported storefront language.';
  for (const translation of Object.values(value)) {
    if (!translation || typeof translation!=='object' || Array.isArray(translation)) return 'Invalid storefront translation.';
    for (const key of copyKeys) if (Object.hasOwn(translation,key) && (typeof translation[key]!=='string' || translation[key].length>16000)) return 'Invalid translated storefront text.';
    for (const [key,limit] of [['services',12],['steps',6]]) {
      if (!Object.hasOwn(translation,key)) continue;
      const rows=translation[key];
      if (!Array.isArray(rows) || rows.length>limit || rows.some(row=>!row || typeof row.id!=='string' || !row.id.trim() || typeof row.title!=='string' || typeof row.body!=='string') || new Set(rows.map(row=>row.id)).size!==rows.length) return 'Invalid translated storefront entries.';
    }
  }
  return null;
}
