import test from 'node:test';
import assert from 'node:assert/strict';
import { applyStatus, normalizeStorefrontContent, publicStorefrontContent, storefrontAppearanceAccessError, storefrontTabsError, storefrontTabKeys } from '../netlify/functions/market-directory.mjs';
const host = { business_name: 'Example Studio', email: 'owner@example.invalid', status: 'Active', can_request_edits: true };
const owner = { role: 'store-host', storefront_name: host.business_name, email: host.email };
test('only the enrolled owner with current edit access can change appearance', () => {
 assert.equal(storefrontAppearanceAccessError(owner, host, host.business_name), null);
 for (const token of [null, {role:'consumer'}, {...owner,review_only:true}, {...owner,email:'other@example.invalid'}, {...owner,storefront_name:'Other'}]) {
  assert.ok(storefrontAppearanceAccessError(token,host,host.business_name));
 }
 assert.ok(storefrontAppearanceAccessError(owner,host,'Other'));
 assert.ok(storefrontAppearanceAccessError(owner,{...host,can_request_edits:false},host.business_name));
});
test('frozen and removed accounts cannot publish appearance changes', () => {
 for (const status of ['Frozen','Scheduled for Deletion']) assert.ok(storefrontAppearanceAccessError(owner,{...host,status},host.business_name));
 assert.equal(storefrontAppearanceAccessError({role:'admin'},{...host,status:'Frozen'},host.business_name),null);
 assert.ok(storefrontAppearanceAccessError({role:'admin',review_only:true},host,host.business_name));
});
test('all optional tabs can be hidden and old clients cannot hide the two core tabs', () => {
 const tabs=Object.fromEntries(storefrontTabKeys.map(k=>[k,false]));
 assert.equal(storefrontTabsError(tabs),null);
 const saved=applyStatus(host,{payload:{storefront_tabs_change:tabs}}).storefront_content;
 assert.deepEqual(storefrontTabKeys.filter(key=>saved[key]),['aboutEnabled','reviewsEnabled']);
 const {aboutEnabled,reviewsEnabled,...optional}=tabs;
 assert.equal(storefrontTabsError(optional),null);
 assert.ok(storefrontTabsError({...tabs,galleryEnabled:'false'}));
 assert.ok(storefrontTabsError({...tabs,can_request_edits:true}));
 assert.ok(storefrontTabsError({overviewEnabled:true}));
});
test('legacy records keep About, Reviews, and Gallery visible', () => {
 const value=normalizeStorefrontContent();
 for (const key of ['aboutEnabled','reviewsEnabled','galleryEnabled']) assert.equal(value[key],true);
});
test('tab changes preserve paragraphs, portfolio images, and gallery photos', () => {
 const original={...host, storefront_content:{...normalizeStorefrontContent(),introduction:'Story', projects:[{id:'p',title:'Project',images:[{id:'i',image:'saved'}]}]}, gallery_photos:[{id:'photo',image:'saved'}]};
 const changed=applyStatus(original,{payload:{storefront_tabs_change:{productsEnabled:false,overviewEnabled:true,galleryEnabled:false}}});
 assert.equal(changed.storefront_content.introduction,'Story');
 assert.equal(changed.storefront_content.projects[0].images[0].image,'saved');
 assert.deepEqual(changed.gallery_photos,original.gallery_photos);
 assert.equal(changed.storefront_content.galleryEnabled,false);
 assert.equal(changed.storefront_content.productsEnabled,false);
});
test('legacy full updates keep required sections visible and preserve the Gallery setting', () => {
 const existing={...normalizeStorefrontContent(),aboutEnabled:false,reviewsEnabled:false,galleryEnabled:false};
 const incoming={...normalizeStorefrontContent(),headline:'Edited'};
 for(const key of ['aboutEnabled','reviewsEnabled','galleryEnabled']) delete incoming[key];
 const saved=applyStatus({storefront_content:existing},{payload:{storefront_content:incoming}}).storefront_content;
 assert.equal(saved.galleryEnabled,false);
 for(const key of ['aboutEnabled','reviewsEnabled']) {
   assert.equal(saved[key],true);
   assert.equal(publicStorefrontContent(existing)[key],true);
   assert.equal(applyStatus(host,{payload:{storefront_content:existing}}).storefront_content[key],true);
 }
 assert.equal(saved.headline,'Edited');
});
test('photo patches do not overwrite other media or business fields', () => {
 const saved=applyStatus({...host,cover_image_data_url:'hero',profile_image_data_url:'profile',phone:'123'},{payload:{cover_image_data_url:'new-hero'}});
 assert.equal(saved.cover_image_data_url,'new-hero');assert.equal(saved.profile_image_data_url,'profile');assert.equal(saved.phone,'123');
});

import { storefrontFocusedPatch, storefrontOwnerDetails } from '../netlify/functions/market-directory.mjs';
test('portfolio edits preserve visibility and other sections and refuse unsafe patches', () => {
 const source={...host,storefront_content:{...normalizeStorefrontContent(),portfolioEnabled:false,headline:'Keep this'}};
 const projects=[{id:'p',title:'A new project',summary:'Details',location:'Vancouver',images:[{id:'i',image:'data:image/jpeg;base64,/9j/',caption:'Photo'}]}];
 const update=storefrontFocusedPatch('portfolio',{projects},source);
 assert.equal(update.error,undefined);
 const saved=applyStatus(source,{payload:update.patch}).storefront_content;
 assert.deepEqual(saved.projects,projects);
 assert.equal(saved.portfolioEnabled,false);
 assert.equal(saved.headline,'Keep this');
 assert.deepEqual(publicStorefrontContent(saved).projects,[]);
 assert.ok(storefrontFocusedPatch('portfolio',{projects,portfolioEnabled:true},source).error);
 assert.ok(storefrontFocusedPatch('portfolio',{projects:[...projects,...projects]},source).error);
 assert.ok(storefrontFocusedPatch('portfolio',{projects:[{...projects[0],title:''}]},source).error);
 assert.ok(storefrontFocusedPatch('portfolio',{projects:[{...projects[0],images:[{...projects[0].images[0],image:'https://example.invalid/photo'}]}]},source).error);
});
const details = () => ({city:'Vancouver',state:'WA',countyName:'Clark',streetAddress:'',addressLine2:'',postalCode:'',responseTime:'Usually responds within 1 hour',categoryName:'Interior Design',subcategoryName:'',hasPhysicalLocation:false});
test('business details save together without touching photos, billing, or identity', () => {
 const source={...host,owner_name:'Owner',cover_image_data_url:'hero',can_manage_products:false};
 const result=storefrontFocusedPatch('details',details(),source);assert.equal(result.error,undefined);
 const saved=applyStatus(source,{payload:result.patch});
 assert.equal(saved.city,'Vancouver');assert.equal(saved.response_time,details().responseTime);assert.equal(saved.category_name,'Interior Design');
 assert.equal(saved.cover_image_data_url,'hero');assert.equal(saved.owner_name,'Owner');assert.equal(saved.can_manage_products,false);
 assert.ok(storefrontFocusedPatch('details',{...details(),can_manage_products:true},source).error);
 assert.ok(storefrontFocusedPatch('details',{...details(),state:'ZZ'},source).error);
 assert.ok(storefrontFocusedPatch('details',{...details(),responseTime:''},source).error);
});
test('online-only location can clear city and state without exposing a private address', () => {
 const result=storefrontFocusedPatch('details',{...details(),city:'',state:''},host);
 const saved=applyStatus({...host,city:'Old',state:'OR'},{payload:result.patch});
 assert.equal(saved.city,'');assert.equal(saved.state,'');assert.equal(saved.has_physical_location,false);
 assert.equal(storefrontOwnerDetails(saved).hasPhysicalLocation,false);
});
test('focused overview updates preserve services, approach, portfolio, tabs, and hero', () => {
 const original={...host,cover_image_data_url:'hero',storefront_content:{...normalizeStorefrontContent(),servicesHeading:'Services',services:[{id:'s',title:'Design',body:'Saved'}],approachHeading:'Process',portfolioEnabled:true,projects:[{id:'p',title:'Project',summary:'',location:'',images:[]}]}};
 const update=storefrontFocusedPatch('overview',{headline:'New title',introduction:'Subtitle\n\nParagraph',overviewImage:''},original);
 assert.equal(update.error,undefined);
 const saved=applyStatus(original,{payload:update.patch});
 assert.equal(saved.storefront_content.headline,'New title');assert.equal(saved.storefront_content.introduction,'Subtitle\n\nParagraph');
 assert.equal(saved.storefront_content.servicesHeading,'Services');assert.equal(saved.storefront_content.approachHeading,'Process');assert.equal(saved.storefront_content.projects[0].id,'p');assert.equal(saved.cover_image_data_url,'hero');
 assert.ok(storefrontFocusedPatch('overview',{headline:'x',introduction:'x',overviewImage:'javascript:alert(1)'},original).error);
 assert.ok(storefrontFocusedPatch('overview',{headline:'x',introduction:'x',overviewImage:'data:image/jpeg;base64,YQ=='},original).error);
});
test('service lists support custom headings while rejecting duplicate IDs and excessive entries', () => {
 const value={servicesLabel:'OUR SERVICES',servicesHeading:'Designed around you',services:[{id:'one',title:'Design',body:'Description'}]};
 const result=storefrontFocusedPatch('services',value,host);assert.equal(result.error,undefined);
 const saved=applyStatus({storefront_content:normalizeStorefrontContent()},{payload:result.patch});
 assert.equal(saved.storefront_content.servicesHeading,'Designed around you');assert.equal(saved.storefront_content.servicesLabel,'OUR SERVICES');assert.equal(saved.storefront_content.services.length,1);
 assert.ok(storefrontFocusedPatch('services',{...value,services:[value.services[0],value.services[0]]},host).error);
 assert.ok(storefrontFocusedPatch('services',{...value,services:Array.from({length:13},(_,i)=>({id:String(i),title:'Service',body:''}))},host).error);
 assert.ok(storefrontFocusedPatch('services',{...value,productsEnabled:false},host).error);
});
test('approach and footer updates are independent and retain multiline text', () => {
 const source={storefront_content:{...normalizeStorefrontContent(),closingHeading:'Closing',introduction:'Intro'}};
 const approach=storefrontFocusedPatch('approach',{approachHeading:'Our process',approachBody:'First\n\nSecond',steps:[{id:'step',title:'Listen',body:'Together'}]},source);
 const saved=applyStatus(source,{payload:approach.patch});assert.equal(saved.storefront_content.closingHeading,'Closing');
 const closing=storefrontFocusedPatch('closing',{closingHeading:'Get in touch',closingBody:'Your next chapter'},saved);
 const result=applyStatus(saved,{payload:closing.patch});
 assert.equal(result.storefront_content.approachBody,'First\n\nSecond');assert.equal(result.storefront_content.steps[0].title,'Listen');assert.equal(result.storefront_content.introduction,'Intro');assert.equal(result.storefront_content.closingHeading,'Get in touch');
});
test('older app saves preserve customized service headings', () => {
 const old=normalizeStorefrontContent();delete old.servicesLabel;delete old.servicesHeading;
 const saved=applyStatus({storefront_content:{...normalizeStorefrontContent(),servicesLabel:'OUR WORK',servicesHeading:'Expertise'}},{payload:{storefront_content:old}});
 assert.equal(saved.storefront_content.servicesLabel,'OUR WORK');assert.equal(saved.storefront_content.servicesHeading,'Expertise');
});

test('approach steps accept description-only text and preserve order, while rejecting empty rows',()=>{
 const steps=[{id:'one',title:'',body:'Review your quote.'},{id:'two',title:'',body:'Install your lighting.'}];
 const result=storefrontFocusedPatch('approach',{approachHeading:'Our process',approachBody:'',steps},host);
 assert.equal(result.error,undefined);
 assert.deepEqual(applyStatus({storefront_content:normalizeStorefrontContent()},{payload:result.patch}).storefront_content.steps,steps);
 assert.ok(storefrontFocusedPatch('approach',{approachHeading:'',approachBody:'',steps:[{id:'blank',title:' ',body:'\n'}]},host).error);
 assert.ok(storefrontFocusedPatch('services',{servicesLabel:'',servicesHeading:'',services:[{id:'service',title:'',body:'Needs a service title'}]},host).error);
});
