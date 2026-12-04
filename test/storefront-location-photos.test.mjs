import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {applyStatus} from '../netlify/functions/market-directory.mjs';
import {locationPhotoSlots, normalizeLocationPhotos, publicLocationPhotos, prepareLocationPhotos} from '../netlify/functions/_shared/storefront-location-photos.mjs';
import {storefrontMediaURLs, publicHostMediaSource} from '../netlify/functions/_shared/storefront-media.mjs';
const image='data:image/png;base64,iVBORw0KGgo=';
const hash=async value=>createHash('sha256').update(value).digest('hex');
test('all five optional slots preserve explicit removals and survive older app saves',()=>{
 const photos=Object.fromEntries(locationPhotoSlots.map(slot=>[slot,image])); photos.front='';
 const host={business_name:'Studio',location_photos:photos};
 assert.deepEqual(normalizeLocationPhotos(photos),photos);
 assert.deepEqual(applyStatus(host,{payload:{phone:'123'}}).location_photos,photos);
 const changed=applyStatus(host,{payload:{location_photos:{inside:''}}});
 assert.equal(changed.location_photos.front,'');assert.equal(changed.location_photos.inside,'');assert.equal(changed.location_photos.side,image);
});
test('new uploads validate bytes and reject private/unsupported references',async()=>{
 assert.deepEqual((await prepareLocationPhotos({front:image,inside:''},{},'Studio','https://example.com',hash)).photos,{front:image,inside:''});
 for(const value of [{bad:image},{front:123},{front:'https://other.example/photo.jpg'},{front:'data:image/png;base64,aGVsbG8='},[]]) assert.ok((await prepareLocationPhotos(value,{},'Studio','https://example.com',hash)).error);
});
test('public location images use shared versioned URLs and round-trip without overwriting bytes',async()=>{
 const host={business_name:'Studio',location_photos:{front:image,inside:image},storefront_content:{galleryEnabled:true}};
 const converted=await storefrontMediaURLs(host,'https://example.com',hash);
 assert.equal(host.location_photos.front,image);assert.ok(converted.location_photos.front.startsWith('https://'));
 assert.equal(publicHostMediaSource(host,'location:inside'),image);
 const saved=await prepareLocationPhotos(converted.location_photos,host.location_photos,'Studio','https://example.com',hash);
 assert.deepEqual(saved.photos,host.location_photos);
 const changed=new URL(converted.location_photos.front);changed.searchParams.set('storefront','Other');
 assert.ok((await prepareLocationPhotos({front:changed.href},host.location_photos,'Studio','https://example.com',hash)).error);
});
test('hidden gallery photos are not exposed; Front can still appear in About',()=>{
 const host={location_photos:{front:image,side:image,inside:image},storefront_content:{galleryEnabled:false,aboutEnabled:true}};
 assert.deepEqual(publicLocationPhotos(host),{front:image});assert.equal(publicHostMediaSource(host,'location:side'),undefined);
 host.storefront_content.aboutEnabled=false;assert.deepEqual(publicLocationPhotos(host),{});
});
