import test from 'node:test';
import assert from 'node:assert/strict';
import { preserveProductMedia, publicProduct } from '../netlify/functions/_shared/product-media-policy.mjs';
const previous = {product_image_url:'https://example.com/front.jpg', product_image_asset_key:'front', product_photo_urls:['https://example.com/front.jpg','https://example.com/side.jpg']};
test('metadata-only updates retain both image and gallery references without mutating history', () => {
  const result = preserveProductMedia({product_title:'Updated'}, previous);
  assert.equal(result.product_image_url, previous.product_image_url);
  assert.deepEqual(result.product_photo_urls, previous.product_photo_urls);
  result.product_photo_urls.push('new');
  assert.equal(previous.product_photo_urls.length, 2);
});
test('explicit removals cannot resurrect old image assets or gallery photos', () => {
  const result = preserveProductMedia({product_image_url:'', product_photo_urls:[]}, previous);
  assert.equal(result.product_image_url, '');
  assert.equal(result.product_image_asset_key, undefined);
  assert.deepEqual(result.product_photo_urls, []);
});
test('replacing the cover retains an omitted gallery and discards the stale cover asset', () => {
  const result = preserveProductMedia({product_image_data_url:'new-data'}, previous);
  assert.equal(result.product_image_asset_key, undefined);
  assert.deepEqual(result.product_photo_urls, previous.product_photo_urls);
});
test('public catalog projection excludes internal operational notes while preserving public description', () => {
  const result = publicProduct({product_description:'Food', product_notes:'private', media_notes:'private', review_note:'private', reviewed_by:'admin@example.com', product_image_url:'image'});
  assert.deepEqual(result, {product_description:'Food', product_image_url:'image'});
});
