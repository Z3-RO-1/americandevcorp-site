import assert from "node:assert/strict";
import test from "node:test";
import { listStoreJSONByPrefixes } from "../netlify/functions/_shared/storage.mjs";

test("history reads bound concurrency and preserve the final image values across partial edits and clears", async () => {
  const records = Array.from({ length: 40 }, (_, i) => ({
    key: `market_storefront_status_${1700000000000 + i}_test`,
    endpoint: "storefront-status",
    createdAt: new Date(1700000000000 + i).toISOString(),
    payload: { business_name: "Example LLC", logo_image_data_url: `image-${i}` }
  }));
  records[2].payload.cover_image_data_url = "original cover";
  records[37].payload.cover_image_data_url = "";
  delete records[39].payload.logo_image_data_url;
  const source = structuredClone(records);
  let active = 0;
  let peak = 0;
  const store = {
    async list() { return { blobs: records.map(({ key }) => ({ key })) }; },
    async get(key) {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise(resolve => setTimeout(resolve, 1));
      active -= 1;
      return records.find(row => row.key === key);
    }
  };
  const compacted = await listStoreJSONByPrefixes(store, ["market_storefront_status_", "market_storefront_status_"]);
  const imageState = rows => Object.assign({}, ...rows.slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(row => row.payload));
  assert.deepEqual(imageState(compacted), imageState(source));
  assert.equal(compacted.length, 40);
  assert.equal(compacted.filter(row => Object.hasOwn(row.payload, "logo_image_data_url")).length, 1);
  assert.equal(compacted.filter(row => Object.hasOwn(row.payload, "cover_image_data_url")).length, 1);
  assert.ok(peak <= 16);
  assert.deepEqual(records, source);
});

test("media compaction keeps separate businesses and retains unrelated records", async () => {
  const rows = [
    { key: "market_storefront_status_1700000000000_a", endpoint: "storefront-status", payload: { business_name: "One", logo_image_data_url: "one" } },
    { key: "market_storefront_status_1700000000001_b", endpoint: "storefront-status", payload: { business_name: "Two", logo_image_data_url: "two" } },
    { key: "market_storefront_product_1700000000002_c", endpoint: "storefront-product", payload: { product_image_data_url: "product" } }
  ];
  const store = {
    async list() { return { blobs: rows.map(({ key }) => ({ key })) }; },
    async get(key) { return rows.find(row => row.key === key); }
  };
  const result = await listStoreJSONByPrefixes(store, ["market_"]);
  assert.equal(result.length, 3);
  assert.deepEqual(result.map(row => row.payload).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    rows.map(row => row.payload).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
});
