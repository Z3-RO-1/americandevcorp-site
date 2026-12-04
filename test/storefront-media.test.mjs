import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {storefrontMediaURLs,publicHostMediaSource,storefrontImageContentType,restoreServiceCatalogImages} from '../netlify/functions/_shared/storefront-media.mjs';
const hash=async value=>createHash('sha256').update(value).digest('hex');
const image='data:image/png;base64,aGVsbG8=';
test('all public image sections use shared URLs without mutating cached source data',async()=>{
 const host={business_name:'Studio',logo_image_data_url:image,profile_image_data_url:image,storefront_content:{overviewEnabled:true,portfolioEnabled:true,galleryEnabled:true,overviewImage:image,projects:[{images:[{image}]}]},gallery_photos:[{image}]};
 const original=structuredClone(host);const result=await storefrontMediaURLs(host,'https://example.com',hash);
 assert.equal(JSON.stringify(result).includes('data:image/'),false);assert.deepEqual(host,original);
 assert.equal(result.logo_image_data_url,result.profile_image_data_url);assert.equal(result.gallery_photos[0].image,result.logo_image_data_url);
 for(const field of ['logo_image_data_url','overview','gallery:0','project:0:0'])assert.equal(publicHostMediaSource(host,field),image);
});
test('disabled and private sections cannot be requested through the public image endpoint',()=>{
 const host={authorization_signature_data_url:image,gallery_photos:[{image}],storefront_content:{overviewEnabled:false,portfolioEnabled:false,galleryEnabled:false,overviewImage:image,projects:[{images:[{image}]}]}};
 for(const field of ['authorization_signature_data_url','overview','gallery:0','project:0:0','gallery:-1','project:0:999'])assert.equal(publicHostMediaSource(host,field),undefined);
});

test('stored media responses use the real PNG or JPEG signature',()=>{
 assert.equal(storefrontImageContentType(Buffer.from([137,80,78,71,13,10,26,10]),'image/jpeg'),'image/png');
 assert.equal(storefrontImageContentType(Buffer.from([255,216,255,224]),'image/png'),'image/jpeg');
 assert.equal(storefrontImageContentType(Buffer.from([]),'image/png'),'image/png');
});

test('Services photos use versioned URLs and remain private when Services is hidden',async()=>{
 const host={business_name:'Studio',storefront_content:{servicesEnabled:true,serviceCatalog:[{id:'one',title:'Consultation',image}]}};
 const original=structuredClone(host);const result=await storefrontMediaURLs(host,'https://example.com',hash);
 assert.ok(result.storefront_content.serviceCatalog[0].image.includes('field=service%3A0'));
 assert.deepEqual(host,original);assert.equal(publicHostMediaSource(host,'service:0'),image);
 host.storefront_content.servicesEnabled=false;
 assert.equal(publicHostMediaSource(host,'service:0'),undefined);
 assert.deepEqual((await storefrontMediaURLs(host,'https://example.com',hash)).storefront_content.serviceCatalog,[]);
});

test('editing a public service photo restores only the same saved bytes for that service',async()=>{
 const host={business_name:'Studio',storefront_content:{servicesEnabled:true,serviceCatalog:[{id:'one',title:'Consultation',image}]}};
 const publicHost=await storefrontMediaURLs(host,'https://example.com',hash);
 const incoming=publicHost.storefront_content.serviceCatalog;
 assert.equal((await restoreServiceCatalogImages(incoming,host,'https://example.com',hash))[0].image,image);
 for(const changed of [{...incoming[0],id:'another'},{...incoming[0],image:incoming[0].image.replace('example.com','evil.invalid')},{...incoming[0],image:incoming[0].image.replace('storefront=Studio','storefront=Other')},{...incoming[0],image:incoming[0].image.replace(/version=.*/, 'version=wrong')}]) {
  assert.equal((await restoreServiceCatalogImages([changed],host,'https://example.com',hash))[0].image,changed.image);
 }
});
