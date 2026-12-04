import assert from "node:assert/strict";
import test from "node:test";
import { isPubliclyVisible } from "../netlify/functions/market-directory.mjs";

test("published paid and sponsored listings ignore obsolete trial settings", () => {
  for (const funding of [{ is_live_subscription_active: true }, { is_sponsored_by_market_directory: true }, {}]) {
    assert.equal(isPubliclyVisible({ status: "Active", beta_service_mode: "No Trial", beta_trial_ends_at: "2000-01-01", ...funding }), true);
  }
});
test("frozen and removed listings stay hidden even with funding", () => {
  for (const status of ["Frozen", "Scheduled for Deletion", "Hidden", "Removed"]) {
    assert.equal(isPubliclyVisible({ status, is_live_subscription_active: true, is_sponsored_by_market_directory: true }), false);
  }
});
test("late listings respect the 15-day grace period, including array filtering", () => {
  const recent = { status: "Late Member", late_member_since: new Date(Date.now() - 86400000).toISOString() };
  const expired = { status: "Late Member", late_member_since: new Date(Date.now() - 16 * 86400000).toISOString() };
  assert.deepEqual([recent, expired].filter(isPubliclyVisible), [recent]);
});
