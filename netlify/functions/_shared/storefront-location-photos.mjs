export const locationPhotoSlots = ['storefront', 'front', 'side', 'parking', 'inside'];

export function normalizeLocationPhotos(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(locationPhotoSlots.filter(key => Object.hasOwn(value, key) && typeof value[key] === 'string').map(key => [key, value[key].trim()]));
}

export function publicLocationPhotos(host) {
  const photos = normalizeLocationPhotos(host?.location_photos);
  if (host?.storefront_content?.galleryEnabled !== false) return photos;
  return host?.storefront_content?.aboutEnabled !== false && Object.hasOwn(photos, 'front') ? {front: photos.front} : {};
}

// Existing public media URLs are references, not replacement image bytes.
export async function prepareLocationPhotos(value, previous, businessName, requestURL, hash) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !locationPhotoSlots.includes(key))) return {error: 'Choose a supported business location photo.'};
  const photos = {};
  for (const [slot, supplied] of Object.entries(value)) {
    if (typeof supplied !== 'string') return {error: 'Choose a valid location photo or remove it.'};
    const image = supplied.trim();
    if (!image || image === previous?.[slot]) { photos[slot] = image; continue; }
    let reference;
    try { reference = new URL(image); } catch {}
    if (reference?.origin === new URL(requestURL).origin && reference.pathname === '/api/market-directory/storefront-media'
        && reference.searchParams.get('storefront') === businessName && reference.searchParams.has('field')
        && previous?.[slot] && reference.searchParams.get('version') === await hash(previous[slot])) {
      photos[slot] = previous[slot]; continue;
    }
    const match = /^data:image\/(jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(image);
    if (!match) return {error: 'Location photos must be uploaded JPEG or PNG images.'};
    const bytes = Buffer.from(match[2], 'base64');
    const valid = match[1] === 'jpeg' ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
      : bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
    if (!valid || bytes.length > 1024 * 1024) return {error: 'Use a valid location photo smaller than 1 MB.'};
    photos[slot] = image;
  }
  return {photos};
}
