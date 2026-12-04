import { createHash, randomBytes } from "node:crypto";

export const businessIDPattern = /^BD-[A-F0-9]{16}$/;
const hash = value => createHash("sha256").update(value).digest("hex");
export const newBusinessID = () => "BD-" + randomBytes(8).toString("hex").toUpperCase();
export const legacyBusinessID = recordID => "BD-" + hash("directory-business:" + recordID).slice(0, 16).toUpperCase();
export const businessID = value => {
  const id = typeof value === "string" ? value.trim().toUpperCase() : "";
  return businessIDPattern.test(id) ? id : "";
};
const savedKey = email => "consumer-saved-businesses/" + hash(email.toLowerCase());

export function latestBusinessVotes(records, email, identity) {
  const votes = new Map();
  for (const { endpoint, payload, createdAt } of records) {
    if (endpoint !== "storefront-upvote" || typeof payload?.consumer_email !== "string" || payload.consumer_email.toLowerCase() !== email) continue;
    const name = payload.storefront_name || payload.business_name;
    if (typeof name !== "string" || !name.trim()) continue;
    const key = identity(name);
    const date = payload.updated_at || createdAt || "";
    if (!votes.has(key) || date > votes.get(key).at) {
      votes.set(key, {name, at:date, upvoted:payload.upvoted === true || payload.upvoted === "true"});
    }
  }
  return [...votes.values()].filter(vote => vote.upvoted).sort((a,b) => b.at.localeCompare(a.at));
}

export function createSavedBusinesses({ store, initialSaved, now = () => new Date().toISOString() }) {
  async function read(email) {
    const key = savedKey(email);
    const saved = await store().getWithMetadata(key, { type:"json" });
    if (saved) return saved;
    const seed = Object.fromEntries(await initialSaved(email));
    await store().setJSON(key, {saved:seed}, {onlyIfNew:true});
    const current = await store().getWithMetadata(key, {type:"json"});
    if (!current?.etag) throw new Error("Unable to initialize saved businesses");
    return current;
  }
  return {
    async list(email) {
      return Object.entries((await read(email)).data.saved).sort((a,b) => b[1].localeCompare(a[1])).map(([id]) => id);
    },
    async set(email, id, saving) {
      for (let attempt = 0; attempt < 8; attempt++) {
        const current = await read(email);
        if (!current?.etag) return false;
        const saved = { ...current.data.saved };
        if (saving === Boolean(saved[id])) return true;
        if (saving) saved[id] = now();
        else delete saved[id];
        const result = await store().setJSON(savedKey(email), {saved}, {onlyIfMatch:current.etag});
        if (result.modified) return true;
      }
      return false;
    },
    delete: email => store().delete(savedKey(email))
  };
}
