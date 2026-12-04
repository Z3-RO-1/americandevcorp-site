import test from 'node:test';
import assert from 'node:assert/strict';
import { applyStatus, normalizeStorefrontContent, publicStorefrontContent, validateStorefrontContent } from '../netlify/functions/market-directory.mjs';
const content = () => ({ ...normalizeStorefrontContent(), productsEnabled: false, overviewEnabled: true, portfolioEnabled: true,
  headline: 'Spaces that feel like home', introduction: 'Our first paragraph.\n\nOur second paragraph.',
  services: [{id:'service-1', title:'Interior design', body:'Thoughtful spaces.'}],
  projects: [{id:'project-1', title:'Coastal home', summary:'A warm family home.', location:'Vancouver, WA', images:[{id:'image-1', image:'data:image/jpeg;base64,YQ==', caption:'Living room'}]}] });
test('legacy stores retain products with optional sections off', () => {
  const value = normalizeStorefrontContent();
  assert.equal(value.productsEnabled, true); assert.equal(value.overviewEnabled, false); assert.equal(value.portfolioEnabled, false);
});
test('new content saves independently of summary and About story', () => {
  const result = applyStatus({ business_summary:'Intro', about_story:'History' }, {payload:{storefront_content:content()}});
  assert.deepEqual(result.storefront_content, content()); assert.equal(result.business_summary,'Intro'); assert.equal(result.about_story,'History');
});
test('older app edits preserve saved sections and project images', () => {
  const result = applyStatus({storefront_content:content()}, {payload:{phone:'123'}});
  assert.deepEqual(result.storefront_content, content());
});
test('hiding sections retains content and products setting', () => {
  const value = {...content(), overviewEnabled:false, portfolioEnabled:false};
  const saved = applyStatus({storefront_content:content()}, {payload:{storefront_content:value}}).storefront_content;
  assert.equal(saved.projects[0].title,'Coastal home'); assert.equal(saved.introduction,content().introduction); assert.equal(saved.productsEnabled,false);
  const visible = publicStorefrontContent(saved);
  assert.deepEqual(visible.projects,[]); assert.equal(visible.introduction,'');
});
test('public projection preserves active portfolio order and paragraph breaks', () => {
  assert.deepEqual(publicStorefrontContent(content()),content());
});
test('incomplete projects are excluded publicly while retained for editing', () => {
  const value=content(); value.projects.push({...value.projects[0],id:'empty',title:''});
  assert.equal(normalizeStorefrontContent(value).projects.length,2); assert.equal(publicStorefrontContent(value).projects.length,1);
});
test('validation accepts valid content and rejects malformed settings or galleries', () => {
  assert.equal(validateStorefrontContent(content()),null);
  assert.ok(validateStorefrontContent({...content(),productsEnabled:'false'}));
  const duplicate=content(); duplicate.projects.push(duplicate.projects[0]); assert.ok(validateStorefrontContent(duplicate));
  const unsafe=content(); unsafe.projects[0].images[0].image='javascript:alert(1)'; assert.ok(validateStorefrontContent(unsafe));
  const oversized=content(); oversized.introduction='x'.repeat(4*1024*1024); assert.ok(validateStorefrontContent(oversized));
});

test('customer contact preferences and public email survive unrelated updates independently of private owner email',()=>{
 const result=applyStatus({email:'private-owner@example.com',preferred_contact_method:'Email',public_contact_email:'public@example.com'}, {payload:{phone:'5035550100'}});
 assert.equal(result.preferred_contact_method,'Email');assert.equal(result.public_contact_email,'public@example.com');assert.equal(result.email,'private-owner@example.com');
});
