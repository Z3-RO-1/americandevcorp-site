import { createHash } from 'node:crypto';
import { normalizeLocationPhotos } from './storefront-location-photos.mjs';

export function photoFingerprint(image) {
  const value = String(image || '').trim();
  if (value.startsWith('data:image/')) return createHash('sha256').update(Buffer.from(value.split(',')[1], 'base64')).digest('hex');
  try {
    const url = new URL(value);
    const asset = url.searchParams.get('asset');
    if (asset?.startsWith('gallery-')) return asset.slice(8);
  } catch {}
  return createHash('sha256').update(value).digest('hex');
}

export function galleryLocationImports(host, legacyFront = '', fallback = {}) {
  if (host.gallery_locations_version >= 2) return [];
  const locations = normalizeLocationPhotos(host.location_photos);
  const candidates = [
    ['Storefront', Object.hasOwn(locations, 'storefront') ? locations.storefront : host.cover_image_data_url || fallback.storefront],
    ['Front', Object.hasOwn(locations, 'front') ? locations.front : legacyFront],
    ['Side', locations.side], ['Parking', locations.parking], ['Inside', locations.inside],
    ['Logo', host.logo_image_data_url || fallback.logo]
  ];
  const seen = new Set((host.gallery_photos || []).map(photo => photoFingerprint(photo.image)));
  const deleted = new Set(host.gallery_deleted_ids || []);
  const imports = [];
  for (const [caption, image] of candidates) {
    if (!image) continue;
    const prefix = 'legacy-' + caption.toLowerCase() + '-';
    if (host.gallery_locations_migrated && [...(host.gallery_photos || []).map(photo => photo.id), ...deleted].some(id => id.startsWith(prefix))) continue;
    const fingerprint = photoFingerprint(image);
    const id = 'legacy-' + caption.toLowerCase() + '-' + fingerprint.slice(0, 40);
    if (seen.has(fingerprint) || deleted.has(id)) continue;
    seen.add(fingerprint);
    imports.push({id, image, caption});
  }
  return imports;
}

// Apply an append-only delta so other gallery edits are never overwritten.
export function applyGalleryImports(host, imports) {
  const photos = [...(host.gallery_photos || [])];
  const deleted = host.gallery_deleted_ids || [];
  const seen = new Set(photos.map(photo => photoFingerprint(photo.image)));
  for (const photo of imports || []) {
    const fingerprint = photoFingerprint(photo.image);
    if (deleted.includes(photo.id) || photos.some(item => item.id === photo.id) || seen.has(fingerprint)) continue;
    photos.push(photo);
    seen.add(fingerprint);
  }
  return {...host, gallery_photos:photos};
}

// Older app builds already append these legacy images locally.
export function clientGalleryPhotos(photos, unified) {
  return unified ? (photos || []) : (photos || []).filter(photo => !photo.id.startsWith('legacy-'));
}
