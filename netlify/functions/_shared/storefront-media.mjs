import { publicServiceCatalog } from './storefront-services.mjs';
import { locationPhotoSlots, publicLocationPhotos } from './storefront-location-photos.mjs';
export const storefrontMediaFields = new Set([
  'logo_image_data_url', 'cover_image_data_url', 'directory_thumbnail_image_data_url',
  'featured_first_image_data_url', 'featured_large_image_data_url', 'featured_compact_image_data_url', 'profile_image_data_url'
]);

export function publicHostMediaSource(host, field) {
  if (storefrontMediaFields.has(field)) return host?.[field];
  const location = /^location:(storefront|front|side|parking|inside)$/.exec(field || '');
  if (location) return publicLocationPhotos(host)[location[1]];
  if (field === 'overview') return host?.storefront_content?.overviewEnabled ? host.storefront_content.overviewImage : undefined;
  const service = /^service:(\d{1,3})$/.exec(field || '');
  if (service) return publicServiceCatalog(host?.storefront_content)?.[Number(service[1])]?.image;
  const gallery = /^gallery:(\d{1,3})$/.exec(field || '');
  if (gallery && host?.storefront_content?.galleryEnabled !== false) return host?.gallery_photos?.[Number(gallery[1])]?.image;
  const project = /^project:(\d{1,3}):(\d{1,3})$/.exec(field || '');
  if (project && host?.storefront_content?.portfolioEnabled) return host.storefront_content.projects?.[Number(project[1])]?.images?.[Number(project[2])]?.image;
  return undefined;
}

export async function storefrontMediaURLs(host, requestURL, hash) {
  const output = {...host, location_photos: {...publicLocationPhotos(host)}, storefront_content:{...host.storefront_content,
    serviceCatalog:publicServiceCatalog(host.storefront_content)?.map(service=>({...service})),
    projects:host.storefront_content?.projects?.map(project=>({...project,images:project.images?.map(image=>({...image}))}))},
    gallery_photos:host.storefront_content?.galleryEnabled === false ? [] : host.gallery_photos?.map(photo=>({...photo}))};
  const bySource = new Map();
  const writes = [];
  function replace(source,field,assign) {
    if (typeof source !== 'string' || !/^data:image\/(jpeg|png);base64,/.test(source)) return;
    if (!bySource.has(source)) bySource.set(source,(async()=>{
      const url = new URL('/api/market-directory/storefront-media', requestURL);
      url.searchParams.set('storefront', host.business_name);
      url.searchParams.set('field', field);
      url.searchParams.set('version', await hash(source));
      return url.href;
    })());
    writes.push(bySource.get(source).then(assign));
  }
  for (const field of storefrontMediaFields) replace(host[field],field,value=>output[field]=value);
  for (const slot of locationPhotoSlots) replace(output.location_photos[slot],`location:${slot}`,value=>output.location_photos[slot]=value);
  if (host.storefront_content?.overviewEnabled) replace(host.storefront_content.overviewImage,'overview',value=>output.storefront_content.overviewImage=value);
  output.storefront_content.serviceCatalog?.forEach((service,index)=>replace(service.image,`service:${index}`,value=>service.image=value));
  output.gallery_photos?.forEach((photo,index)=>replace(photo.image,`gallery:${index}`,value=>photo.image=value));
  if (host.storefront_content?.portfolioEnabled) output.storefront_content.projects?.forEach((project,index)=>project.images?.forEach((image,slot)=>replace(image.image,`project:${index}:${slot}`,value=>image.image=value)));
  await Promise.all(writes);
  return output;
}

// Older uploads occasionally labelled PNG bytes as JPEG. Serve their actual format.
export function storefrontImageContentType(bytes, fallback) {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  return fallback;
}

// A migrated Gallery entry can intentionally retain an older branding upload.
// Only recover versions explicitly referenced by the current public Gallery.
function storedReferenceMatches(source, requested, business) {
  try {
    const url = new URL(source);
    return url.origin === requested.origin && url.pathname === requested.pathname
      && String(url.searchParams.get('storefront') || '').trim().toLowerCase() === business
      && url.searchParams.get('field') === requested.searchParams.get('field')
      && url.searchParams.get('version') === requested.searchParams.get('version');
  } catch { return false; }
}

export function galleryReferencesMediaVersion(host, requestURL) {
  if (!host || host.storefront_content?.galleryEnabled === false) return false;
  const requested = new URL(requestURL);
  const field = requested.searchParams.get('field');
  const version = requested.searchParams.get('version');
  const business = String(host.business_name || '').trim().toLowerCase();
  if (!business || !/^[a-f0-9]{64}$/.test(version || '')) return false;
  if (!storefrontMediaFields.has(field) && !/^location:(storefront|front|side|parking|inside)$/.test(field || '')) return false;
  return (host.gallery_photos || []).some(photo => storedReferenceMatches(photo.image, requested, business));
}

export function storefrontReferencesMediaVersion(host, requestURL) {
  if (!host) return false;
  const requested = new URL(requestURL);
  const field = requested.searchParams.get('field');
  if (storefrontMediaFields.has(field) && /^[a-f0-9]{64}$/.test(requested.searchParams.get('version') || '')
      && storedReferenceMatches(host[field], requested, String(host.business_name).trim().toLowerCase())) return true;
  return galleryReferencesMediaVersion(host, requestURL);
}

export async function historicalGalleryMediaSource(host, requestURL, records, hash) {
  if (!storefrontReferencesMediaVersion(host, requestURL)) return undefined;
  const requested = new URL(requestURL);
  const field = requested.searchParams.get('field');
  const version = requested.searchParams.get('version');
  const business = String(host.business_name).trim().toLowerCase();
  for await (const record of records) {
    if (!['store-host-signup','storefront-status'].includes(record.endpoint)) continue;
    const payload = record.payload || {};
    if (String(payload.business_name || '').trim().toLowerCase() !== business) continue;
    const source = publicHostMediaSource(payload, field);
    if (typeof source === 'string' && /^data:image\/(jpeg|png);base64,/.test(source) && await hash(source) === version) return source;
  }
  return undefined;
}

// Owner editors may start from the public URL projection. Restore only the exact
// image already saved for that service; never fetch arbitrary external URLs.
export async function restoreServiceCatalogImages(catalog, host, requestURL, hash) {
  if (!Array.isArray(catalog)) return catalog;
  const origin = new URL(requestURL).origin;
  return Promise.all(catalog.map(async service => {
    const stored = host.storefront_content?.serviceCatalog?.find(item => item.id === service?.id)?.image;
    if (!stored || typeof service?.image !== 'string' || service.image.startsWith('data:')) return service;
    try {
      const url = new URL(service.image);
      if (url.origin === origin && url.pathname === '/api/market-directory/storefront-media'
          && String(url.searchParams.get('storefront') || '').trim().toLowerCase() === String(host.business_name).trim().toLowerCase()
          && publicHostMediaSource(host, url.searchParams.get('field')) === stored
          && url.searchParams.get('version') === await hash(stored)) return {...service, image: stored};
    } catch {}
    return service;
  }));
}
