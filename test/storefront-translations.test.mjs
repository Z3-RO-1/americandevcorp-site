import test from 'node:test';
import assert from 'node:assert/strict';
import {applyStatus,normalizeStorefrontContent,publicStorefrontContent,validateStorefrontContent} from '../netlify/functions/market-directory.mjs';
import {normalizeStorefrontTranslations,validateStorefrontTranslations} from '../netlify/functions/_shared/storefront-translations.mjs';
const es={businessSummary:'Maquillaje en Mira Loma.',aboutStory:'Con raíces en Colima.',headline:'Hablemos de tu look',services:[{id:'one',title:'Maquillaje',body:'Comparte tus ideas.'}],steps:[{id:'one',title:'',body:'Platica con el negocio.'}]};
test('legacy records have no translated storefront and no language choice',()=>assert.deepEqual(normalizeStorefrontContent().translations,{}));
test('authored Spanish survives status saves without overwriting English',()=>{
 const saved=applyStatus({business_summary:'English summary',about_story:'English story',storefront_content:normalizeStorefrontContent()}, {payload:{storefront_content:{...normalizeStorefrontContent(),overviewEnabled:true,headline:'English headline',translations:{es}}}});
 assert.equal(saved.business_summary,'English summary');assert.equal(saved.about_story,'English story');assert.equal(saved.storefront_content.headline,'English headline');assert.deepEqual(saved.storefront_content.translations,{es});
});
test('older clients that omit translations preserve authored Spanish',()=>{
 const oldClient=normalizeStorefrontContent();delete oldClient.translations;
 const saved=applyStatus({storefront_content:{...normalizeStorefrontContent(),translations:{es}}},{payload:{storefront_content:oldClient}});
 assert.deepEqual(saved.storefront_content.translations,{es});
});
test('an explicit removal is distinct from an old client omission',()=>{
 const saved=applyStatus({storefront_content:{...normalizeStorefrontContent(),translations:{es}}},{payload:{storefront_content:{...normalizeStorefrontContent(),translations:{}}}});
 assert.deepEqual(saved.storefront_content.translations,{});
});
test('public projection keeps translated About visible but hides optional Overview copy',()=>{
 const stored={...normalizeStorefrontContent(),overviewEnabled:false,aboutEnabled:false,translations:{es}};
 assert.deepEqual(publicStorefrontContent(stored).translations,{es:{businessSummary:es.businessSummary,aboutStory:es.aboutStory}});
 assert.deepEqual(stored.translations,{es});
});
test('unknown fields are stripped and blank translations do not create a language toggle',()=>{
 assert.deepEqual(normalizeStorefrontTranslations({es:{headline:'  ',privateOwnerEmail:'private@example.invalid'}}),{});
 assert.deepEqual(normalizeStorefrontTranslations({es:{...es,privateOwnerEmail:'private@example.invalid'}}),{es});
});
test('translation validation rejects unsupported languages, malformed entries and duplicate IDs',()=>{
 assert.equal(validateStorefrontTranslations({es}),null);
 assert.ok(validateStorefrontTranslations({fr:es}));
 assert.ok(validateStorefrontTranslations({es:{services:'invalid'}}));
 assert.ok(validateStorefrontTranslations({es:{services:[es.services[0],es.services[0]]}}));
 assert.ok(validateStorefrontContent({...normalizeStorefrontContent(),translations:{es:{headline:123}}}));
});
