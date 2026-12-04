import test from 'node:test';
import assert from 'node:assert/strict';
import {galleryLocationImports, applyGalleryImports, photoFingerprint} from '../netlify/functions/_shared/storefront-gallery-migration.mjs';
import {applyGalleryChange, applyStatus} from '../netlify/functions/market-directory.mjs';
const image = suffix => 'https://example.com/'+suffix+'.jpg';
test('imports five views and logo with captions and preserves existing captions', () => {
 const host={cover_image_data_url:image('cover'),logo_image_data_url:image('logo'),location_photos:{front:image('front'),side:image('side'),parking:image('parking'),inside:image('inside')},gallery_photos:[{id:'existing-photo',image:image('side'),caption:'My caption'}]};
 const imports=galleryLocationImports(host);
 assert.deepEqual(imports.map(p=>p.caption),['Storefront','Front','Parking','Inside','Logo']);
 const merged=applyGalleryImports(host,imports);
 assert.equal(merged.gallery_photos.length,6);
 assert.equal(merged.gallery_photos[0].caption,'My caption');
 assert.deepEqual(applyGalleryImports(merged,imports),merged);
});
test('explicitly removed fallbacks stay removed and migration runs only once',()=>{
 const host={location_photos:{front:'',storefront:''},cover_image_data_url:image('hero')};
 assert.deepEqual(galleryLocationImports(host,image('bundled')),[]);
 assert.deepEqual(galleryLocationImports({...host,gallery_locations_migrated:true,gallery_locations_version:2,location_photos:{}},image('bundled')),[]);
});
test('migrated photos support caption and delete without resurrection',()=>{
 const host={location_photos:{front:image('front')}};
 const imports=galleryLocationImports(host);
 let updated=applyStatus(host,{payload:{gallery_photo_imports:imports,gallery_locations_migrated:true}});
 updated={...updated,...applyGalleryChange(updated,{action:'caption',id:imports[0].id,caption:'Truck entrance'})};
 assert.equal(updated.gallery_photos[0].caption,'Truck entrance');
 updated={...updated,...applyGalleryChange(updated,{action:'delete',id:imports[0].id})};
 assert.equal(applyGalleryImports(updated,imports).gallery_photos.length,0);
 assert.deepEqual(galleryLocationImports(updated),[]);
});
test('no migration cap discards photos; equivalent stored bytes deduplicate',()=>{
 const data='data:image/png;base64,iVBORw0KGgo=';
 const host={gallery_photos:Array.from({length:24},(_,i)=>({id:'photo-'+i,image:image(i),caption:''})),location_photos:{front:data},logo_image_data_url:data};
 const imports=galleryLocationImports(host);
 assert.equal(imports.length,1);
 assert.equal(applyGalleryImports(host,imports).gallery_photos.length,25);
 assert.equal(photoFingerprint(data),photoFingerprint('https://example.com/api/market-directory/product-media?asset=gallery-'+photoFingerprint(data)));
});
test('migration requires normal admin authorization before accessing records', async()=>{
 const {default:handler}=await import('../netlify/functions/market-directory.mjs');
 const response=await handler(new Request('https://example.com/api/market-directory/storefront-gallery-migrate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({business_name:'Test business'})}));
 assert.equal(response.status,401);
});
test('older builds do not receive a second copy of automatically appended legacy photos',async()=>{
 const {clientGalleryPhotos}=await import('../netlify/functions/_shared/storefront-gallery-migration.mjs');
 const photos=[{id:'existing-photo',image:image('photo')},{id:'legacy-front-12345',image:image('front')}];
 assert.deepEqual(clientGalleryPhotos(photos,false),[photos[0]]);
 assert.deepEqual(clientGalleryPhotos(photos,true),photos);
 assert.equal(photos.length,2);
});
test('app-bundled cover and logo are backfilled without reimporting edited or deleted legacy entries',()=>{
 const host={gallery_locations_migrated:true,gallery_photos:[{id:'legacy-front-12345',image:image('old-front'),caption:'My custom caption'}],gallery_deleted_ids:['legacy-storefront-deleted']};
 const imports=galleryLocationImports(host,image('different-encoding-front'),{storefront:image('bundled-cover'),logo:image('bundled-logo')});
 assert.deepEqual(imports.map(p=>p.caption),['Logo']);
 assert.deepEqual(galleryLocationImports({...host,gallery_locations_version:2},'',{logo:image('another')}),[]);
});
