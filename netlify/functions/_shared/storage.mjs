import { getStore } from "@netlify/blobs";
import { invalidateHostSnapshot, invalidateProductSnapshot } from "./catalog-snapshot.mjs";

export const requestStore = () => getStore({ name: "ios-submission-requests", consistency: "strong" });
export const applicationStore = () => getStore({ name: "ios-application-submissions", consistency: "strong" });
export const accessCodeStore = () => getStore({ name: "ios-submission-access-codes", consistency: "strong" });
export const signInCodeStore = () => getStore({ name: "site-sign-in-codes", consistency: "strong" });
export const marketDirectoryStore = () => {
  const store = getStore({ name: "market-directory-beta-intake", consistency: "strong" });
  const write = store.setJSON.bind(store);
  store.setJSON = async (key, record, options) => {
    const result = await write(key, record, options);
    if (result?.modified === false) return result;
    if (record?.endpoint === "storefront-product") await invalidateProductSnapshot();
    if (["store-host-signup", "storefront-status", "storefront-enrollment-email", "billing-receipt", "apple-owner-membership-event"].includes(record?.endpoint)) await invalidateHostSnapshot();
    return result;
  };
  return store;
};
export const marketDirectoryMediaStore = () => getStore({ name: "market-directory-media", consistency: "strong" });
export const siteAnalyticsStore = () => getStore({ name: "adc-site-analytics", consistency: "strong" });

export function makeId(prefix) {
  return `${prefix}_${Date.now()}_${crypto.randomUUID()}`;
}

export async function listStoreJSON(store) {
  const { blobs } = await store.list();
  return readStoreJSONBlobs(store, blobs);
}

export async function listStoreJSONByPrefixes(store, prefixes) {
  const normalizedPrefixes = [...new Set(prefixes.filter(Boolean))];
  const pages = await Promise.all(
    normalizedPrefixes.map((prefix) => store.list({ prefix }))
  );
  const blobsByKey = new Map();
  for (const page of pages) {
    for (const blob of page.blobs) {
      blobsByKey.set(blob.key, blob);
    }
  }

  return readStoreJSONBlobs(store, Array.from(blobsByKey.values()));
}

async function readStoreJSONBlobs(store, blobs) {
  // Status history contains full inline images. Loading every version at once
  // can exhaust function memory before the current storefronts are assembled.
  const ordered = blobs.slice().sort((a, b) => {
    const timestamp = key => Number(key.match(/_(\d{13})_/)?.[1] || 0);
    return timestamp(b.key) - timestamp(a.key) || a.key.localeCompare(b.key);
  });
  const rows = [];
  const newerMedia = new Map();
  for (let offset = 0; offset < ordered.length; offset += 16) {
    const batch = await Promise.all(ordered.slice(offset, offset + 16).map(async blob => {
      const data = await store.get(blob.key, { type: "json" });
      return data ? { key: blob.key, ...data } : null;
    }));
    batch.sort((a, b) => String(b?.createdAt || "").localeCompare(String(a?.createdAt || "")));
    for (const row of batch.filter(Boolean)) {
      if (row.endpoint === "storefront-status" && row.payload) {
        let name = String(row.payload.business_name || "").normalize("NFKD")
          .replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
        if (name === "rawjuicetimellc") name = "rawjuicetime";
        const identity = name ? `business:${name}` : `email:${String(row.payload.email || "").toLowerCase()}`;
        const fields = newerMedia.get(identity) || new Set();
        // Match applyStatus: an explicitly empty image clears the old one;
        // an omitted field inherits the last value supplied for that field.
        row.payload = { ...row.payload };
        for (const field of Object.keys(row.payload)) {
          if (!field.endsWith("_data_url")) continue;
          if (fields.has(field)) delete row.payload[field];
          else fields.add(field);
        }
        newerMedia.set(identity, fields);
      }
      rows.push(row);
    }
  }

  return rows
    .filter(Boolean)
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
}

// Read immutable originals lazily; the snapshot reader intentionally drops older
// inline media to control memory and cannot be used for versioned-image recovery.
export async function* iterateStoreJSONByPrefixes(store, prefixes, { before = "" } = {}) {
  const pages = await Promise.all([...new Set(prefixes)].map(prefix => store.list({prefix})));
  const blobs = [...new Map(pages.flatMap(page => page.blobs).map(blob => [blob.key,blob])).values()]
    .filter(blob => !before || blob.key.slice(-50) < before)
    .sort((a,b) => b.key.localeCompare(a.key));
  for (const blob of blobs) {
    const record = await store.get(blob.key, {type:'json'});
    if (record) yield record;
  }
}
