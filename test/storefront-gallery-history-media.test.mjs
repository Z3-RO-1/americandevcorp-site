import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {historicalGalleryMediaSource} from '../netlify/functions/_shared/storefront-media.mjs';
const hash=async value=>createHash('sha256').update(value).digest('hex');
const image='data:image/png;base64,aGVsbG8=';
const version=await hash(image);
const url=`https://example.com/api/market-directory/storefront-media?storefront=Studio&field=cover_image_data_url&version=${version}`;
const host={business_name:'Studio',storefront_content:{galleryEnabled:true},gallery_photos:[{id:'legacy-storefront-original',caption:'Storefront',image:url}]};
const records=[{endpoint:'storefront-status',payload:{business_name:'Studio',cover_image_data_url:image}}];
test('Gallery keeps its referenced original cover after branding changes',async()=>{
 const original=structuredClone(host);
 assert.equal(await historicalGalleryMediaSource(host,url,records,hash),image);
 assert.deepEqual(host,original);
});
test('unreferenced historical versions and disabled Gallery remain unavailable',async()=>{
 assert.equal(await historicalGalleryMediaSource({...host,gallery_photos:[]},url,records,hash),undefined);
 assert.equal(await historicalGalleryMediaSource({...host,storefront_content:{galleryEnabled:false}},url,records,hash),undefined);
 assert.equal(await historicalGalleryMediaSource(null,url,records,hash),undefined);
});
test('only matching business, endpoint, bytes and version can be recovered',async()=>{
 for(const altered of [[],[{...records[0],endpoint:'support-request'}],[{...records[0],payload:{...records[0].payload,business_name:'Other'}}],[{...records[0],payload:{...records[0].payload,cover_image_data_url:'data:image/png;base64,b3RoZXI='}}]]) {
  assert.equal(await historicalGalleryMediaSource(host,url,altered,hash),undefined);
 }
});
test('a reference on another origin cannot expose an old upload',async()=>{
 assert.equal(await historicalGalleryMediaSource({...host,gallery_photos:[{image:url.replace('example.com','other.com')}]},url,records,hash),undefined);
});
test('private fields cannot be recovered even if a Gallery reference is malformed',async()=>{
 const privateURL=url.replace('cover_image_data_url','authorization_signature_data_url');
 assert.equal(await historicalGalleryMediaSource({...host,gallery_photos:[{image:privateURL}]},privateURL,[{...records[0],payload:{...records[0].payload,authorization_signature_data_url:image}}],hash),undefined);
});
test('history with no original bytes remains unavailable rather than substituting another image',async()=>{
 assert.equal(await historicalGalleryMediaSource(host,url,[{...records[0],payload:{...records[0].payload,cover_image_data_url:url}}],hash),undefined);
});

test('lazy raw history stops when the exact original is found',async()=>{
 let visited=0;
 async function* originalUploads() { visited++; yield records[0]; visited++; throw new Error('Must not read unused history'); }
 assert.equal(await historicalGalleryMediaSource(host,url,originalUploads(),hash),image);
 assert.equal(visited,1);
});
