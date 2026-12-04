import assert from "node:assert/strict";
import test from "node:test";
import { createSavedBusinesses, legacyBusinessID, latestBusinessVotes } from "../netlify/functions/_shared/directory-businesses.mjs";
import { createSponsorshipRoster, ownerConsentVersion, sponsorshipCapacity } from "../netlify/functions/_shared/directory-sponsorships.mjs";
import { storefrontPreview } from "../netlify/functions/directory-share.mjs";

function memory() {
  const rows = new Map();
  let count = 0;
  return {
    getWithMetadata: async key => structuredClone(rows.get(key) || null),
    get: async key => structuredClone(rows.get(key)?.data || null),
    delete: async key => rows.delete(key),
    async setJSON(key, data, options = {}) {
      const previous = rows.get(key);
      if ((options.onlyIfNew && previous) || (options.onlyIfMatch && previous?.etag !== options.onlyIfMatch)) return {modified:false};
      rows.set(key,{data:structuredClone(data),etag:String(++count)});
      return {modified:true};
    },
    rows
  };
}

test("migration copies existing positive votes once, and later save operations never change a vote", async () => {
  const store = memory(), email = "sample@example.invalid";
  const existing = legacyBusinessID("initial-existing-row"), newID = legacyBusinessID("initial-new-row");
  const votes = ["Original","Other"].map((name,index) => ({endpoint:"storefront-upvote",createdAt:`2026-03-0${index+1}`,payload:{
    consumer_email:email,storefront_name:name,upvoted:true
  }}));
  const initialSaved = async () => latestBusinessVotes(votes,email,name=>name).map(({name,at}) => [
    name==="Original" ? existing : newID,at
  ]);
  const list = createSavedBusinesses({store:()=>store,initialSaved});
  assert.deepEqual(await list.list(email),[newID,existing]);
  votes[1].payload.upvoted = false;
  await list.set(email,existing,false);
  assert.deepEqual(await list.list(email),[newID]);
  assert.deepEqual(latestBusinessVotes(votes,email,name=>name).map(x=>x.name),["Original"]);
  await list.delete(email);
  assert.equal(store.rows.size,0);
});

test("shared preview keeps the exact business and product through the install banner without trusting hostile metadata", () => {
  const id = legacyBusinessID("business-a");
  const url = "https://external.invalid/business-directory/share/" + id + "?product_id=p-1";
  const name = 'A & B <script>';
  const photo = {photo:"profile_image_data_url",photo_version:"a".repeat(64)};
  const html = storefrontPreview(url,{id,name,city:"Portland",state:"OR",category:"Food",...photo});
  assert.match(html,/app-argument=https:\/\/americandevcorp\.com\/business-directory\//);
  assert.match(html,/business_id=BD-[A-F0-9]{16}&amp;product_id=p-1/);
  assert.match(html,/<a href="https:\/\/americandevcorp\.com\/business-directory\/\?[^"]*business_id=BD-[A-F0-9]{16}[^"]*">this storefront link<\/a>/);
  assert.doesNotMatch(html,/businessdirectory:\/\//);
  assert.match(html,/og:image/);
  assert.match(html,/field=profile_image_data_url&amp;version=a{64}/);
  assert.doesNotMatch(storefrontPreview(url,{id,name,photo:photo.photo}),/og:image/);
  assert.match(html,/A &amp; B &lt;script&gt;/);
  assert.doesNotMatch(html,/external\.invalid|A & B <script>/);
  assert.doesNotMatch(storefrontPreview(url,{id,name,restricted:true,...photo}),/og:image|product_id/);
  assert.doesNotMatch(storefrontPreview(url,null),/app-argument=|this storefront link/);
});

test("sponsored positions are serial, and a claim needs email proof, invitation and versioned consent", async () => {
  const store = memory(), mails = [], accounts = [];
  const invites = createSponsorshipRoster({store:()=>store,secret:()=>"test-secret",
    limit:async()=>null,send:async mail=>{mails.push(mail);return {sent:true};},
    conflicts:async email=>accounts.some(account=>account.email===email),
    async enroll(input, invitation, consent) {
      const result={email:invitation.email,business_name:invitation.name,id:invitation.id,consent};
      accounts.push(result); return result;
    },
    issue:async host=>"token:"+host.id
  });
  const emails = ["a@example.invalid","b@example.invalid"];
  const issued = await Promise.all(emails.map((email,index)=>invites.invite({email,business_name:"Example " + index}).then(r=>r.json())));
  assert.deepEqual(issued.map(r=>r.invitation.position).sort(),[1,2]);
  assert.equal((await (await invites.list()).json()).available,sponsorshipCapacity-2);
  assert.notEqual(issued[0].invitation.business_id,issued[1].invitation.business_id);
  assert.equal(await invites.reserved(emails[0]),true);
  const inviteCode = mails.find(m=>m.to===emails[0]).text.match(/sponsorship code ([\dA-F-]+)/)[1];
  assert.ok(!JSON.stringify([...store.rows.values()]).includes(inviteCode));
  await invites.requestCode(emails[0]);
  const emailCode = mails.at(-1).text.match(/code is (\d{6})/)[1];
  assert.equal(await invites.verifyCode(emails[1],emailCode),null);
  const proof = await invites.verifyCode(emails[0],emailCode);
  assert.equal(proof.business_id,issued[0].invitation.business_id);
  assert.equal(await invites.verifyCode(emails[0],emailCode),null);
  assert.equal((await invites.claim({setup_token:proof.setup_token,invite_code:inviteCode})).status,400);
  const form = {setup_token:proof.setup_token,invite_code:inviteCode,consent_version:ownerConsentVersion,
    authority_confirmed:true,listing_permission:true,terms_accepted:true,marketing_permission:false};
  assert.equal((await invites.claim({...form,invite_code:"BAD-CODE"})).status,401);
  const results = await Promise.all([invites.claim(form),invites.claim(form)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  assert.equal(accounts.length,1);
  assert.equal(accounts[0].consent.email,emails[0]);
  assert.equal(accounts[0].consent.marketing_permission,false);
  assert.equal(await invites.reserved(emails[0]),false);
  await invites.revoke(issued[1].invitation.business_id);
  assert.equal(await invites.reserved(emails[1]),false);
});
