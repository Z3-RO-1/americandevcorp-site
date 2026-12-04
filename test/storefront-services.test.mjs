import test from 'node:test';
import assert from 'node:assert/strict';
import {applyStatus, normalizeStorefrontContent, publicStorefrontContent, storefrontFocusedPatch, storefrontTabsError, storefrontAppearanceAccessError} from '../netlify/functions/market-directory.mjs';
import {normalizeServiceCatalog, validateServiceCatalog, serviceHighlights} from '../netlify/functions/_shared/storefront-services.mjs';
const catalog=()=>normalizeServiceCatalog([{id:'nails',title:'Nails',spanishTitle:'Uñas',category:'Nails',pricing:{kind:'range',amount:'35',maximum:'50',currency:'USD'}},{id:'pedicure',title:'Pedicure',pricing:{kind:'fixed',amount:'35',maximum:'',currency:'USD'}}]);
const content=()=>({...normalizeStorefrontContent(),overviewEnabled:true,servicesEnabled:true,serviceCatalog:catalog()});
const save=(host,payload)=>applyStatus(host,{payload});
test('Services defaults off without converting legacy offerings or affecting Products',()=>{
 const legacy=normalizeStorefrontContent({services:[{id:'one',title:'Dinner',body:'Menu'}]});
 assert.equal(legacy.servicesEnabled,false);assert.equal(legacy.productsEnabled,true);assert.equal(Object.hasOwn(legacy,'serviceCatalog'),false);assert.equal(legacy.services[0].title,'Dinner');
});
test('explicit enable imports legacy copy and matching Spanish once without inventing prices',()=>{
 const host={storefront_content:{...normalizeStorefrontContent(),services:[{id:'one',title:'Makeup',body:'Your look'}],translations:{es:{services:[{id:'one',title:'Maquillaje',body:'Tu estilo'}]}}}};
 const enabled=save(host,{storefront_tabs_change:{servicesEnabled:true}});
 assert.equal(enabled.storefront_content.serviceCatalog[0].spanishTitle,'Maquillaje');assert.equal(enabled.storefront_content.serviceCatalog[0].pricing.kind,'quote');assert.equal(enabled.storefront_content.productsEnabled,true);
 const cleared=save(enabled,{storefront_content_change:{serviceCatalog:[]}});
 assert.deepEqual(save(cleared,{storefront_tabs_change:{servicesEnabled:true}}).storefront_content.serviceCatalog,[]);
});
test('highlights are the first three selected catalog entries and share their prices',()=>{
 const c=content();c.serviceCatalog=[...catalog(),...normalizeServiceCatalog([{id:'three',title:'Three'},{id:'four',title:'Four'}])];c.serviceCatalog[1].highlighted=false;
 assert.deepEqual(serviceHighlights(c).map(s=>s.id),['nails','three','four']);
 c.serviceCatalog[0].pricing.amount='40';assert.equal(serviceHighlights(c)[0].pricing.amount,'40');
});
test('hiding Services retains stored menu while public menu and highlights disappear',()=>{
 const host={storefront_content:content()};const saved=save(host,{storefront_tabs_change:{servicesEnabled:false}});
 assert.equal(saved.storefront_content.serviceCatalog.length,2);assert.deepEqual(publicStorefrontContent(saved.storefront_content).serviceCatalog,[]);assert.deepEqual(serviceHighlights(saved.storefront_content),[]);
 assert.equal(save(saved,{storefront_tabs_change:{servicesEnabled:true}}).storefront_content.serviceCatalog.length,2);
});
test('older full-content and tab saves preserve new catalog and Services setting',()=>{
 const old=normalizeStorefrontContent();delete old.servicesEnabled;delete old.serviceCatalog;
 const saved=save({storefront_content:content()},{storefront_content:old});assert.deepEqual(saved.storefront_content.serviceCatalog,catalog());assert.equal(saved.storefront_content.servicesEnabled,true);
 const tabs={productsEnabled:true,overviewEnabled:true,portfolioEnabled:false,aboutEnabled:true,reviewsEnabled:true,galleryEnabled:true};
 assert.equal(storefrontTabsError(tabs),null);assert.equal(save(saved,{storefront_tabs_change:tabs}).storefront_content.servicesEnabled,true);
 assert.equal(storefrontTabsError({...tabs,productsEnabled:false,overviewEnabled:false,aboutEnabled:false,reviewsEnabled:false,galleryEnabled:false,servicesEnabled:true}),null);
});
test('focused service edits preserve story, products and gallery',()=>{
 const host={storefront_content:{...content(),headline:'Story'},gallery_photos:[{id:'photo',caption:'Front',image:'original'}]};
 const menu=catalog();menu[0].pricing.amount='40';const patch=storefrontFocusedPatch('serviceCatalog',{serviceCatalog:menu},host);assert.equal(patch.error,undefined);
 const saved=save(host,patch.patch);assert.equal(saved.storefront_content.headline,'Story');assert.equal(saved.storefront_content.productsEnabled,true);assert.equal(saved.storefront_content.serviceCatalog[0].pricing.amount,'40');assert.deepEqual(saved.gallery_photos,host.gallery_photos);
 assert.ok(storefrontFocusedPatch('serviceCatalog',{serviceCatalog:menu,productsEnabled:false},host).error);
});
test('Services stays public with Overview disabled and strips unknown private fields',()=>{
 const c=content();c.overviewEnabled=false;c.serviceCatalog[0].privateOwnerEmail='private@example.invalid';
 const pub=publicStorefrontContent(c);assert.equal(pub.serviceCatalog.length,2);assert.equal(pub.serviceCatalog[0].privateOwnerEmail,undefined);assert.equal(pub.headline,'');
});
test('invalid prices, ranges, duration, IDs, options and image formats are rejected',()=>{
 assert.equal(validateServiceCatalog(catalog()),null);
 for(const mutate of [s=>s.pricing.amount='-1',s=>s.pricing.maximum='20',s=>s.pricing.amount='35.001',s=>s.pricing.currency='usd',s=>s.durationMinutes=0,s=>s.durationMinutes=1.5,s=>s.image='https://example.invalid/photo.jpg',s=>s.variants=Array(9).fill({})]){const menu=catalog();mutate(menu[0]);assert.ok(validateServiceCatalog(menu));}
 assert.ok(validateServiceCatalog([catalog()[0],catalog()[0]]));assert.ok(validateServiceCatalog(Array(25).fill(catalog()[0])));
 const blank=catalog();blank[0].title=' ';assert.ok(storefrontFocusedPatch('serviceCatalog',{serviceCatalog:blank},{storefront_content:content()}).error);
});
test('existing owner, frozen and read-only permissions gate service editing',()=>{
 const host={business_name:'Studio',email:'owner@example.invalid',status:'Frozen',can_request_edits:true};
 assert.ok(storefrontAppearanceAccessError({role:'store-host',email:host.email,storefront_name:'Studio'},host,'Studio'));
 assert.ok(storefrontAppearanceAccessError({role:'admin',review_only:true},host,'Studio'));
 assert.equal(storefrontAppearanceAccessError({role:'admin'},host,'Studio'),null);
});

test('older public clients receive generated Overview highlights instead of stale legacy copy',()=>{
 const c=content();c.services=[{id:'old',title:'Stale service',body:'Old'}];
 c.translations={es:{services:[{id:'old',title:'Texto viejo',body:'Viejo'}]}};
 const visible=publicStorefrontContent(c);assert.equal(visible.services[0].title,'Nails');assert.equal(visible.translations.es.services[0].title,'Uñas');
 c.serviceCatalog[0].title='Updated nails';assert.equal(publicStorefrontContent(c).services[0].title,'Updated nails');
 c.servicesEnabled=false;assert.deepEqual(publicStorefrontContent(c).services,[]);assert.deepEqual(publicStorefrontContent(c).translations.es.services,[]);
 assert.equal(c.services[0].title,'Stale service');
});
