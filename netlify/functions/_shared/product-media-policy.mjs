// Omitted media means unchanged. Explicit empty values mean remove it.
export function preserveProductMedia(incoming, previous = {}) {
  const result = { ...incoming };
  const groups = [
    ['product_image_url', 'product_image_asset_key', 'product_image_data_url'],
    ['product_photo_urls', 'product_photo_data_urls']
  ];
  for (const group of groups) {
    if (group.some(key => Object.hasOwn(incoming, key))) continue;
    for (const key of group) {
      if (Object.hasOwn(previous, key)) result[key] = structuredClone(previous[key]);
    }
  }
  return result;
}

export function publicProduct(product) {
  const { revision_id, product_notes, media_notes, review_note, reviewed_by, ...visible } = product;
  return visible;
}
