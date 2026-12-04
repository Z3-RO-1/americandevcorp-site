// Use with DIRECTORY_TEST_SPONSORSHIP=1 node scripts/test-directory-server.mjs.
import assert from "node:assert/strict";

const port = Number(process.env.DIRECTORY_TEST_PORT || 8779);
const origin = `http://127.0.0.1:${port}`;
async function request(path, payload, token) {
  const response = await fetch(origin + path, {
    method: payload === undefined ? "GET" : "POST",
    headers: {
      ...(payload === undefined ? {} : {"Content-Type": "application/json"}),
      ...(token ? {Authorization: "Bearer " + token} : {})
    },
    body: payload === undefined ? undefined : JSON.stringify(payload),
    signal: AbortSignal.timeout(10_000)
  });
  return {status: response.status, ...await response.json()};
}
const call = (name, data, token) => request("/api/market-directory/" + name, data, token);
const email = "isolated-sponsor@example.invalid";
const pilot = process.env.DIRECTORY_TEST_SPONSORSHIP_PILOT_EMAIL === email;
const name = "Isolated Sponsored Studio";
const state = () => request("/__state");

assert.equal((await request("/__health")).isolatedStorage, true);
assert.equal((await request("/__reset", {})).status, 200);
const admin = await call("admin-session", {email:"gilbert.aguirre.office@gmail.com",password:"WalkthroughOnly!123"});
assert.equal(admin.status, 200);
if (pilot) {
  const rejected = await call("admin-sponsorship-roster", {email:"not-allowlisted@example.invalid",business_name:"Not a Pilot"}, admin.admin_token);
  assert.equal(rejected.status,403);
  assert.equal((await state()).emails.length,0);
}
const issued = await call("admin-sponsorship-roster", {email,business_name:name}, admin.admin_token);
assert.equal(issued.status, 200, issued.error);
assert.equal(issued.invitation.position, 1);
assert.equal(issued.sent, true);
const inviteCode = (await state()).emails.at(-1).text.match(/sponsorship code ([A-F0-9-]+)/)[1];
assert.equal((await call("store-host-code-request", {email})).status, 200);
const code = (await state()).emails.at(-1).text.match(/code is (\d{6})/)[1];
assert.equal((await call("store-host-code-verify", {email:"wrong-owner@example.invalid",code})).status, 401);
const setup = await call("store-host-code-verify", {email,code});
assert.equal(setup.status, 200, setup.error);
assert.equal(setup.invite_required, true);
assert.equal(setup.store_host_token, undefined);
assert.equal(setup.business_id, issued.invitation.business_id);

const form = {setup_token:setup.setup_token,invite_code:inviteCode,owner_name:"Test Owner",
  category_name:"Local Services",city:"Portland",state:"OR",business_summary:"Isolated test listing.",
  consent_version:"directory-owner-consent-2026-11-v1",authority_confirmed:true,
  listing_permission:true,terms_accepted:true,marketing_permission:false};
assert.equal((await call("sponsored-owner-claim", {...form,terms_accepted:false})).status, 400);
assert.equal((await call("sponsored-owner-claim", {...form,invite_code:"0000-0000-0000-0000"})).status, 401);
const owner = await call("sponsored-owner-claim", form);
assert.equal(owner.status, 200, owner.error);
assert.ok(owner.store_host_token);
assert.equal((await call("sponsored-owner-claim", form)).status, 409);
const overview = await call("store-hosts", undefined, owner.store_host_token);
assert.equal(overview.store_hosts.length, 1);
const [listing] = overview.store_hosts;
assert.equal(listing.business_name, name);
assert.equal(listing.status, "Frozen");
assert.equal(listing.is_sponsored_by_market_directory, true);
assert.equal(listing.owner_content_consent.marketing_permission, false);
assert.equal((await call("shared-business?id=" + setup.business_id)).status, 404);
if (pilot) {
  assert.equal(listing.sponsorship_test_only,true);
  assert.equal((await call("storefront-status",{business_name:name,onboarding_action:"approve_qc"},admin.admin_token)).status,200);
  assert.equal((await call("storefront-status",{business_name:name,onboarding_action:"publish"},admin.admin_token)).status,409);
  assert.equal((await call("shared-business?id=" + setup.business_id)).status,404);
}
const roster = await call("admin-sponsorship-roster", undefined, admin.admin_token);
assert.equal(roster.invitations[0].state, "claimed");
console.log("Sponsorship verified through the real API handler with isolated storage and mail.");
