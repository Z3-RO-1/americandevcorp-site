import { createHash, createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { Environment, SignedDataVerifier } from "@apple/app-store-server-library";
import { json } from "./json.mjs";

export const ownerProductID = "com.americandevcorp.marketdirectory.live_storefront.monthly";
export const ownerPermissions = { can_manage_products: true, can_request_edits: true, can_view_analytics: true, can_view_customer_contacts: true };
const bundleID = "american-dev-corp.The-Market-Directory";
// DER from Apple's public certificate authority: https://www.apple.com/certificateauthority/AppleRootCA-G3.cer
const appleRoot = Buffer.from("MIICQzCCAcmgAwIBAgIILcX8iNLFS5UwCgYIKoZIzj0EAwMwZzEbMBkGA1UEAwwSQXBwbGUgUm9vdCBDQSAtIEczMSYwJAYDVQQLDB1BcHBsZSBDZXJ0aWZpY2F0aW9uIEF1dGhvcml0eTETMBEGA1UECgwKQXBwbGUgSW5jLjELMAkGA1UEBhMCVVMwHhcNMTQwNDMwMTgxOTA2WhcNMzkwNDMwMTgxOTA2WjBnMRswGQYDVQQDDBJBcHBsZSBSb290IENBIC0gRzMxJjAkBgNVBAsMHUFwcGxlIENlcnRpZmljYXRpb24gQXV0aG9yaXR5MRMwEQYDVQQKDApBcHBsZSBJbmMuMQswCQYDVQQGEwJVUzB2MBAGByqGSM49AgEGBSuBBAAiA2IABJjpLz1AcqTtkyJygRMc3RCV8cWjTnHcFBbZDuWmBSp3ZHtfTjjTuxxEtX/1H7YyYl3J6YRbTzBPEVoA/VhYDKX1DyxNB0cTddqXl5dvMVztK517IDvYuVTZXpmkOlEKMaNCMEAwHQYDVR0OBBYEFLuw3qFYM4iapIqZ3r6966/ayySrMA8GA1UdEwEB/wQFMAMBAf8wDgYDVR0PAQH/BAQDAgEGMAoGCCqGSM49BAMDA2gAMGUCMQCD6cHEFl4aXTQY2e3v9GwOAEZLuN+yRhHFD/3meoyhpmvOwgPUnPWTxnS4at+qIxUCMG1mihDK1A3UT82NQz60imOlM27jbdoXt2QfyFMm+YhidDkLF1vLUagM6BgD56KyKA==", "base64");
const digest = value => createHash("sha256").update(value).digest("hex");
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clean = value => typeof value === "string" ? value.trim() : "";
const environmentVerifiers = new Map();

export function ownerStoreKitVerifier(sandbox) {
  const environment = sandbox ? Environment.SANDBOX : Environment.PRODUCTION;
  if (!environmentVerifiers.has(environment)) {
    environmentVerifiers.set(environment, new SignedDataVerifier([appleRoot], true, environment, bundleID, 6773544566));
  }
  return environmentVerifiers.get(environment);
}

export function sponsoredEnrollment(fields) {
  // Managed intake is a private onboarding draft regardless of whether the
  // separate sponsorship invitation rollout is enabled.
  const {onboarding_action, onboarding_stage, ...draft} = fields;
  return { ...draft, ...ownerPermissions, is_sponsored_by_market_directory: true,
    is_live_subscription_active: false, status: "Frozen", onboarding_stage: "quality_control" };
}

export function ownerEnrollmentProfile(input) {
  const fields = {};
  for (const [key, max] of Object.entries({ email:254, business_name:150, owner_name:100, city:100, state:2, category_name:100, business_summary:600 })) {
    const value = clean(input[key]);
    if (!value || value.length > max) return null;
    fields[key] = value;
  }
  fields.email = fields.email.toLowerCase();
  fields.state = fields.state.toUpperCase();
  if (!emailPattern.test(fields.email) || !/^[A-Z]{2}$/.test(fields.state) || input.authorized !== true) return null;
  return fields;
}

export function appleOwnerEvent(transaction, revoked = false) {
  const token = clean(transaction?.appAccountToken).toLowerCase();
  const originalID = clean(transaction?.originalTransactionId);
  const transactionID = clean(transaction?.transactionId);
  const expiresAt = transaction?.expiresDate;
  const signedAt = transaction?.signedDate;
  if (transaction?.productId !== ownerProductID || transaction?.inAppOwnershipType !== "PURCHASED"
      || transaction?.type !== "Auto-Renewable Subscription"
      || !/^\d{1,30}$/.test(originalID) || !/^\d{1,30}$/.test(transactionID)
      || (token && !uuid.test(token)) || !Number.isSafeInteger(expiresAt) || expiresAt <= 0
      || !Number.isSafeInteger(signedAt) || signedAt <= 0) return null;
  return { token, originalID, transactionID, expiresAt, signedAt, revoked: revoked || Boolean(transaction.revocationDate) };
}

// Newer signed observations win per transaction; a replay of the original
// purchase cannot undo a later refund or replace a renewal.
export function ownerMembershipExpirations(records) {
  const transactions = new Map();
  for (const { endpoint, payload: event } of records) {
    if (endpoint !== "apple-owner-membership-event" || !event?.token) continue;
    const key = event.token + ":" + event.transactionID;
    const previous = transactions.get(key);
    if (!previous || event.signedAt > previous.signedAt || (event.signedAt === previous.signedAt && event.revoked)) {
      transactions.set(key, event);
    }
  }
  const result = new Map();
  for (const event of transactions.values()) {
    if (!event.revoked) result.set(event.token, Math.max(result.get(event.token) || 0, event.expiresAt));
  }
  return result;
}

export function ownerMembershipBlocked(host, now = Date.now()) {
  return Boolean(host.owner_subscription_account_token && !host.is_sponsored_by_market_directory
    && !(host.owner_apple_active_until > now));
}

export function createOwnerEnrollment({ store, secret, limit, send, conflict, create, token, consent = () => null,
  consentRequired = () => false, now = () => Date.now() }) {
  const hashCode = (id, code) => createHmac("sha256", secret()).update(id + ":" + code).digest();
  return {
    async request(input, ip) {
      const profile = ownerEnrollmentProfile(input);
      if (!profile) return json({error:"Complete the business details and confirm you are authorized to list it."}, {status:400});
      const accepted = consent(input,now(),profile.email);
      if (consentRequired() && !accepted) return json({error:"Review and accept the current storefront terms before enrolling."},{status:400});
      if (accepted) profile.owner_content_consent = accepted;
      if (ip) {
        const networkLimit = await limit("owner-enrollment-network", ip, {limit:12,windowMs:900000});
        if (networkLimit) return networkLimit;
      }
      const limited = await limit("owner-enrollment-send", profile.email, {limit:1,windowMs:60000});
      if (limited) return limited;
      if (await conflict(profile)) return json({error:"This business or email already has a listing. Sign in as an owner or contact support."}, {status:409});
      const id = randomUUID();
      const code = String(randomInt(0, 1000000)).padStart(6, "0");
      const key = "request-" + id;
      await store().setJSON(key, {profile, codeHash:hashCode(id,code).toString("hex"), expiresAt:now()+600000});
      let sent;
      try {
        sent = await send({to:profile.email,subject:"Verify your Business Directory owner email",
          text:`Your owner enrollment code is ${code}. It expires in 10 minutes. No subscription has been started. If you didn't request this, ignore this message.`});
      } catch { sent = null; }
      if (!sent?.sent) {
        await store().delete(key);
        return json({error:"We couldn't send the email code. Please try again shortly."}, {status:503});
      }
      return json({ok:true, challenge:id});
    },
    async verify(input, ip) {
      const id = clean(input.challenge);
      const code = clean(input.code);
      if (!uuid.test(id) || !/^\d{6}$/.test(code)) return json({error:"Enter a valid 6-digit code."}, {status:400});
      if (ip) {
        const networkLimit = await limit("owner-enrollment-code-network", ip, {limit:30,windowMs:900000});
        if (networkLimit) return networkLimit;
      }
      const record = await store().get("request-"+id,{type:"json"});
      if (!record || record.expiresAt <= now()) return json({error:"Invalid or expired owner code."}, {status:401});
      if (consentRequired() && !record.profile.owner_content_consent) return json({error:"Start enrollment again to review the current terms."},{status:409});
      const limited = await limit("owner-enrollment-code", record.profile.email, {limit:5,windowMs:900000});
      if (limited) return limited;
      if (!timingSafeEqual(Buffer.from(record.codeHash,"hex"), hashCode(id,code))) return json({error:"Invalid or expired owner code."}, {status:401});
      const used = await store().setJSON("used-"+id,{usedAt:now()},{onlyIfNew:true});
      if (!used.modified) return json({error:"Code already used. Sign in as an owner to continue."}, {status:409});
      const host = await create(record.profile);
      if (!host) return json({error:"A listing already exists. Sign in as an owner or contact support."}, {status:409});
      return json({ok:true,email:host.email,storefront_name:host.business_name,store_host_token:await token(host)});
    }
  };
}

export function createAppleOwnerBilling({ store, loadHosts, write, verifier, enabled }) {
  async function save(transaction, notification) {
    const event = appleOwnerEvent(transaction, ["REFUND","REVOKE"].includes(notification?.notificationType));
    if (!event) return null;
    const key = "apple-transaction-" + digest(event.originalID);
    let linked = await store().get(key,{type:"json"});
    if (!event.token && linked) event.token = linked.token;
    if (!event.token) return null;
    const host = (await loadHosts()).find(candidate => candidate.owner_subscription_account_token === event.token
      && !candidate.storefront_archived && candidate.status !== "Scheduled for Deletion");
    if (!host) return null;
    if (!linked) {
      await store().setJSON(key, {token:event.token}, {onlyIfNew:true});
      linked = await store().get(key,{type:"json"});
    }
    if (linked?.token !== event.token) return null;
    await write("market_apple_owner_event_"+digest(JSON.stringify(event)), event);
    return event;
  }
  return {
    async sync(input, host) {
      if (!enabled()) return json({error:"Owner subscriptions aren't available yet."},{status:503});
      if (!host?.owner_subscription_account_token || host.status !== "Active" || host.storefront_archived
          || host.is_sponsored_by_market_directory) return json({error:"This storefront cannot start Apple billing."},{status:403});
      let transaction;
      try { transaction = await verifier().verifyAndDecodeTransaction(clean(input.signed_transaction)); }
      catch { return json({error:"Apple couldn't verify this subscription. No owner access was unlocked."},{status:422}); }
      if (clean(transaction.appAccountToken).toLowerCase() !== host.owner_subscription_account_token) {
        return json({error:"This subscription belongs to another owner account."},{status:409});
      }
      const event = await save(transaction);
      if (!event) return json({error:"This subscription couldn't be linked to this storefront."},{status:409});
      const fresh = (await loadHosts()).find(candidate => candidate.key === host.key);
      return json({ok:true, active: Boolean(fresh && !ownerMembershipBlocked(fresh))});
    },
    async notify(input) {
      let notice, transaction;
      const signed = clean(input.signedPayload);
      if (!signed || signed.length > 100000) return json({error:"Invalid Apple notification."},{status:400});
      try {
        const apple = verifier();
        notice = await apple.verifyAndDecodeNotification(signed);
        if (!notice.data?.signedTransactionInfo) return json({ok:true, ignored:true});
        transaction = await apple.verifyAndDecodeTransaction(notice.data.signedTransactionInfo);
      } catch {
        return json({error:"Apple notification verification failed."},{status:400});
      }
      const saved = await save(transaction,notice);
      return json({ok:true, ignored:!saved});
    }
  };
}
