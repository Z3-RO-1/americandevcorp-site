import {appleReportingEnvironment} from "./_shared/apple-reporting-configuration.mjs";
import { createDirectoryGrowth } from "./_shared/directory-growth.mjs";
import { createCredentialAttemptLimiter } from "./_shared/credential-attempt-limiter.mjs";
import { serviceCatalogFields, normalizeServiceCatalog, validateServiceCatalog, publicServiceCatalog, servicesFromOverview, serviceHighlights } from "./_shared/storefront-services.mjs";
import { normalizeStorefrontTranslations, publicStorefrontTranslations, validateStorefrontTranslations } from "./_shared/storefront-translations.mjs";
import { galleryLocationImports, applyGalleryImports, clientGalleryPhotos } from "./_shared/storefront-gallery-migration.mjs";
import { normalizeLocationPhotos, publicLocationPhotos, prepareLocationPhotos } from "./_shared/storefront-location-photos.mjs";
import { createConsumerDeviceSessions } from "./_shared/consumer-device-session.mjs";
import { listingPaymentError, findOrCreateListingSubscription } from "./_shared/listing-payment-policy.mjs";
import { publicHostMediaSource, storefrontMediaFields, storefrontMediaURLs, storefrontImageContentType, historicalGalleryMediaSource, storefrontReferencesMediaVersion, restoreServiceCatalogImages } from "./_shared/storefront-media.mjs";
import { createConsumerRecovery } from "./_shared/consumer-recovery.mjs";
import { createConsumerSignInCodes } from "./_shared/consumer-sign-in-code.mjs";
import { businessID, legacyBusinessID, createSavedBusinesses, latestBusinessVotes } from "./_shared/directory-businesses.mjs";
import { createSponsorshipRoster, ownerConsent, ownerConsentVersion } from "./_shared/directory-sponsorships.mjs";
import { preserveProductMedia, publicProduct } from "./_shared/product-media-policy.mjs";
import { adminPasswordMatches, bearerToken, createRoleToken, readRenewalToken, readToken as readSharedToken } from "./_shared/auth.mjs";
import { createDirectoryAdminSecurity, directoryAdminEmail } from "./_shared/directory-admin-security.mjs";
import { adminMarketDirectoryEmail, marketDirectoryStorefrontEnrollmentEmail, sendEmail } from "./_shared/email.mjs";
import { json, readJSON } from "./_shared/json.mjs";
import { listStoreJSON, listStoreJSONByPrefixes, iterateStoreJSONByPrefixes, makeId, marketDirectoryMediaStore, marketDirectoryStore } from "./_shared/storage.mjs";
import { getOrCreateCustomerForBusiness, getOrCreateListingPrice, getOrCreateTerminalLocation, stripeClient } from "./_shared/stripe.mjs";
import { marketDirectoryLocations } from "./_shared/us-locations.mjs";
import { purgeCache } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { createHmac } from "node:crypto";
import { createBen } from "./_shared/ben.mjs";
import { createConsumerSupport } from "./_shared/ben-support.mjs";
import { createOutreach } from "./_shared/ben-outreach.mjs";
import { readHostSnapshot, readProductSnapshot, withCatalogContext } from "./_shared/catalog-snapshot.mjs";
import { createAppleOwnerBilling, createOwnerEnrollment, ownerMembershipBlocked, ownerMembershipExpirations,
  ownerEnrollmentProfile, ownerPermissions, ownerStoreKitVerifier, sponsoredEnrollment } from "./_shared/owner-membership.mjs";

const allowedEndpoints = new Set([
  "community-post", "community-edit", "community-remove", "community-report", "community-dismiss-report",
  "restricted-storefront-access",
  "business-invite",
  "admin-request-status",
  "marketplace-promotion",
  "city-hero",
  "consumer-signup",
  "consumer-session",
  "consumer-code-request",
  "consumer-code-verify",
  "consumer-refresh",
  "consumer-logout",
  "consumer-recovery-request",
  "consumer-password-reset",
  "session-renew",
  "consumer-profile",
  "consumer-delete-account",
  "message",
  "storefront-open",
  "storefront-upvote",
  "storefront-review",
  "storefront-order",
  "storefront-order-update",
  "merchant-contact",
  "store-host-signup",
  "store-host-session",
  "store-host-code-request",
  "store-host-code-verify",
  "store-host-agreement-accept",
  "admin-session",
  "consumer-businesses",
  "admin-security",
  "store-hosts",
  "storefront-analytics",
  "storefront-product",
  "storefront-products",
  "storefront-products-owned",
  "storefront-products-review",
  "storefront-product-decision",
  "product-media",
  "support-request",
  "host-access-request",
  "storefront-enrollment-email",
  "sponsorship-request",
  "sponsorship-code-validate",
  "storefront-status",
  "storefront-archive",
  "storefront-restore",
  "storefront-gallery",
  "storefront-gallery-migrate",
  "storefront-appearance",
  "billing-receipt",
  "stripe-connection-token",
  "stripe-terminal-location",
  "stripe-start-subscription"
]);

const adminWriteEndpoints = new Set([
  "storefront-product-decision",
  "storefront-gallery-migrate",
  "business-invite",
  "admin-request-status",
  "marketplace-promotion",
  "city-hero",
  "billing-receipt",
  "storefront-status",
  "storefront-archive",
  "storefront-restore",
  "storefront-enrollment-email",
  "sponsorship-code-validate",
  "stripe-connection-token",
  "stripe-terminal-location",
  "stripe-start-subscription"
]);

const consumerWriteEndpoints = new Set([
  "message",
  "storefront-open",
  "storefront-upvote",
  "storefront-review",
  "storefront-order"
]);

const liveStorefrontProductID = "com.americandevcorp.marketdirectory.live_storefront.monthly";
const setupPackageProductID = "com.americandevcorp.marketdirectory.store_build";
const editRequestProductID = "com.americandevcorp.marketdirectory.edit_request_credit";
const ownerManagedTrialMode = "90-Day Owner-Managed Trial";
const knownBillingProductIDs = new Set([
  liveStorefrontProductID,
  setupPackageProductID,
  editRequestProductID
]);
const allowedProductImageContentTypes = new Set([
  "image/jpeg",
  "image/png"
]);
const maxProductImageBytes = 5 * 1024 * 1024;
const passwordHashAlgorithm = "PBKDF2-SHA256";
const passwordHashIterations = 210000;
const appReviewAdminRole = "app-review-admin";

function appReviewAdminConfig() {
  return {
    email: text(Netlify.env.get("MARKET_DIRECTORY_REVIEW_ADMIN_EMAIL")).toLowerCase(),
    password: String(Netlify.env.get("MARKET_DIRECTORY_REVIEW_ADMIN_PASSWORD") || "")
  };
}

function appReviewOwnerConfig() {
  return {
    email: text(Netlify.env.get("MARKET_DIRECTORY_REVIEW_OWNER_EMAIL")).toLowerCase(),
    code: text(Netlify.env.get("MARKET_DIRECTORY_REVIEW_OWNER_CODE")),
    storefrontName: text(Netlify.env.get("MARKET_DIRECTORY_REVIEW_OWNER_STOREFRONT"))
  };
}

function isDirectoryAdminRole(role) {
  return role === "admin" || role === appReviewAdminRole;
}

async function requireDirectoryAdmin(req, { write = false } = {}) {
  const token = await readToken(bearerToken(req));
  if (token?.role === "admin") return null;
  if (!write && token?.role === appReviewAdminRole) return null;
  return json({ error: write && token?.role === appReviewAdminRole ? "Review access is read-only." : "Unauthorized" }, { status: write && token?.role === appReviewAdminRole ? 403 : 401 });
}

function endpointFromRequest(req) {
  const pathname = new URL(req.url).pathname;
  return pathname.split("/").filter(Boolean).at(-1) || "";
}

function titleFor(endpoint, payload) {
  switch (endpoint) {
    case "consumer-signup":
      return payload.email || "New consumer signup";
    case "consumer-session":
      return payload.email || "Consumer session";
    case "message":
      return payload.storefront_name || "Storefront message";
    case "storefront-open":
      return payload.storefront_name || "Storefront open";
    case "storefront-upvote":
      return payload.storefront_name || "Storefront upvote";
    case "storefront-review":
      return payload.storefront_name || "Storefront review";
    case "storefront-order":
      return payload.storefront_name || "Storefront order request";
    case "storefront-order-update":
      return payload.storefront_name || "Storefront order update";
    case "merchant-contact":
      return payload.customer_name || payload.customer_email || payload.storefront_name || "Merchant contact";
    case "storefront-product":
      return payload.product_title || payload.storefront_name || "Storefront product";
    case "store-host-signup":
      return payload.business_name || payload.email || "Store Host signup";
    case "store-host-session":
      return payload.email || "Store Host session";
    case "store-host-code-request":
      return payload.email || "Merchant code request";
    case "store-host-code-verify":
      return payload.email || "Merchant code verify";
    case "store-host-agreement-accept":
      return payload.email || "Merchant agreement";
    case "support-request":
      return payload.topic || payload.email || "Support request";
    case "sponsorship-request":
      return payload.business_name || payload.email || "Sponsorship request";
    case "host-access-request":
      return payload.business_name || payload.email || "Hosting access request";
    case "storefront-enrollment-email":
      return payload.business_name || payload.owner_email || payload.to_email || "Storefront enrollment email";
    case "billing-receipt":
      return payload.business_name || payload.product_id || "Billing receipt";
    case "storefront-status":
      return payload.business_name || payload.email || "Storefront status";
    default:
      return endpoint;
  }
}

async function sendOperationalEmail(message) {
  try {
    const result = await sendEmail(message);
    if (!result?.sent) {
      console.log("Market Directory email skipped.", {
        to: message.to,
        subject: message.subject,
        reason: result?.reason || "unknown"
      });
    }
  } catch (error) {
    console.log("Market Directory email failed after record persistence.", {
      to: message.to,
      subject: message.subject,
      error: error?.message || String(error)
    });
  }
}

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function textArray(value) {
  return Array.isArray(value)
    ? value.map((item) => text(item)).slice(0, 3)
    : [];
}

function bool(value) {
  return value === true || value === "true";
}

async function authorizeConsumer(req, claimedEmail = "") {
  const token = await readToken(bearerToken(req));
  if (token?.role !== "consumer" || !text(token.email)) {
    return {
      error: json({ error: "Consumer sign-in is required." }, { status: 401 })
    };
  }

  const tokenEmail = text(token.email).toLowerCase();
  const normalizedClaim = text(claimedEmail).toLowerCase();
  if (normalizedClaim && normalizedClaim !== tokenEmail) {
    return {
      error: json({ error: "Consumer identity does not match the signed-in account." }, { status: 403 })
    };
  }

  const account = await consumerSignupForEmail(tokenEmail);
  if (!account || text(token.credential_version) !== text(account.payload?.credential_version) || !await consumerDevices.permits(token)) {
    return { error: json({ error: "Please sign in again." }, { status: 401 }) };
  }
  return { token, email: tokenEmail, error: null };
}

function int(value, fallback = 0) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function mediaURL(req, assetKey) {
  if (!assetKey) {
    return "";
  }

  const url = new URL(req.url);
  url.pathname = "/api/market-directory/product-media";
  url.search = new URLSearchParams({ asset: assetKey }).toString();
  return url.toString();
}

async function sha256(value) {
  const encoded = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest("SHA-256", encoded);
  return Buffer.from(hash).toString("hex");
}

async function passwordHash(email, password) {
  return sha256(`${text(email).toLowerCase()}:${String(password || "")}`);
}

function base64(buffer) {
  return Buffer.from(buffer).toString("base64");
}

function passwordMaterial(email, password) {
  return `${text(email).toLowerCase()}:${String(password || "")}`;
}

async function derivePBKDF2Hash(email, password, salt, iterations = passwordHashIterations) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(passwordMaterial(email, password)),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits({
    name: "PBKDF2",
    hash: "SHA-256",
    salt: Buffer.from(salt, "base64"),
    iterations
  }, key, 256);
  return base64(bits);
}

function constantTimeEqual(left, right) {
  const leftBytes = Buffer.from(String(left || ""));
  const rightBytes = Buffer.from(String(right || ""));
  let difference = leftBytes.length ^ rightBytes.length;
  const length = Math.max(leftBytes.length, rightBytes.length);
  for (let index = 0; index < length; index += 1) {
    difference |= (leftBytes[index % Math.max(leftBytes.length, 1)] || 0)
      ^ (rightBytes[index % Math.max(rightBytes.length, 1)] || 0);
  }
  return difference === 0;
}

export function passwordPolicyError(password) {
  const value = String(password || "");
  if (value.length < 10) return "Password must be at least 10 characters.";
  if (!/[a-z]/.test(value)) return "Password must include a lowercase letter.";
  if (!/[A-Z]/.test(value)) return "Password must include an uppercase letter.";
  if (!/[0-9]/.test(value)) return "Password must include a number.";
  if (!/[^A-Za-z0-9]/.test(value)) return "Password must include a special character.";
  return "";
}

export async function createPasswordCredential(email, password) {
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const salt = base64(saltBytes);
  return {
    password_algorithm: passwordHashAlgorithm,
    password_iterations: passwordHashIterations,
    password_salt: salt,
    password_hash: await derivePBKDF2Hash(email, password, salt)
  };
}

export async function verifyPasswordCredential(payload, email, password) {
  const expectedHash = text(payload?.password_hash);
  if (!expectedHash) return { valid: false, legacy: false };

  if (text(payload.password_algorithm) === passwordHashAlgorithm) {
    const salt = text(payload.password_salt);
    const iterations = int(payload.password_iterations, 0);
    if (!salt || iterations < 100000) return { valid: false, legacy: false };
    const actualHash = await derivePBKDF2Hash(email, password, salt, iterations);
    return { valid: constantTimeEqual(actualHash, expectedHash), legacy: false };
  }

  const legacyHash = await passwordHash(email, password);
  return { valid: constantTimeEqual(legacyHash, expectedHash), legacy: true };
}

async function upgradeLegacyPassword(record, email, password) {
  if (!record?.key) return;
  const { key, ...storedRecord } = record;
  await marketDirectoryStore().setJSON(key, {
    ...storedRecord,
    payload: {
      ...(storedRecord.payload || {}),
      ...await createPasswordCredential(email, password),
      password_upgraded_at: new Date().toISOString()
    }
  });
}

function storefrontKey(payload) {
  let businessName = text(payload.business_name)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  if (businessName === "rawjuicetimellc") {
    businessName = "rawjuicetime";
  }
  if (businessName) {
    return `business:${businessName}`;
  }

  return `email:${text(payload.email).toLowerCase()}`;
}

function storefrontSeedPreferenceScore(host) {
  return /\b(llc|inc|corp|company)\b/i.test(text(host.business_name)) ? 1 : 0;
}

function hasOwn(payload, key) {
  return Object.prototype.hasOwnProperty.call(payload, key);
}

function validStoreHostEmail(value) {
  return typeof value === "string" && text(value).length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text(value));
}

function normalizeOwnerIdentityPatch(payload, previous) {
  const change = payload.owner_identity_change;
  if (hasOwn(payload, "owner_identity_change")) {
    if (!previous || !change || typeof change.expected_owner_name !== "string" || typeof change.expected_email !== "string") {
      return { status: 400, error: "Reload the saved owner details before changing them." };
    }
    if (text(change.expected_owner_name) !== previous.owner_name || text(change.expected_email).toLowerCase() !== previous.email) {
      return { status: 409, error: "The saved owner details changed. Reload the storefront before changing the owner." };
    }
    delete payload.owner_name;
    delete payload.email;
    for (const field of ["owner_name", "email"]) {
      if (hasOwn(change, field)) payload[field] = change[field];
    }
    delete payload.owner_identity_change;
  }
  if ((!previous || hasOwn(payload, "owner_name")) && (typeof payload.owner_name !== "string" || !text(payload.owner_name))) {
    return { status: 400, error: "The owner's name is required." };
  }
  if ((!previous || hasOwn(payload, "email")) && !validStoreHostEmail(payload.email)) {
    return { status: 400, error: "A valid owner email is required." };
  }
  if (hasOwn(payload, "owner_name")) payload.owner_name = text(payload.owner_name);
  if (hasOwn(payload, "email")) payload.email = text(payload.email).toLowerCase();
  if (previous && !change) {
    const changesIdentity = (hasOwn(payload, "owner_name") && payload.owner_name !== previous.owner_name) ||
      (hasOwn(payload, "email") && payload.email !== previous.email);
    const identityOnly = Object.keys(payload).every(key => ["business_name", "owner_name", "email"].includes(key));
    // Tap to Pay writes a billing record before the enrollment form saves the first real owner name.
    const completesBillingIntake = previous.owner_name === "Store Host" && !!previous.stripe_listing_subscription_id
      && payload.email === previous.email && hasOwn(payload, "owner_name");
    if (changesIdentity && !identityOnly && !completesBillingIntake) {
      return { status: 409, error: "Owner details could not be verified. Reload the storefront and use the current app to change them." };
    }
    if (!changesIdentity) {
      delete payload.owner_name;
      delete payload.email;
    }
  }
  return null;
}

const onboardingDraftStages = new Set(["quality_control", "ready_to_send", "awaiting_owner", "ready_to_publish"]);

export async function updateOnboardingReview(payload, previous) {
  const action = text(payload.onboarding_action);
  const stage = previous?.onboarding_stage;
  delete payload.onboarding_action;
  delete payload.onboarding_stage;
  delete payload.onboarding_qc_at;
  delete payload.onboarding_owner_permission_at;
  if (previous?.sponsorship_test_only && (action === "publish" || (text(payload.status) && payload.status !== "Frozen"))) {
    return {status:409,error:"A sponsorship test storefront cannot be made public."};
  }
  if (!action) {
    if (onboardingDraftStages.has(stage) && text(payload.status) && payload.status !== "Frozen") {
      return {status:409, error:"Finish onboarding approval before changing this listing's status."};
    }
    if (["awaiting_owner", "ready_to_publish"].includes(stage) &&
        ((hasOwn(payload, "email") && payload.email !== previous.email) ||
         (hasOwn(payload, "owner_name") && payload.owner_name !== previous.owner_name))) {
      payload.onboarding_stage = "ready_to_send";
      payload.onboarding_owner_permission_at = "";
    }
    return null;
  }
  if (previous && Object.keys(payload).some(key => !["business_name", "status"].includes(key))) {
    return {status:400, error:"Save storefront edits before performing an onboarding action."};
  }

  const next = {
    start: "quality_control", restart: "quality_control", approve_qc: previous?.owner_consent_required && hasCurrentOwnerConsent(previous) && previous.onboarding_owner_permission_at ? "ready_to_publish" : "ready_to_send", send_to_owner: "awaiting_owner",
    record_permission: "ready_to_publish", publish: "published"
  }[action];
  const expected = {approve_qc:"quality_control", send_to_owner:"ready_to_send", record_permission:"awaiting_owner", publish:"ready_to_publish"}[action];
  const canStart = action === "start" && !stage && (previous?.status ?? payload.status) === "Frozen";
  const canRestart = action === "restart" && previous && !previous.storefront_archived
    && ["Active", "Late Member", "Frozen"].includes(previous.status);
  if (!next || (!canStart && !canRestart && (!previous || !expected || stage !== expected))) {
    return {status:409, error:"Reload the storefront and complete the preceding onboarding step first."};
  }
  if (previous?.owner_consent_required && ["record_permission", "publish"].includes(action) && !hasCurrentOwnerConsent(previous)) {
    return {status:409,error:"The owner needs to accept the current agreement before publication."};
  }
  if (action === "send_to_owner") {
    if (!validStoreHostEmail(previous.email)) return {status:400, error:"Save a valid owner sign-in email first."};
    const result = await sendEmail({
      to: previous.email, replyTo: "gilbert.aguirre.office@gmail.com",
      idempotencyKey: `directory-onboarding-${await sha256(previous.key + ":" + previous.onboarding_qc_at + ":" + previous.email)}`,
      subject: `Review your storefront: ${previous.business_name}`,
      text: [
        `Hello ${previous.owner_name},`, "",
        `Your ${previous.business_name} draft is ready for review. It is not public.`,
        "Open The Business Directory app, choose Sign In > Owner, and sign in using this email address. Open Preview in the owner dashboard to review your storefront.",
        "Please reply with any changes. When you're satisfied, reply to confirm that you approve the storefront and give American Dev Corp permission to publish the listing and its supplied content.", "",
        "American Dev Corp"
      ].join("\n")
    }).catch(() => null);
    if (!result?.sent) return {status:503, error:"The preview email was not accepted. The draft is still ready to send."};
  }
  payload.onboarding_stage = next;
  payload.status = action === "publish" ? "Active" : "Frozen";
  if (action === "restart") {
    // Keep identity, content and append-only approval history; reset only the
    // current review state. Moving back never sends an owner email.
    payload.onboarding_qc_at = "";
    payload.onboarding_owner_permission_at = "";
    payload.non_public_since = previous.non_public_since || new Date().toISOString();
  }
  if (action === "publish") {
    payload.non_public_since = "";
    payload.frozen_since = "";
  }
  if (action === "approve_qc") payload.onboarding_qc_at = new Date().toISOString();
  if (action === "record_permission") payload.onboarding_owner_permission_at = new Date().toISOString();
  return null;
}

function trialEndFromCreatedAt(createdAt, days) {
  const parsed = Date.parse(createdAt);
  const date = Number.isFinite(parsed) ? new Date(parsed) : new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString();
}

// One optional object keeps legacy records and older app saves compatible.
export function normalizeStorefrontContent(value) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const string = (key) => typeof source[key] === "string" ? source[key] : "";
  const entries = (key, limit) => (Array.isArray(source[key]) ? source[key] : []).slice(0, limit).map((entry, index) => ({
    id: text(entry?.id) || `${key}-${index}`,
    title: text(entry?.title),
    body: typeof entry?.body === "string" ? entry.body : ""
  }));
  return {
    ...serviceCatalogFields(source),
    productsEnabled: typeof source.productsEnabled === "boolean" ? source.productsEnabled : true,
    overviewEnabled: source.overviewEnabled === true,
    portfolioEnabled: source.portfolioEnabled === true,
    aboutEnabled: true,
    reviewsEnabled: true,
    galleryEnabled: source.galleryEnabled !== false,
    translations: normalizeStorefrontTranslations(source.translations),
    headline: string("headline"), introduction: string("introduction"), overviewImage: string("overviewImage"),
    servicesLabel: string("servicesLabel"), servicesHeading: string("servicesHeading"),
    services: entries("services", 12), approachHeading: string("approachHeading"), approachBody: string("approachBody"),
    steps: entries("steps", 6), closingHeading: string("closingHeading"), closingBody: string("closingBody"),
    projects: (Array.isArray(source.projects) ? source.projects : []).slice(0, 6).map((project, index) => ({
      id: text(project?.id) || `project-${index}`, title: text(project?.title),
      summary: typeof project?.summary === "string" ? project.summary : "", location: text(project?.location),
      images: (Array.isArray(project?.images) ? project.images : []).slice(0, 6).map((photo, photoIndex) => ({
        id: text(photo?.id) || `photo-${photoIndex}`, image: text(photo?.image), caption: text(photo?.caption)
      }))
    }))
  };
}

export function publicStorefrontContent(value) {
  const content = normalizeStorefrontContent(value);
  content.translations = publicStorefrontTranslations(content.translations, content);
  if (hasOwn(content, "serviceCatalog")) {
    const highlights = serviceHighlights(content);
    // Older app versions also read these projected highlights, never stale legacy copy.
    content.services = highlights.map(({id,title,body}) => ({id,title,body}));
    if (content.overviewEnabled && (content.translations.es || highlights.some(service => service.spanishTitle || service.spanishBody))) {
      content.translations.es = {...content.translations.es, services: highlights.map(service => ({id:service.id,title:service.spanishTitle || service.title,body:service.spanishBody || service.body}))};
    }
    content.serviceCatalog = publicServiceCatalog(content);
  }
  if (!content.overviewEnabled) {
    for (const key of ["headline", "introduction", "overviewImage", "approachHeading", "approachBody", "closingHeading", "closingBody"]) content[key] = "";
    content.services = []; content.steps = [];
  }
  content.projects = content.portfolioEnabled ? content.projects.filter((project) => project.title && project.images.some((photo) => photo.image)) : [];
  return content;
}

export function validateStorefrontContent(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "Invalid storefront sections.";
  const serviceError = validateServiceCatalog(value.serviceCatalog);
  if (serviceError) return serviceError;
  const translationError = validateStorefrontTranslations(value.translations);
  if (translationError) return translationError;
  for (const key of ["productsEnabled", "overviewEnabled", "portfolioEnabled"]) {
    if (typeof value[key] !== "boolean") return "Choose a setting for each storefront section.";
  }
  for (const key of ["aboutEnabled", "reviewsEnabled", "galleryEnabled", "servicesEnabled"]) {
    if (hasOwn(value, key) && typeof value[key] !== "boolean") return "Choose a setting for each storefront tab.";
  }
  if (!Array.isArray(value.services) || value.services.length > 12 || !Array.isArray(value.steps) || value.steps.length > 6 || !Array.isArray(value.projects) || value.projects.length > 6) return "Too many storefront entries.";
  const validIDs = (entries) => entries.every((entry) => entry && typeof entry === "object" && typeof entry.id === "string" && entry.id.length > 0) && new Set(entries.map((entry) => entry.id)).size === entries.length;
  if (![value.services, value.steps, value.projects].every(validIDs)) return "Each storefront entry needs a unique ID.";
  const photos = [{ image: value.overviewImage || "" }];
  for (const project of value.projects) {
    if (!Array.isArray(project.images) || project.images.length > 6 || !validIDs(project.images)) return "Each project supports up to 6 uniquely identified photos.";
    photos.push(...project.images);
  }
  for (const photo of photos) {
    if (typeof photo.image !== "string") return "Invalid project image.";
    if (photo.image && !/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(photo.image)) return "Project photos must be JPEG or PNG images.";
  }
  if (Buffer.byteLength(JSON.stringify(value), "utf8") > 4 * 1024 * 1024) return "This portfolio is too large to save at once. Remove a few photos and try again.";
  return null;
}

function hostSeedFromRecord(record) {
  const payload = record.payload || {};
  const businessName = text(payload.business_name);
  const email = text(payload.email).toLowerCase();

  if (!businessName || !email) {
    return null;
  }

  return {
    key: storefrontKey(payload),
    directory_id: (record.source === "sponsored-invitation" && businessID(payload.directory_id)) || legacyBusinessID(record.id || record.key || storefrontKey(payload)),
    sponsorship_test_only: record.source === "sponsored-invitation" && payload.sponsorship_test_only === true,
    owner_consent_required: payload.owner_consent_required === true,
    owner_content_consent: payload.owner_content_consent || null,
    business_name: businessName,
    owner_name: text(payload.owner_name) || text(payload.full_name) || "Store Host",
    email,
    status: text(payload.status) || "Active",
    onboarding_stage: text(payload.onboarding_stage),
    onboarding_qc_at: text(payload.onboarding_qc_at),
    onboarding_owner_permission_at: text(payload.onboarding_owner_permission_at),
    category_name: text(payload.category_name) || text(payload.category_type) || "Uncategorized",
    subcategory_name: text(payload.subcategory_name),
    city: text(payload.city),
    state: text(payload.state).toUpperCase(),
    county_name: text(payload.county_name),
    street_address: text(payload.street_address),
    address_line_2: text(payload.address_line_2),
    postal_code: text(payload.postal_code).toUpperCase(),
    has_physical_location: hasOwn(payload, "has_physical_location") ? bool(payload.has_physical_location) : true,
    business_summary: text(payload.business_summary),
    about_story: text(payload.about_story),
    storefront_content: normalizeStorefrontContent(payload.storefront_content),
    gallery_photos: [],
    location_photos: {},
    gallery_deleted_ids: [],
    preferred_contact_method: text(payload.preferred_contact_method),
    public_contact_email: text(payload.public_contact_email),
    phone: text(payload.phone),
    website: text(payload.website),
    storefront_archived: bool(payload.storefront_archived),
    hours: text(payload.hours),
    response_time: text(payload.response_time) || "Usually responds within 2 hours",
    logo_image_data_url: text(payload.logo_image_data_url),
    cover_image_data_url: text(payload.cover_image_data_url),
    directory_thumbnail_image_data_url: text(payload.directory_thumbnail_image_data_url),
    featured_first_image_data_url: text(payload.featured_first_image_data_url),
    featured_large_image_data_url: text(payload.featured_large_image_data_url),
    featured_compact_image_data_url: text(payload.featured_compact_image_data_url),
    profile_image_data_url: text(payload.profile_image_data_url),
    admin_notes: text(payload.admin_notes),
    authorization_signature_data_url: text(payload.authorization_signature_data_url),
    authorization_signed_at: text(payload.authorization_signed_at),
    authorization_signed_by: text(payload.authorization_signed_by),
    requires_age_verification: bool(payload.requires_age_verification),
    minimum_age: int(payload.minimum_age, 18),
    is_live_subscription_active: bool(payload.is_live_subscription_active),
    owner_subscription_account_token: record.source === "apple-owner-enrollment" ? text(payload.owner_subscription_account_token) : "",
    live_subscription_renews_at: text(payload.live_subscription_renews_at),
    setup_package_purchased: bool(payload.setup_package_purchased),
    edit_request_credits: int(payload.edit_request_credits, 0),
    beta_service_mode: text(payload.beta_service_mode) || ownerManagedTrialMode,
    beta_trial_ends_at: text(payload.beta_trial_ends_at) || trialEndFromCreatedAt(record.createdAt, 90),
    is_sponsored_by_market_directory: bool(payload.is_sponsored_by_market_directory),
    can_view_analytics: bool(payload.can_view_analytics),
    can_manage_products: bool(payload.can_manage_products),
    can_request_edits: hasOwn(payload, "can_request_edits") ? bool(payload.can_request_edits) : true,
    can_view_customer_contacts: bool(payload.can_view_customer_contacts),
    last_purchase_note: text(payload.last_purchase_note),
    non_public_since: text(payload.non_public_since),
    late_member_since: text(payload.late_member_since),
    frozen_since: text(payload.frozen_since),
    scheduled_for_deletion_at: text(payload.scheduled_for_deletion_at),
    enrollment_email_sent_at: text(payload.enrollment_email_sent_at),
    created_at: record.createdAt
  };
}

export function applyStatus(host, record) {
  const payload = record.payload || {};
  const gallery = applyGalleryChange(applyGalleryImports(host, payload.gallery_photo_imports), payload.gallery_photo_change);
  const incomingContent = hasOwn(payload, "storefront_content") ? payload.storefront_content : host.storefront_content;
  const content = normalizeStorefrontContent(incomingContent);
  for (const key of ["galleryEnabled", "servicesLabel", "servicesHeading", "translations", "servicesEnabled", "serviceCatalog"]) {
    if (!hasOwn(incomingContent || {}, key)) {
      const previous = normalizeStorefrontContent(host.storefront_content);
      if (hasOwn(previous, key)) content[key] = previous[key];
      else delete content[key];
    }
  }
  for (const key of focusedContentKeys) {
    if (hasOwn(payload.storefront_content_change || {}, key)) content[key] = payload.storefront_content_change[key];
  }
  for (const key of optionalStorefrontTabKeys) {
    if (typeof payload.storefront_tabs_change?.[key] === "boolean") content[key] = payload.storefront_tabs_change[key];
  }
  if (payload.storefront_tabs_change?.servicesEnabled === true && !Array.isArray(content.serviceCatalog)) {
    content.serviceCatalog = servicesFromOverview(content);
  }
  return {
    ...host,
    ...gallery,
    gallery_locations_migrated: host.gallery_locations_migrated === true || payload.gallery_locations_migrated === true,
    gallery_locations_version: Math.max(host.gallery_locations_version || 0, payload.gallery_locations_version || 0),
    location_photos: hasOwn(payload, "location_photos") ? {...normalizeLocationPhotos(host.location_photos), ...normalizeLocationPhotos(payload.location_photos)} : normalizeLocationPhotos(host.location_photos),
    owner_name: typeof payload.owner_name === "string" && text(payload.owner_name) ? text(payload.owner_name) : host.owner_name,
    email: validStoreHostEmail(payload.email) ? text(payload.email).toLowerCase() : host.email,
    status: text(payload.status) || host.status,
    onboarding_stage: text(payload.onboarding_stage) || host.onboarding_stage,
    onboarding_qc_at: hasOwn(payload, "onboarding_qc_at") ? text(payload.onboarding_qc_at) : host.onboarding_qc_at,
    onboarding_owner_permission_at: hasOwn(payload, "onboarding_owner_permission_at") ? text(payload.onboarding_owner_permission_at) : host.onboarding_owner_permission_at,
    owner_content_consent: record.source === "owner-content-consent" ? payload.owner_content_consent : host.owner_content_consent,
    category_name: text(payload.category_name) || host.category_name,
    subcategory_name: hasOwn(payload, "subcategory_name") ? text(payload.subcategory_name) : host.subcategory_name,
    city: hasOwn(payload, "city") ? text(payload.city) : host.city,
    state: hasOwn(payload, "state") ? text(payload.state) : host.state,
    county_name: hasOwn(payload, "county_name") ? text(payload.county_name) : (host.county_name || ""),
    street_address: hasOwn(payload, "street_address") ? text(payload.street_address) : host.street_address,
    address_line_2: hasOwn(payload, "address_line_2") ? text(payload.address_line_2) : host.address_line_2,
    postal_code: hasOwn(payload, "postal_code") ? text(payload.postal_code).toUpperCase() : host.postal_code,
    has_physical_location: hasOwn(payload, "has_physical_location") ? bool(payload.has_physical_location) : host.has_physical_location,
    business_summary: hasOwn(payload, "business_summary") ? text(payload.business_summary) : host.business_summary,
    about_story: hasOwn(payload, "about_story") ? text(payload.about_story) : (host.about_story || ""),
    storefront_content: content,
    preferred_contact_method: hasOwn(payload, "preferred_contact_method") ? text(payload.preferred_contact_method) : host.preferred_contact_method,
    public_contact_email: hasOwn(payload, "public_contact_email") ? text(payload.public_contact_email) : host.public_contact_email,
    phone: hasOwn(payload, "phone") ? text(payload.phone) : host.phone,
    website: hasOwn(payload, "website") ? text(payload.website) : host.website,
    storefront_archived: hasOwn(payload, "storefront_archived") ? bool(payload.storefront_archived) : host.storefront_archived,
    ...(record.source === "stripe-listing-enrollment" ? {
      stripe_listing_subscription_id:text(payload.stripe_listing_subscription_id),
      stripe_listing_subscription_status:text(payload.stripe_listing_subscription_status)
    } : record.source === "stripe-listing-webhook" && host.stripe_listing_subscription_id === text(payload.stripe_listing_subscription_id) ? {
      stripe_listing_subscription_status:text(payload.stripe_listing_subscription_status)
    } : {}),
    hours: hasOwn(payload, "hours") ? text(payload.hours) : host.hours,
    response_time: hasOwn(payload, "response_time") ? text(payload.response_time) : host.response_time,
    logo_image_data_url: hasOwn(payload, "logo_image_data_url") ? text(payload.logo_image_data_url) : host.logo_image_data_url,
    cover_image_data_url: hasOwn(payload, "cover_image_data_url") ? text(payload.cover_image_data_url) : host.cover_image_data_url,
    directory_thumbnail_image_data_url: hasOwn(payload, "directory_thumbnail_image_data_url") ? text(payload.directory_thumbnail_image_data_url) : host.directory_thumbnail_image_data_url,
    featured_first_image_data_url: hasOwn(payload, "featured_first_image_data_url") ? text(payload.featured_first_image_data_url) : host.featured_first_image_data_url,
    featured_large_image_data_url: hasOwn(payload, "featured_large_image_data_url") ? text(payload.featured_large_image_data_url) : host.featured_large_image_data_url,
    featured_compact_image_data_url: hasOwn(payload, "featured_compact_image_data_url") ? text(payload.featured_compact_image_data_url) : host.featured_compact_image_data_url,
    profile_image_data_url: hasOwn(payload, "profile_image_data_url") ? text(payload.profile_image_data_url) : host.profile_image_data_url,
    admin_notes: hasOwn(payload, "admin_notes") ? text(payload.admin_notes) : host.admin_notes,
    authorization_signature_data_url: hasOwn(payload, "authorization_signature_data_url") ? text(payload.authorization_signature_data_url) : host.authorization_signature_data_url,
    authorization_signed_at: hasOwn(payload, "authorization_signed_at") ? text(payload.authorization_signed_at) : host.authorization_signed_at,
    authorization_signed_by: hasOwn(payload, "authorization_signed_by") ? text(payload.authorization_signed_by) : host.authorization_signed_by,
    requires_age_verification: hasOwn(payload, "requires_age_verification") ? bool(payload.requires_age_verification) : host.requires_age_verification,
    minimum_age: hasOwn(payload, "minimum_age") ? int(payload.minimum_age, host.minimum_age) : host.minimum_age,
    is_live_subscription_active: hasOwn(payload, "is_live_subscription_active") ? bool(payload.is_live_subscription_active) : host.is_live_subscription_active,
    live_subscription_renews_at: hasOwn(payload, "live_subscription_renews_at") ? text(payload.live_subscription_renews_at) : host.live_subscription_renews_at,
    setup_package_purchased: hasOwn(payload, "setup_package_purchased") ? bool(payload.setup_package_purchased) : host.setup_package_purchased,
    edit_request_credits: hasOwn(payload, "edit_request_credits") ? int(payload.edit_request_credits, host.edit_request_credits) : host.edit_request_credits,
    beta_service_mode: text(payload.beta_service_mode) || host.beta_service_mode,
    beta_trial_ends_at: hasOwn(payload, "beta_trial_ends_at") ? text(payload.beta_trial_ends_at) : host.beta_trial_ends_at,
    is_sponsored_by_market_directory: hasOwn(payload, "is_sponsored_by_market_directory") ? bool(payload.is_sponsored_by_market_directory) : host.is_sponsored_by_market_directory,
    can_view_analytics: hasOwn(payload, "can_view_analytics") ? bool(payload.can_view_analytics) : host.can_view_analytics,
    can_manage_products: hasOwn(payload, "can_manage_products") ? bool(payload.can_manage_products) : host.can_manage_products,
    can_request_edits: hasOwn(payload, "can_request_edits") ? bool(payload.can_request_edits) : host.can_request_edits,
    can_view_customer_contacts: hasOwn(payload, "can_view_customer_contacts") ? bool(payload.can_view_customer_contacts) : host.can_view_customer_contacts,
    last_purchase_note: text(payload.last_purchase_note) || host.last_purchase_note,
    non_public_since: hasOwn(payload, "non_public_since") ? text(payload.non_public_since) : host.non_public_since,
    late_member_since: hasOwn(payload, "late_member_since") ? text(payload.late_member_since) : host.late_member_since,
    frozen_since: hasOwn(payload, "frozen_since") ? text(payload.frozen_since) : host.frozen_since,
    scheduled_for_deletion_at: hasOwn(payload, "scheduled_for_deletion_at") ? text(payload.scheduled_for_deletion_at) : host.scheduled_for_deletion_at,
    enrollment_email_sent_at: hasOwn(payload, "enrollment_email_sent_at") ? text(payload.enrollment_email_sent_at) : host.enrollment_email_sent_at,
    updated_at: record.createdAt
  };
}

function billingKey(payload) {
  const email = text(payload.email).toLowerCase();
  if (email) {
    return `email:${email}`;
  }

  return `business:${text(payload.business_name).toLowerCase()}`;
}

function billingEntitlementsFromRecords(records) {
  const entitlements = new Map();
  const seenTransactions = new Set();

  for (const record of records.slice().reverse()) {
    if (record.endpoint !== "billing-receipt") {
      continue;
    }

    const payload = record.payload || {};
    const transactionId = text(payload.transaction_id);
    if (!transactionId || seenTransactions.has(transactionId)) {
      continue;
    }
    seenTransactions.add(transactionId);

    const key = billingKey(payload);
    if (!key || key === "business:") {
      continue;
    }

    if (!entitlements.has(key)) {
      entitlements.set(key, {
        live: false,
        setup: false,
        editCredits: 0,
        lastProductID: "",
        lastTransactionID: "",
        lastPurchasedAt: ""
      });
    }

    const entitlement = entitlements.get(key);
    const productID = text(payload.product_id);
    if (productID === liveStorefrontProductID) {
      entitlement.live = true;
    } else if (productID === setupPackageProductID) {
      entitlement.setup = true;
    } else if (productID === editRequestProductID) {
      entitlement.editCredits += 1;
    }

    entitlement.lastProductID = productID || entitlement.lastProductID;
    entitlement.lastTransactionID = transactionId || entitlement.lastTransactionID;
    entitlement.lastPurchasedAt = text(payload.purchased_at) || entitlement.lastPurchasedAt;
  }

  return entitlements;
}

function applyBillingEntitlements(host, entitlements) {
  const entitlement = entitlements.get(host.key);
  if (!entitlement) {
    return host;
  }

  return {
    ...host,
    is_live_subscription_active: entitlement.live || host.is_live_subscription_active,
    setup_package_purchased: entitlement.setup || host.setup_package_purchased,
    edit_request_credits: Math.max(host.edit_request_credits, entitlement.editCredits),
    last_purchase_note: entitlement.lastTransactionID ? "Billing receipt verified by backend record." : host.last_purchase_note,
    last_purchased_product_id: entitlement.lastProductID,
    last_verified_transaction_id: entitlement.lastTransactionID,
    last_verified_purchase_at: entitlement.lastPurchasedAt
  };
}

function listStoreHostsFromRecords(records, { includeScheduled = false } = {}) {
  const hosts = new Map();

  for (const record of records.slice().reverse()) {
    if (record.endpoint !== "store-host-signup" && record.endpoint !== "storefront-status") {
      continue;
    }

    const host = hostSeedFromRecord(record);
    if (host) {
      const existing = hosts.get(host.key);
      if (!existing || storefrontSeedPreferenceScore(host) > storefrontSeedPreferenceScore(existing)) {
        hosts.set(host.key, existing ? { ...host, directory_id: existing.directory_id,
          sponsorship_test_only: existing.sponsorship_test_only || host.sponsorship_test_only } : host);
      }
    }
  }

  for (const record of records.slice().reverse()) {
    if (record.endpoint !== "storefront-status") {
      continue;
    }

    const key = storefrontKey(record.payload || {});
    const existing = hosts.get(key);
    if (existing) {
      hosts.set(key, applyStatus(existing, record));
    }
  }

  for (const record of records.slice().reverse()) {
    if (record.endpoint !== "storefront-enrollment-email" || record.status !== "sent") {
      continue;
    }

    const key = storefrontKey(record.payload || {});
    const existing = hosts.get(key);
    if (existing && !existing.enrollment_email_sent_at) {
      hosts.set(key, {
        ...existing,
        enrollment_email_sent_at: text(record.payload?.sent_at) || record.createdAt
      });
    }
  }

  const billingEntitlements = billingEntitlementsFromRecords(records);
  const appleExpirations = ownerMembershipExpirations(records);

  return Array.from(hosts.values())
    .map(host => {
      if (!host.owner_subscription_account_token) return applyBillingEntitlements(host, billingEntitlements);
      const until = appleExpirations.get(host.owner_subscription_account_token) || 0;
      return { ...host, owner_apple_active_until:until, is_live_subscription_active:until > Date.now(),
        live_subscription_renews_at:until ? new Date(until).toISOString() : "" };
    })
    .filter((host) => includeScheduled || host.status !== "Scheduled for Deletion")
    .sort((a, b) => String(b.updated_at || b.created_at || "").localeCompare(String(a.updated_at || a.created_at || "")));
}

async function loadStoreHostsFromHistory(options) {
  const records = await listStoreJSONByPrefixes(marketDirectoryStore(), [
    "market_store_host_signup_",
    "market_storefront_status_",
    "market_storefront_enrollment_email_",
    "market_billing_receipt_",
    "market_apple_owner_event_"
  ]);
  return listStoreHostsFromRecords(records, options);
}

async function listStoreHosts(options = {}) {
  return readHostSnapshot(loadStoreHostsFromHistory, options);
}

// The display projection is shared by public and read-only demo responses.
// Owner identity, billing, signatures and internal notes never enter this object.
function storefrontDisplayFields(host, { restricted = false } = {}) {
  if (host.requires_age_verification && !restricted) {
    const {business_name, category_name, subcategory_name, city, state, minimum_age, created_at, updated_at} = host;
    return {business_name, directory_id:host.directory_id, category_name, subcategory_name, city, state, minimum_age, created_at, updated_at,
      status:"Active", owner_name:"", email:"", requires_age_verification:true};
  }
  return {
      business_name: host.business_name,
      directory_id: host.directory_id,
      owner_name: "",
      email: "",
      status: "Active",
      category_name: host.category_name,
      subcategory_name: host.subcategory_name,
      city: host.city,
      state: host.state,
      county_name: host.county_name || "",
      street_address: host.has_physical_location ? host.street_address : "",
      address_line_2: host.has_physical_location ? host.address_line_2 : "",
      postal_code: host.has_physical_location ? host.postal_code : "",
      has_physical_location: host.has_physical_location,
      business_summary: host.business_summary,
      about_story: host.about_story || "",
      storefront_content: publicStorefrontContent(host.storefront_content),
      gallery_photos: host.gallery_photos || [],
      location_photos: publicLocationPhotos(host),
      preferred_contact_method: host.preferred_contact_method,
      public_contact_email: host.public_contact_email,
      phone: host.phone,
      website: host.website,
      hours: host.hours,
      response_time: host.response_time,
      logo_image_data_url: host.logo_image_data_url,
      cover_image_data_url: host.cover_image_data_url,
      directory_thumbnail_image_data_url: host.directory_thumbnail_image_data_url,
      featured_first_image_data_url: host.featured_first_image_data_url,
      featured_large_image_data_url: host.featured_large_image_data_url,
      featured_compact_image_data_url: host.featured_compact_image_data_url,
      profile_image_data_url: host.profile_image_data_url,
      requires_age_verification: host.requires_age_verification,
      minimum_age: host.minimum_age,
      is_sponsored_by_market_directory: host.is_sponsored_by_market_directory,
      created_at: host.created_at,
      updated_at: host.updated_at
  };
}

async function listVisibleStoreHostsForRequest(req) {
  const token = await readToken(bearerToken(req));
  if (isDirectoryAdminRole(token?.role)) {
    return (await loadStoreHostsFromHistory({includeScheduled:true})).filter(host => host.storefront_archived !== true);
  }
  // Generation is checked on every read; owner mutations and renewal additionally
  // revalidate against source history in currentOwnerHost.
  const hosts = await listStoreHosts();

  if (token?.role === "store-host") {
    const ownerEmail = text(token.email).toLowerCase();
    const storefrontName = text(token.storefront_name).toLowerCase();
    return hosts.filter((host) => {
      const matchesName = storefrontName && text(host.business_name).toLowerCase() === storefrontName;
      return matchesName && (token.review_only === true || (ownerEmail && text(host.email).toLowerCase() === ownerEmail));
    }).map(host => token.review_only === true ? { ...storefrontDisplayFields(host), status: host.status, email: ownerEmail, owner_name: "Review Owner", admin_notes: "", authorization_signature_data_url: "", can_manage_products: false, can_request_edits: false, can_view_customer_contacts: false } : { ...host, admin_notes: "" });
  }

  const visible = hosts
    .filter((host) => isPubliclyVisible(host) && host.status !== "Frozen")
    .map(host => storefrontDisplayFields(host));
  return new URL(req.url).searchParams.get("media_urls") === "1"
    ? Promise.all(visible.map(host => storefrontMediaURLs(host, req.url, sha256))) : visible;
}

function permitsRestrictedMedia(access, host) {
  return access?.role === "restricted-media" && access.storefront_key === host.key
    && access.minimum_age === Number(host.minimum_age || 18) && access.until > Date.now();
}

function permitsPrivateMedia(access, host) {
  return access?.role === "private-catalog-media" && access.storefront_key === host.key
    && access.until > Date.now() && (access.admin === true || access.owner_email === text(host.email).toLowerCase());
}

function mapCatalogURLs(value, transform) {
  if (Array.isArray(value)) return value.map(item => mapCatalogURLs(item, transform));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k,v]) => [k,mapCatalogURLs(v,transform)]));
  return typeof value === "string" && value.includes("/api/market-directory/") ? transform(value) : value;
}

function scopedMediaURLs(value, req, token, publicBrandingHost = null) {
  return mapCatalogURLs(value, source => {
    const url = URL.canParse(source) ? new URL(source) : null;
    if (!url || url.origin !== new URL(req.url).origin || !/^\/api\/market-directory\/(storefront|product)-media$/.test(url.pathname)) return source;
    if (publicBrandingHost && url.pathname.endsWith("/storefront-media")
        && url.searchParams.get("storefront") === publicBrandingHost.business_name
        && storefrontMediaFields.has(url.searchParams.get("field"))) {
      url.searchParams.delete("access");
      return url.href;
    }
    url.searchParams.set("access", token);
    return url.href;
  });
}

function stripMediaAccess(value) {
  return mapCatalogURLs(value, source => {
    const url = URL.canParse(source) ? new URL(source) : null;
    if (!url || !/^\/api\/market-directory\/(storefront|product)-media$/.test(url.pathname) || !url.searchParams.has("access")) return source;
    url.searchParams.delete("access");
    return url.href;
  });
}

async function privateMediaURLs(value, req, host, identity) {
  if (!host || identity?.review_only === true || !["admin", "store-host"].includes(identity?.role)) return value;
  if (identity.role === "store-host" && (text(identity.email).toLowerCase() !== text(host.email).toLowerCase()
    || text(identity.storefront_name).toLowerCase() !== host.business_name.toLowerCase())) return value;
  const token = await createRoleToken("private-catalog-media", {storefront_key:host.key, admin:identity.role === "admin",
    owner_email:identity.role === "store-host" ? text(host.email).toLowerCase() : "", until:Date.now() + 60 * 60 * 1000});
  return scopedMediaURLs(value, req, token, isPubliclyVisible(host) && !host.requires_age_verification ? host : null);
}

function referencesMedia(value, req, key) {
  let found = false;
  mapCatalogURLs(value, source => {
    const url = URL.canParse(source) ? new URL(source) : null;
    if (url?.pathname === "/api/market-directory/product-media" && url.searchParams.get("asset") === key) found = true;
    return source;
  });
  return found;
}

async function restrictedStorefrontAccess(req, payload) {
  const name = normalizedStorefrontName(payload).toLowerCase();
  const host = (await listStoreHosts()).find(item => item.business_name.toLowerCase() === name && isPubliclyVisible(item));
  if (!host?.requires_age_verification) return json({error:"This storefront is no longer available here."}, {status:404});
  const dob = text(payload.birthdate);
  const birth = /^\d{4}-\d{2}-\d{2}$/.test(dob) ? new Date(`${dob}T00:00:00.000Z`) : null;
  const now = new Date();
  const minimumAge = Number(host.minimum_age || 18);
  const eligibilityYear = now.getUTCFullYear() - minimumAge;
  const lastDay = new Date(Date.UTC(eligibilityYear, now.getUTCMonth() + 1, 0)).getUTCDate();
  const cutoff = new Date(Date.UTC(eligibilityYear, now.getUTCMonth(), Math.min(lastDay, now.getUTCDate())));
  if (!birth || !Number.isFinite(+birth) || birth.toISOString().slice(0,10) !== dob || birth > cutoff || birth.getUTCFullYear() < 1900) {
    return json({error:`You must be ${minimumAge} or older to view this storefront.`}, {status:403});
  }
  const token = await createRoleToken("restricted-media", {storefront_key:host.key, minimum_age:minimumAge, until:Date.now() + 60 * 60 * 1000});
  const [storefront, products, reviewResponse] = await Promise.all([
    storefrontMediaURLs(storefrontDisplayFields(host, {restricted:true}), req.url, sha256),
    listStorefrontProducts(req, name),
    listStorefrontReviews(req, name)
  ]);
  return json({ok:true, storefront:scopedMediaURLs(storefront, req, token), storefront_products:scopedMediaURLs(products, req, token),
    storefront_reviews:(await reviewResponse.json()).storefront_reviews}, {headers:{"Cache-Control":"no-store"}});
}

async function storeHostForEmail(email) {
  const normalizedEmail = text(email).toLowerCase();
  if (!normalizedEmail) {
    return null;
  }

  const records = await listStoreJSON(marketDirectoryStore());
  return records.find((record) => {
    const payload = record.payload || {};
    return record.endpoint === "store-host-signup"
      && text(payload.email).toLowerCase() === normalizedEmail
      && text(payload.password_hash);
  }) || null;
}

async function createStoreHostSession(payload) {
  const email = text(payload.email).toLowerCase();
  const password = String(payload.password || "");
  if (!email || !password) {
    return json({ error: "Email and password are required." }, { status: 400 });
  }

  const hostRecord = await storeHostForEmail(email);
  const passwordResult = await verifyPasswordCredential(hostRecord?.payload, email, password);
  if (!hostRecord || !passwordResult.valid) {
    return json({ error: "Invalid store host sign in." }, { status: 401 });
  }
  if (passwordResult.legacy) {
    try {
      await upgradeLegacyPassword(hostRecord, email, password);
    } catch (error) {
      console.log("Store host password migration failed after successful authentication.", {
        email,
        error: error?.message || String(error)
      });
    }
  }

  const host = await managedStoreHostForEmail(email);
  if (!host) return json({ error: "This email no longer owns a managed storefront. Contact support." }, { status: 403 });
  if (host.owner_consent_required && !hasCurrentOwnerConsent(host)) {
    return json({ error: "Continue with an Owner email code to finish setup." }, { status: 403 });
  }
  const token = await createRoleToken("store-host", {
    email,
    storefront_name: text(host.business_name)
  });
  return json({ ok: true, email, storefront_name: text(host.business_name), store_host_token: token });
}

async function consumerSignupForEmail(email) {
  const normalizedEmail = text(email).toLowerCase();
  if (!normalizedEmail) return null;
  const matches = record => record.endpoint === "consumer-signup"
    && text(record.payload?.email).toLowerCase() === normalizedEmail
    && text(record.payload?.password_hash);
  const key = `market_consumer_signup_${await sha256(normalizedEmail)}`;
  const canonical = await marketDirectoryStore().get(key, { type: "json" });
  if (canonical && matches(canonical)) return { key, ...canonical };
  // Normal accounts need no product/image history scan on each support question.
  // Read source records (not a cached profile), so deletion still revokes access.
  const scoped = await listStoreJSONByPrefixes(marketDirectoryStore(), ["market_consumer_signup_", "consumer-signup_"]);
  const account = scoped.find(matches);
  if (account) return account;
  // Keep legacy records with arbitrary IDs working during migration.
  return (await listStoreJSON(marketDirectoryStore())).find(matches) || null;
}

const consumerDevices = createConsumerDeviceSessions({store:marketDirectoryStore, accountForEmail:consumerSignupForEmail, hash:sha256, issueToken:createRoleToken});

export function consumerProfileFields(record) {
  const payload = record?.payload || {};
  return { email: text(payload.email).toLowerCase(), first_name: text(payload.first_name), last_name: text(payload.last_name), phone: text(payload.phone), created_at: record?.createdAt || "" };
}

export function validatedConsumerProfile(payload, signedInEmail) {
  const email = text(signedInEmail).toLowerCase();
  if (hasOwn(payload, "email") && text(payload.email).toLowerCase() !== email) return { error: "Your sign-in email cannot be changed from this form." };
  const firstName = text(payload.first_name), lastName = text(payload.last_name), phone = text(payload.phone);
  if (!firstName || !lastName || firstName.length > 100 || lastName.length > 100) return { error: "Enter your first and last name, using up to 100 characters each." };
  if (phone.length > 40 || (phone && !/^[+0-9() .-]+$/.test(phone))) return { error: "Enter a valid phone number or leave it blank." };
  return { fields: { first_name: firstName, last_name: lastName, phone } };
}

async function consumerProfile(req, payload = null) {
  const auth = await authorizeConsumer(req, payload?.email || "");
  if (auth.error) return auth.error;
  const record = await consumerSignupForEmail(auth.email);
  if (!record) return json({ error: "This consumer account is no longer available." }, { status: 404 });
  if (payload) {
    const result = validatedConsumerProfile(payload, auth.email);
    if (result.error) return json({ error: result.error }, { status: 400 });
    record.payload = { ...record.payload, ...result.fields };
    const { key, ...storedRecord } = record;
    await marketDirectoryStore().setJSON(key || record.id, storedRecord);
  }
  return json({ ok: true, profile: consumerProfileFields(record) }, { headers: { "Cache-Control": "no-store", "Netlify-CDN-Cache-Control": "no-store" } });
}

const consumeCredentialAttempt = createCredentialAttemptLimiter({store:marketDirectoryStore,hash:sha256});
async function credentialAttemptError(kind, email, options) {
  try {
    const result = await consumeCredentialAttempt(kind, email, options);
    return result.allowed ? null : json({error:"Too many sign-in attempts. Please wait and try again."}, {status:429,headers:{"Retry-After":String(result.retryAfter),"Cache-Control":"no-store"}});
  } catch {
    console.error("Credential attempt protection is temporarily unavailable.");
    return json({error:"Sign-in is temporarily unavailable. Please try again."}, {status:503,headers:{"Cache-Control":"no-store"}});
  }
}

const directoryAdminSecurity = createDirectoryAdminSecurity({
  store: marketDirectoryStore, issueToken: createRoleToken, limit: credentialAttemptError,
  passwordMatches: adminPasswordMatches, setupKey: () => Netlify.env.get("MARKET_DIRECTORY_ADMIN_PASSKEY_SETUP"),
  send: sendEmail, codeSecret: () => Netlify.env.get("DIRECTORY_ADMIN_CODE_SECRET") || Netlify.env.get("ADMIN_SESSION_SECRET") || Netlify.env.get("ADMIN_PASSWORD")
});

async function readToken(value) {
  const token = await readSharedToken(value);
  if (token?.role !== "admin") return token;
  try {
    return await directoryAdminSecurity.allows(token) ? token : null;
  } catch {
    console.error("Directory administrator session check unavailable.");
    return null;
  }
}

async function createConsumerSession(payload) {
  const email = text(payload.email).toLowerCase();
  const password = String(payload.password || "");
  if (!email || !password) {
    return json({ error: "Email and password are required." }, { status: 400 });
  }

  const limited = await credentialAttemptError("customer", email);
  if (limited) return limited;
  const consumerRecord = await consumerSignupForEmail(email);
  const passwordResult = await verifyPasswordCredential(consumerRecord?.payload, email, password);
  if (!consumerRecord || !passwordResult.valid) {
    return json({ error: "Invalid consumer sign in." }, { status: 401 });
  }
  if (passwordResult.legacy) {
    try {
      await upgradeLegacyPassword(consumerRecord, email, password);
    } catch (error) {
      console.log("Consumer password migration failed after successful authentication.", {
        email,
        error: error?.message || String(error)
      });
    }
  }

  return consumerSignInResponse(consumerRecord);
}

async function consumerSignInResponse(record) {
  const session=await consumerDevices.issue(record);
  return json({ok:true,consumer_token:session.token,consumer_refresh_token:session.secret,...consumerProfileFields(record)},{headers:{"Cache-Control":"no-store"}});
}

const consumerCodes=createConsumerSignInCodes({
  store:marketDirectoryStore,
  accountForEmail:consumerSignupForEmail,
  session:consumerSignInResponse,
  keyFor:async email=>`consumer-sign-in/${await sha256(email)}`,
  digest:(email,id,code)=>{
    const secret=Netlify.env.get("ADMIN_SESSION_SECRET") || Netlify.env.get("ADMIN_PASSWORD");
    if (!secret) throw new Error("Sign-in code secret missing.");
    return createHmac("sha256",secret).update(`consumer-code:${email}:${id}:${code}`).digest("hex");
  },
  limit:credentialAttemptError,
  send:sendEmail
});
async function consumerSignupRecordsForEmail(email) {
  const normalizedEmail = text(email).toLowerCase();
  if (!normalizedEmail) {
    return [];
  }

  const records = await listStoreJSON(marketDirectoryStore());
  return records.filter((record) => {
    const payload = record.payload || {};
    return record.endpoint === "consumer-signup" && text(payload.email).toLowerCase() === normalizedEmail;
  });
}

async function deleteConsumerAccount(req, payload) {
  const auth = await authorizeConsumer(req, payload.email || "");
  if (auth.error) return auth.error;
  const email = auth.email;

  const records = await consumerSignupRecordsForEmail(email);
  if (records.length === 0) {
    return json({ error: "No consumer account was found for that email." }, { status: 404 });
  }

  const store = marketDirectoryStore();
  const activity = (await listStoreJSON(store)).filter(record => {
    const value = record.payload || {};
    if (["storefront-upvote", "storefront-open", "storefront-review", "storefront-order", "message"].includes(record.endpoint)) return text(value.consumer_email).toLowerCase() === email;
    if (record.endpoint === "consumer-device-session" || record.source === "ben-consumer-support") return value.email === email;
    return record.endpoint === "support-request" && value.requester_role === "consumer" && value.requester_email === email;
  });
  // Delete account credentials last, so a transient cleanup failure can be retried.
  for (const record of activity) await store.delete(record.key);
  await store.delete(`consumer-recovery/${await sha256(email)}`);
  await store.delete(`consumer-sign-in/${await sha256(email)}`);
  await savedBusinesses.delete(email);
  await directoryGrowth.removeAccount("consumer",email);
  for (const record of records) await store.delete(record.key);
  return json({ ok: true, email, deleted: records.length + activity.length });
}

function sixDigitCode() {
  const random = new Uint32Array(1);
  crypto.getRandomValues(random);
  return String(100000 + (random[0] % 900000));
}

const ownerPortalAgreementVersion = "owner-portal-agreement-2026-07";

async function managedStoreHostForEmail(email) {
  const normalizedEmail = text(email).toLowerCase();
  if (!normalizedEmail) return null;
  const hosts = await listStoreHosts({ fresh: true });
  return hosts.find((host) => text(host.email).toLowerCase() === normalizedEmail) || null;
}

async function latestOwnerAgreementForEmail(email) {
  const normalizedEmail = text(email).toLowerCase();
  if (!normalizedEmail) return null;

  const records = await listStoreJSON(marketDirectoryStore());
  return records.slice().reverse().find((record) => {
    const payload = record.payload || {};
    return record.endpoint === "store-host-agreement-accept"
      && record.status === "accepted"
      && text(payload.email).toLowerCase() === normalizedEmail
      && text(payload.agreement_version) === ownerPortalAgreementVersion;
  }) || null;
}

async function createStorefrontEnrollmentEmail(payload) {
  const ownerEmail = text(payload.to_email || payload.owner_email).toLowerCase();
  const businessName = text(payload.business_name);

  if (!ownerEmail) {
    return json({ error: "Owner email is required." }, { status: 400 });
  }

  if (!businessName) {
    return json({ error: "Business name is required." }, { status: 400 });
  }

  const now = new Date().toISOString();
  const record = {
    id: makeId("market_storefront_enrollment_email"),
    type: "market-directory",
    endpoint: "storefront-enrollment-email",
    title: businessName,
    status: "pending",
    createdAt: now,
    payload: {
      ...payload,
      to_email: ownerEmail,
      owner_email: text(payload.owner_email || ownerEmail).toLowerCase(),
      cc_email: text(payload.cc_email).toLowerCase(),
      bcc_email: text(payload.bcc_email || payload.admin_copy_email).toLowerCase(),
      business_name: businessName,
      owner_name: text(payload.owner_name),
      category_name: text(payload.category_name),
      subcategory_name: text(payload.subcategory_name),
      city: text(payload.city),
      state: text(payload.state).toUpperCase(),
      phone: text(payload.phone),
      website: text(payload.website),
      hours: text(payload.hours),
      business_summary: text(payload.business_summary),
      sent_at: now
    }
  };

  await marketDirectoryStore().setJSON(record.id, record);

  const emailResult = await sendEmail(marketDirectoryStorefrontEnrollmentEmail(record));
  if (!emailResult?.sent) {
    record.status = "failed";
    record.payload.email_error = emailResult?.reason || "email provider unavailable";
    await marketDirectoryStore().setJSON(record.id, record);
    return json({ error: `Enrollment email could not be sent: ${record.payload.email_error}` }, { status: 503 });
  }

  record.status = "sent";
  record.payload.sent_at = new Date().toISOString();
  await marketDirectoryStore().setJSON(record.id, record);

  return json({ ok: true, id: record.id, email: ownerEmail, cc_email: record.payload.cc_email, bcc_email: record.payload.bcc_email });
}

function validateSponsorshipEnrollmentCode(payload) {
  const submittedCode = text(payload.code);
  const configuredCode = text(Netlify.env.get("MARKET_DIRECTORY_SPONSORSHIP_CODE"));

  if (!configuredCode) {
    return json({ error: "Sponsorship enrollment is not configured." }, { status: 503 });
  }

  if (!/^\d{6,8}$/.test(submittedCode) || !constantTimeEqual(submittedCode, configuredCode)) {
    return json({ error: "Invalid sponsorship code." }, { status: 401 });
  }

  return json({ ok: true });
}

async function createStoreHostCodeRequest(payload, requestId) {
  const email = text(payload.email).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return json({ error: "Owner email is required." }, { status: 400 });
  }

  const reviewOwner = appReviewOwnerConfig();
  const isReviewEmail = reviewOwner.email && reviewOwner.code && reviewOwner.storefrontName && email === reviewOwner.email;
  const limited = await credentialAttemptError("owner-code-request", email, {limit:1,windowMs:60000});
  if (limited) return limited;
  const host = await managedStoreHostForEmail(email);
  if (!host && isReviewEmail) {
    return json({
      ok: true,
      email,
      storefront_name: "",
      expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString()
    });
  }

  const generic = () => json({ok:true,email,storefront_name:"",expires_at:new Date(Date.now()+15*60*1000).toISOString()});
  if (!host) {
    const roster = enrollmentSponsorshipRoster();
    if (roster) {
      try { await roster.requestCode(email); }
      catch { console.warn("Sponsored owner verification email unavailable."); }
    }
    console.info("Owner sign-in code request", { requestId, outcome: "unmatched" });
    return generic();
  }

  const now = new Date().toISOString();
  const code = sixDigitCode();
  const codeHash = await sha256(`${email}:${code}`);
  const record = {
    id: makeId("market_store_host_code"),
    type: "market-directory",
    endpoint: "store-host-code-request",
    title: email,
    status: "pending",
    createdAt: now,
    payload: {
      email,
      code_hash: codeHash,
      storefront_name: text(host.business_name),
      owner_name: text(host.owner_name),
      expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString()
    }
  };

  await marketDirectoryStore().setJSON(record.id, record);
  const emailResult = await sendEmail({
    to: email,
    subject: "Your owner sign-in code | The Business Directory",
    text: [
      `Your owner sign-in code is ${code}.`,
      "",
      `Storefront: ${text(host.business_name)}`,
      "This code expires in 15 minutes.",
      "",
      "If you did not request this, ignore this email.",
      "American Dev Corp"
    ].join("\n")
  }).catch(error => {
    const status = /^Email delivery failed \((\d{3})\)\.$/.exec(error?.message)?.[1];
    return { sent: false, reason: status ? `provider HTTP ${status}` : "provider unavailable" };
  });

  if (!emailResult?.sent) {
    await marketDirectoryStore().delete(record.id);
    console.error("Owner sign-in code request", { requestId, outcome: "not sent", reason: emailResult.reason });
  } else {
    console.info("Owner sign-in code request", { requestId, outcome: "provider accepted", messageId: emailResult.id });
  }

  return generic();
}

async function createStoreHostCodeVerify(payload) {
  const email = text(payload.email).toLowerCase();
  const code = text(payload.code);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || !/^\d{6}$/.test(code)) {
    return json({ error: "Owner email and 6-digit code are required." }, { status: 400 });
  }

  const limited = await credentialAttemptError("owner-code-verify", email, {limit:5});
  if (limited) return limited;

  const reviewOwner = appReviewOwnerConfig();
  const host = await managedStoreHostForEmail(email);
  if (reviewOwner.email && reviewOwner.code && reviewOwner.storefrontName
      && !host && email === reviewOwner.email && constantTimeEqual(code, reviewOwner.code)) {
    const token = await createRoleToken("store-host", {
      email,
      storefront_name: reviewOwner.storefrontName,
      review_only: true
    });
    return json({
      ok: true,
      email,
      storefront_name: reviewOwner.storefrontName,
      store_host_token: token,
      agreement_required: false,
      agreement_version: ownerPortalAgreementVersion,
      agreement_accepted_at: ""
    });
  }

  const roster = !host && enrollmentSponsorshipRoster();
  if (roster) {
    const setup = await roster.verifyCode(email,code);
    if (setup) return json(setup);
  }

  const records = await listStoreJSONByPrefixes(marketDirectoryStore(), ["market_store_host_code_"]);
  const recentAttempts = records.filter((record) => {
    return record.endpoint === "store-host-code-attempt"
      && text(record.payload?.email).toLowerCase() === email
      && Date.parse(record.createdAt || "") > Date.now() - 15 * 60 * 1000;
  });
  if (recentAttempts.length >= 5) {
    return json({ error: "Too many code attempts. Request a new code later." }, { status: 429 });
  }

  const attemptRecord = {
    id: makeId("market_store_host_code_attempt"),
    type: "market-directory",
    endpoint: "store-host-code-attempt",
    title: email,
    status: "checked",
    createdAt: new Date().toISOString(),
    payload: { email }
  };
  await marketDirectoryStore().setJSON(attemptRecord.id, attemptRecord);

  const usedRequestIds = new Set(records
    .filter((record) => record.endpoint === "store-host-code-verify" && text(record.payload?.email).toLowerCase() === email)
    .map((record) => text(record.payload?.request_id))
    .filter(Boolean));

  const submittedCodeHash = await sha256(`${email}:${code}`);
  const requestRecord = records.find((record) => {
    const payload = record.payload || {};
    return record.endpoint === "store-host-code-request"
      && text(payload.email).toLowerCase() === email
      && host && storefrontKey({business_name: payload.storefront_name}) === host.key
      && (text(payload.code_hash) === submittedCodeHash || text(payload.code) === code)
      && !usedRequestIds.has(record.id)
      && Date.parse(payload.expires_at || "") > Date.now();
  });

  if (!requestRecord) {
    return json({ error: "Invalid or expired owner code." }, { status: 401 });
  }

  const agreement = await latestOwnerAgreementForEmail(email);
  const token = await createRoleToken("store-host", {
    email,
    storefront_name: text(host.business_name)
  });
  const claim = await marketDirectoryStore().setJSON(`owner-code-used/${await sha256(requestRecord.id)}`, {usedAt:Date.now()}, {onlyIfNew:true});
  if (!claim.modified) return json({error:"This owner code has already been used. Request a new code."}, {status:401});

  const verifyRecord = {
    id: makeId("market_store_host_code_verify"),
    type: "market-directory",
    endpoint: "store-host-code-verify",
    title: email,
    status: "used",
    createdAt: new Date().toISOString(),
    payload: {
      email,
      request_id: requestRecord.id,
      storefront_name: text(host.business_name)
    }
  };
  await marketDirectoryStore().setJSON(verifyRecord.id, verifyRecord);

  if (host.owner_consent_required && !hasCurrentOwnerConsent(host)) {
    return json({ok:true,email,storefront_name:host.business_name,business_id:host.directory_id,invite_required:false,
      setup_token:await createRoleToken("owner-content-setup",{email,business_id:host.directory_id,until:Date.now()+30*60_000})});
  }

  return json({
    ok: true,
    email,
    storefront_name: text(host.business_name),
    store_host_token: token,
    agreement_required: !agreement,
    agreement_version: ownerPortalAgreementVersion,
    agreement_accepted_at: agreement?.createdAt || ""
  });
}

async function createStoreHostAgreementAccept(req, payload) {
  const token = await readToken(bearerToken(req));
  if (token?.role !== "store-host") {
    return json({ error: "Merchant sign-in is required before accepting the agreement." }, { status: 401 });
  }

  const email = text(payload.email || token.email).toLowerCase();
  const storefrontName = text(payload.storefront_name || token.storefront_name);
  if (!email || email !== text(token.email).toLowerCase()) {
    return json({ error: "Merchant agreement email does not match the signed-in merchant." }, { status: 403 });
  }

  const host = await managedStoreHostForEmail(email);
  if (!host) {
    return json({ error: "No managed storefront was found for that owner email." }, { status: 404 });
  }

  const existing = await latestOwnerAgreementForEmail(email);
  if (existing) {
    return json({
      ok: true,
      email,
      storefront_name: text(host.business_name),
      agreement_version: ownerPortalAgreementVersion,
      agreement_accepted_at: existing.createdAt,
      already_accepted: true
    });
  }

  const now = new Date().toISOString();
  const record = {
    id: makeId("market_store_host_agreement"),
    type: "market-directory",
    endpoint: "store-host-agreement-accept",
    title: email,
    status: "accepted",
    createdAt: now,
    payload: {
      email,
      storefront_name: storefrontName || text(host.business_name),
      agreement_version: ownerPortalAgreementVersion,
      accepted_at: now,
      accepted_by_role: token.role
    }
  };
  await marketDirectoryStore().setJSON(record.id, record);

  return json({
    ok: true,
    email,
    storefront_name: text(host.business_name),
    agreement_version: ownerPortalAgreementVersion,
    agreement_accepted_at: now,
    already_accepted: false
  });
}

async function listStoreHostAgreements(req) {
  const token = await readToken(bearerToken(req));
  if (!isDirectoryAdminRole(token?.role) && token?.role !== "store-host") {
    return json({ error: "Unauthorized" }, { status: 401 });
  }

  const records = await listStoreJSON(marketDirectoryStore());
  const agreements = records
    .filter((record) => record.endpoint === "store-host-agreement-accept" && record.status === "accepted")
    .filter((record) => {
      if (isDirectoryAdminRole(token.role)) {
        return true;
      }

      return text(record.payload?.email).toLowerCase() === text(token.email).toLowerCase();
    })
    .map((record) => ({
      id: record.id,
      email: text(record.payload?.email).toLowerCase(),
      storefront_name: text(record.payload?.storefront_name),
      agreement_version: text(record.payload?.agreement_version),
      accepted_at: text(record.payload?.accepted_at) || record.createdAt,
      accepted_by_role: text(record.payload?.accepted_by_role)
    }))
    .sort((a, b) => b.accepted_at.localeCompare(a.accepted_at));

  return json({ ok: true, agreements });
}

async function renewDirectorySession(req) {
  const token = await readRenewalToken(bearerToken(req));
  if (!token) return json({ error: "Please sign in again to renew this session." }, { status: 401 });
  const email = text(token.email).toLowerCase();
  let authorized = false;
  if (token.role === "admin") authorized = email === directoryAdminEmail && token.review_only !== true
    && await directoryAdminSecurity.allows(token);
  else if (token.role === appReviewAdminRole) {
    const config = appReviewAdminConfig();
    authorized = Boolean(config.email && config.password && email === config.email && token.review_only === true);
  } else if (token.role === "consumer") {
    const account = email ? await consumerSignupForEmail(email) : null;
    authorized = Boolean(account && text(account.payload?.credential_version) === text(token.credential_version) && await consumerDevices.permits(token));
  }
  else if (token.role === "store-host") {
    if (token.review_only === true) {
      const config = appReviewOwnerConfig();
      authorized = Boolean(config.email && config.code && email === config.email && text(token.storefront_name) === config.storefrontName);
    } else authorized = Boolean(await currentOwnerHost(token));
  }
  if (!authorized) return json({ error: "This account’s access has changed. Please sign in again." }, { status: 401 });
  const claims = { email };
  if (token.role === "admin" && token.directory_admin_epoch) {
    claims.directory_admin_epoch = token.directory_admin_epoch;
    claims.directory_admin_method = token.directory_admin_method;
  }
  if (token.role === "consumer") {
    claims.credential_version = text(token.credential_version);
    if (token.device_session_id) claims.device_session_id = token.device_session_id;
  }
  if (token.role === "store-host") claims.storefront_name = text(token.storefront_name);
  if (token.review_only === true) claims.review_only = true;
  return json({ ok: true, token: await createRoleToken(token.role, claims) }, { headers: { "Cache-Control": "no-store" } });
}

async function createAdminSession(payload) {
  const email = text(payload.email).toLowerCase();
  const allowedEmail = directoryAdminEmail;
  const reviewAdmin = appReviewAdminConfig();
  const isReviewAdmin = Boolean(reviewAdmin.email && reviewAdmin.password && email === reviewAdmin.email);
  if (email !== allowedEmail && !isReviewAdmin) {
    return json({ error: "This email is not authorized." }, { status: 403 });
  }
  const limited = await credentialAttemptError("admin", email);
  if (limited) return limited;

  if (reviewAdmin.email && reviewAdmin.password && email === reviewAdmin.email) {
    if (!constantTimeEqual(String(payload.password || ""), reviewAdmin.password)) {
      return json({ error: "Invalid admin sign in." }, { status: 401 });
    }
    const token = await createRoleToken(appReviewAdminRole, { email, review_only: true });
    return json({ ok: true, email, admin_token: token });
  }

  const configuredAdminPassword = Netlify.env.get("ADMIN_PASSWORD");
  if (typeof configuredAdminPassword !== "string" || configuredAdminPassword.length === 0) {
    return json({ error: "Admin sign-in is temporarily unavailable because server configuration is incomplete.", code: "ADMIN_SIGN_IN_UNAVAILABLE" },
      { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  if (!adminPasswordMatches(payload.password || "")) {
    return json({ error: "Invalid admin sign in." }, { status: 401 });
  }

  return directoryAdminSecurity.passwordSession();
}

async function currentOwnerHost(token, permission) {
  if (token?.role !== "store-host" || !text(token.email) || !text(token.storefront_name)) return null;
  const hosts = await listStoreHosts({ fresh: true });
  const host = hosts.find(host => text(host.email).toLowerCase() === text(token.email).toLowerCase()
    && text(host.business_name).toLowerCase() === text(token.storefront_name).toLowerCase());
  if (host?.owner_consent_required && !hasCurrentOwnerConsent(host)) return null;
  return host && (!permission || (host[permission] === true && !ownerMembershipBlocked(host))) ? host : null;
}

export function applyGalleryChange(host, change) {
  const photos = host.gallery_photos || [];
  const deleted = host.gallery_deleted_ids || [];
  if (!change) return { gallery_photos: photos, gallery_deleted_ids: deleted };
  const id = text(change.id);
  if (change.action === "delete") {
    return { gallery_photos: photos.filter(photo => photo.id !== id), gallery_deleted_ids: [...new Set([...deleted, id])] };
  }
  if (change.action === "caption") {
    return { gallery_photos: photos.map(photo => photo.id === id ? { ...photo, caption: text(change.caption) } : photo), gallery_deleted_ids: deleted };
  }
  if (change.action === "add" && !deleted.includes(id) && !photos.some(photo => photo.id === id)) {
    return { gallery_photos: [...photos, { id, image: change.image, caption: text(change.caption) }], gallery_deleted_ids: deleted };
  }
  return { gallery_photos: photos, gallery_deleted_ids: deleted };
}

const optionalStorefrontTabKeys = ["productsEnabled", "overviewEnabled", "portfolioEnabled", "galleryEnabled", "servicesEnabled"];
export const storefrontTabKeys = [...optionalStorefrontTabKeys, "aboutEnabled", "reviewsEnabled"];

export function storefrontAppearanceAccessError(token, host, businessName) {
  if (!token || !["admin", "store-host"].includes(token.role)) return "Sign in to edit this storefront.";
  if (token.review_only === true) return "Review access is read-only.";
  if (!host || text(host.business_name).toLowerCase() !== text(businessName).toLowerCase()) return "Storefront not found.";
  if (token.role === "admin") return null;
  if (text(token.email).toLowerCase() !== text(host.email).toLowerCase()
      || text(token.storefront_name).toLowerCase() !== text(host.business_name).toLowerCase()) return "This storefront belongs to another owner.";
  if (!isPubliclyVisible(host) || host.status === "Frozen" || host.can_request_edits !== true) return "Editing is paused for this account. Contact support for help.";
  return null;
}

export function storefrontTabsError(tabs) {
  if (!tabs || typeof tabs !== "object" || Array.isArray(tabs)
      || Object.keys(tabs).some(key => !storefrontTabKeys.includes(key) || typeof tabs[key] !== "boolean")
      || optionalStorefrontTabKeys.some(key => key !== "servicesEnabled" && typeof tabs[key] !== "boolean")) return "Choose a setting for each storefront tab.";
  return null;
}

const focusedContentKeys = ["headline", "introduction", "overviewImage", "servicesLabel", "servicesHeading", "services", "approachHeading", "approachBody", "steps", "closingHeading", "closingBody", "serviceCatalog", "projects"];
export function storefrontOwnerDetails(host) {
  const result = {};
  for (const [key, field] of Object.entries({city:"city", state:"state", countyName:"county_name", streetAddress:"street_address", addressLine2:"address_line_2", postalCode:"postal_code", responseTime:"response_time", categoryName:"category_name", subcategoryName:"subcategory_name"})) result[key] = text(host?.[field]);
  result.hasPhysicalLocation = host?.has_physical_location !== false;
  return result;
}

export function storefrontFocusedPatch(field, value, host) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {error:"Enter the changes for this section."};
  if (field === "details") {
    const fields={city:["city",120],state:["state",2],countyName:["county_name",120],streetAddress:["street_address",240],addressLine2:["address_line_2",120],postalCode:["postal_code",20],responseTime:["response_time",160],categoryName:["category_name",120],subcategoryName:["subcategory_name",120]};
    if (Object.keys(value).some(key=>!hasOwn(fields,key)&&key!=="hasPhysicalLocation") || typeof value.hasPhysicalLocation!=="boolean") return {error:"Choose valid business details."};
    const patch={has_physical_location:value.hasPhysicalLocation};
    for(const [key,[column,max]] of Object.entries(fields)) {
      if(typeof value[key]!=="string" || value[key].length>max) return {error:"One of the business details is missing or too long."};
      patch[column]=text(value[key]);
    }
    patch.state=patch.state.toUpperCase();
    const states=new Set("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY PR VI GU AS MP".split(" "));
    if ((patch.state&&!states.has(patch.state)) || !patch.category_name || !patch.response_time || (patch.has_physical_location&&(!patch.city||!patch.state))) return {error:"Choose a category, response time, and valid city/state for a visiting location."};
    return {patch};
  }
  if (field === "serviceCatalog") {
    if (Object.keys(value).some(key => key !== "serviceCatalog")) return {error:"Choose a supported service setting."};
    const error = validateServiceCatalog(value.serviceCatalog);
    if (!Array.isArray(value.serviceCatalog) || error) return {error:error || "Enter a service menu."};
    const catalog = normalizeServiceCatalog(value.serviceCatalog);
    if (catalog.some(service => !service.title.trim())) return {error:"Give each service a name."};
    const change = {serviceCatalog:catalog};
    const invalid = validateStorefrontContent({...normalizeStorefrontContent(host?.storefront_content),...change});
    return invalid ? {error:invalid} : {patch:{storefront_content_change:change}};
  }
  if (field === "portfolio") {
    const projects = value.projects;
    if (Object.keys(value).some(key => key !== "projects") || !Array.isArray(projects) || projects.length > 6) {
      return {error:"A portfolio can contain up to six projects."};
    }
    const bounded = (v, max) => typeof v === "string" && v.length <= max;
    const exactFields = (item, keys) => item && typeof item === "object" && Object.keys(item).every(key => keys.includes(key));
    let photoSize = 0;
    for (const project of projects) {
      if (!exactFields(project, ["id","title","summary","location","images"]) ||
          !bounded(project.id,80) || !bounded(project.title,180) || !text(project.title) ||
          !bounded(project.summary,10000) || !bounded(project.location,120) ||
          !Array.isArray(project.images) || project.images.length > 6) return {error:"Give each project a title and up to six photos."};
      for (const photo of project.images) {
        if (!exactFields(photo, ["id","image","caption"]) || !bounded(photo.id,80) ||
            !bounded(photo.caption,500) || typeof photo.image !== "string") return {error:"Choose valid project photos and captions."};
        photoSize += photo.image.length;
      }
    }
    if (photoSize > 3_000_000) return {error:"These project photos are too large together. Use fewer or smaller photos."};
    const content = {...normalizeStorefrontContent(host?.storefront_content), projects};
    const error = validateStorefrontContent(content);
    return error ? {error} : {patch:{storefront_content_change:{projects:normalizeStorefrontContent(content).projects}}};
  }
  const allowed={overview:{headline:180,introduction:10000,overviewImage:1500000},services:{servicesLabel:80,servicesHeading:180,services:12},approach:{approachHeading:180,approachBody:10000,steps:6},closing:{closingHeading:180,closingBody:10000}}[field];
  if(!allowed || Object.keys(value).some(key=>!hasOwn(allowed,key))) return {error:"Choose a supported section."};
  const change={};
  for(const [key,max] of Object.entries(allowed)) {
    if(["services","steps"].includes(key)) {
      const entries=value[key];
      if(!Array.isArray(entries)||entries.length>max||new Set(entries.map(entry=>entry?.id)).size!==entries.length) return {error:"Use unique entries within the section limit."};
      for(const entry of entries) {
        if(!entry||typeof entry.id!=="string"||!entry.id||entry.id.length>80||typeof entry.title!=="string"||(!text(entry.title)&&(key!=="steps"||!text(entry.body)))||entry.title.length>180||typeof entry.body!=="string"||entry.body.length>4000||Object.keys(entry).some(k=>!["id","title","body"].includes(k))) return {error:key === "steps" ? "Each step needs a title or description of up to 4,000 characters." : "Each listing needs a title and a description of up to 4,000 characters."};
      }
      change[key]=entries.map(entry=>({id:entry.id,title:text(entry.title),body:entry.body}));
    } else {
      if(typeof value[key]!=="string"||value[key].length>max) return {error:"A section field is missing or too long."};
      change[key]=value[key];
    }
  }
  if(field==="overview"&&change.overviewImage&&change.overviewImage!==normalizeStorefrontContent(host?.storefront_content).overviewImage) {
    const match=/^data:image\/(jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(change.overviewImage);
    if(!match) return {error:"Choose a JPEG or PNG overview photo."};
    const bytes=Buffer.from(match[2],"base64");
    const valid=match[1]==="jpeg"?bytes[0]===255&&bytes[1]===216&&bytes[2]===255:bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
    if(!valid||!bytes.length||bytes.length>1024*1024) return {error:"Use a valid overview photo smaller than 1 MB."};
  }
  const merged={...normalizeStorefrontContent(host?.storefront_content),...change};
  const invalid=validateStorefrontContent(merged);
  return invalid?{error:invalid}:{patch:{storefront_content_change:change}};
}

async function updateStorefrontAppearance(req, payload) {
  const token = await readToken(bearerToken(req));
  if (!token || !["admin", "store-host"].includes(token.role)) return json({ error: "Sign in to edit this storefront." }, { status: 401 });
  const host = (await listStoreHosts({ fresh: true })).find(item => text(item.business_name).toLowerCase() === text(payload.business_name).toLowerCase());
  const denied = storefrontAppearanceAccessError(token, host, payload.business_name);
  if (denied) return json({ error: denied }, { status: 403 });
  const patch = { business_name: host.business_name };
  if (["details", "overview", "services", "approach", "closing", "serviceCatalog", "portfolio"].includes(payload.field)) {
    if (payload.field === "serviceCatalog" && payload.section) {
      payload.section = {...payload.section, serviceCatalog: await restoreServiceCatalogImages(payload.section.serviceCatalog, host, req.url, sha256)};
    }
    const result = storefrontFocusedPatch(payload.field, payload.section, host);
    if (result.error) return json({error:result.error}, {status:400});
    Object.assign(patch, result.patch);
  } else if (payload.field === "tabs") {
    const error = storefrontTabsError(payload.tabs);
    if (error) return json({ error }, { status: 400 });
    patch.storefront_tabs_change = Object.fromEntries(optionalStorefrontTabKeys.filter(key => hasOwn(payload.tabs, key)).map(key => [key, payload.tabs[key]]));
  } else if (["hero", "profile"].includes(payload.field)) {
    if (typeof payload.image !== "string") return json({ error: "Choose an image." }, { status: 400 });
    let image = "";
    if (payload.image) {
      const match = /^data:image\/(jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(payload.image);
      if (!match) return json({ error: "Upload a JPEG or PNG photo." }, { status: 400 });
      const bytes = Buffer.from(match[2], "base64");
      const valid = match[1] === "jpeg" ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
        : bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
      if (!valid || !bytes.length || bytes.length > 1024 * 1024) return json({ error: "Use a valid photo smaller than 1 MB." }, { status: 400 });
      const digest = Buffer.from(await crypto.subtle.digest("SHA-256", bytes)).toString("hex");
      const asset = "storefront-" + digest;
      await marketDirectoryMediaStore().set(asset, bytes, { metadata: { contentType: "image/" + match[1] } });
      image = new URL("/api/market-directory/product-media?asset=" + asset, req.url).href;
    }
    patch[payload.field === "hero" ? "cover_image_data_url" : "profile_image_data_url"] = image;
  } else return json({ error: "Choose a supported storefront section." }, { status: 400 });
  const id = makeId("market_storefront_status");
  await marketDirectoryStore().setJSON(id, { id, endpoint: "storefront-status", type: "market-directory", title: "Storefront appearance update", status: "new", createdAt: new Date().toISOString(), payload: patch });
  const updated = (await listStoreHosts({ fresh: true })).find(item => item.key === host.key);
  return json({ ok: true, cover_image_data_url: updated?.cover_image_data_url || "", profile_image_data_url: updated?.profile_image_data_url || "", storefront_content: normalizeStorefrontContent(updated?.storefront_content), details: storefrontOwnerDetails(updated) });
}

async function updateStorefrontGallery(req, payload) {
  const token = await readToken(bearerToken(req));
  if (!token || !["admin", "store-host"].includes(token.role)) return json({ error: "Sign in to manage this gallery." }, { status: 401 });
  if (token.review_only === true) return json({ error: "Review access is read-only." }, { status: 403 });
  const hosts = await listStoreHosts({ fresh: true });
  const host = token.role === "admin"
    ? hosts.find(item => text(item.business_name).toLowerCase() === text(payload.business_name).toLowerCase())
    : hosts.find(item => text(item.business_name).toLowerCase() === text(token.storefront_name).toLowerCase()
      && text(item.email).toLowerCase() === text(token.email).toLowerCase());
  if (!host || (token.role === "store-host" && (text(payload.business_name).toLowerCase() !== text(host.business_name).toLowerCase()
      || !isPubliclyVisible(host) || host.status === "Frozen"))) {
    return json({ error: "Gallery editing is unavailable for this storefront." }, { status: 403 });
  }
  const id = text(payload.id);
  const action = text(payload.action);
  if (!/^[a-zA-Z0-9-]{8,80}$/.test(id) || !["add", "caption", "delete"].includes(action)
      || typeof payload.caption !== "string" || payload.caption.length > 500) {
    return json({ error: "Choose a photo and a caption of up to 500 characters." }, { status: 400 });
  }
  const photos = host.gallery_photos || [];
  const existing = photos.find(photo => photo.id === id);
  if (action === "add" && !existing && photos.length >= 24) return json({ error: "Your gallery supports up to 24 photos." }, { status: 400 });
  const change = { action, id, caption: payload.caption };
  if (action === "add") {
    if ((host.gallery_deleted_ids || []).includes(id)) return json({ error: "This photo was deleted. Add it again as a new photo." }, { status: 409 });
    if (existing) return json({ ok: true, gallery_photos: clientGalleryPhotos(photos, new URL(req.url).searchParams.get("gallery_mode") === "unified") });
    const match = /^data:image\/(jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(text(payload.image));
    if (!match) return json({ error: "Upload a JPEG or PNG photo." }, { status: 400 });
    const bytes = Buffer.from(match[2], "base64");
    const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    const png = bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
    if (!bytes.length || bytes.length > 1024 * 1024 || (match[1] === "jpeg" ? !jpeg : !png)) {
      return json({ error: "Use a valid photo smaller than 1 MB." }, { status: 400 });
    }
    const digest = Buffer.from(await crypto.subtle.digest("SHA-256", bytes)).toString("hex");
    const asset = "gallery-" + digest;
    await marketDirectoryMediaStore().set(asset, bytes, { metadata: { contentType: "image/" + match[1] } });
    change.image = new URL("/api/market-directory/product-media?asset=" + asset, req.url).href;
  } else if (action === "caption" && !existing) {
    return json({ error: "This photo has already been removed. Refresh your gallery." }, { status: 409 });
  }
  const record = {
    id: makeId("market_storefront_status"), endpoint: "storefront-status", type: "market-directory",
    title: "Gallery update", status: "new", createdAt: new Date().toISOString(),
    payload: { business_name: host.business_name, gallery_photo_change: change }
  };
  await marketDirectoryStore().setJSON(record.id, record);
  const updated = (await listStoreHosts({ fresh: true })).find(item => item.key === host.key);
  return json({ ok: true, gallery_photos: clientGalleryPhotos(updated?.gallery_photos, new URL(req.url).searchParams.get("gallery_mode") === "unified") });
}

async function authorizeStorefrontProduct(req, payload) {
  const token = await readToken(bearerToken(req));
  if (token?.role === "admin") return null;
  if (token?.role !== "store-host") return json({ error: "Unauthorized" }, { status: 401 });
  if (token.review_only === true) return json({ error: "Review access is read-only." }, { status: 403 });
  const host = await currentOwnerHost(token, "can_manage_products");
  if (!host || text(host.business_name).toLowerCase() !== normalizedStorefrontName(payload).toLowerCase()) {
    return json({ error: "Product management is not enabled for this signed-in storefront." }, { status: 403 });
  }
  if (!isPubliclyVisible(host)) return json({error:"Product changes are paused while this storefront is not public."}, {status:403});
  const productID = text(payload.product_id);
  if (productID) {
    const records = await listStoreJSONByPrefixes(marketDirectoryStore(), ["market_storefront_product_"]);
    if (records.some(r => r.endpoint === "storefront-product" && (text(r.payload?.product_id) || r.id) === productID
      && normalizedStorefrontName(r.payload || {}).toLowerCase() !== text(host.business_name).toLowerCase())) {
      return json({ error: "This product belongs to another storefront." }, { status: 403 });
    }
  }
  payload.status = payload.status === "removed" ? "removed" : "pending_review";
  payload.review_note = "";
  payload.reviewed_by = "";
  payload.reviewed_at = "";
  return null;
}

function validateStorefrontProductPayload(payload) {
  const requiredFields = [
    ["storefront_name", "Storefront name"],
    ["product_title", "Product title"],
    ["storefront_category", "Product subcategory"]
  ];

  const missing = requiredFields
    .filter(([key]) => !text(payload[key]))
    .map(([, label]) => label);

  if (missing.length > 0) {
    return json({ error: `Missing required product fields: ${missing.join(", ")}.` }, { status: 400 });
  }

  return null;
}

async function authorizeBillingReceipt(req, payload) {
  const productID = text(payload.product_id);
  const transactionID = text(payload.transaction_id);
  if (!knownBillingProductIDs.has(productID) || !transactionID) {
    return json({ error: "A known product_id and transaction_id are required." }, { status: 400 });
  }

  const token = await readToken(bearerToken(req));
  if (token?.role === "admin") {
    return null;
  }

  if (token?.role !== "store-host") {
    return json({ error: "Unauthorized" }, { status: 401 });
  }

  const email = text(payload.email).toLowerCase();
  const storefrontName = text(payload.business_name).toLowerCase();
  if (email !== text(token.email).toLowerCase() || storefrontName !== text(token.storefront_name).toLowerCase()) {
    return json({ error: "Store host token does not match this billing receipt." }, { status: 403 });
  }

  return null;
}

async function existingBillingReceiptForTransaction(transactionID) {
  const normalizedTransactionID = text(transactionID);
  if (!normalizedTransactionID) {
    return null;
  }

  const records = await listStoreJSON(marketDirectoryStore());
  return records.find((record) => {
    const payload = record.payload || {};
    return record.endpoint === "billing-receipt" && text(payload.transaction_id) === normalizedTransactionID;
  }) || null;
}

function isBillingBlocked(host) {
  return ownerMembershipBlocked(host) || Boolean(host.stripe_listing_subscription_id
    && !["active", "trialing", "past_due"].includes(host.stripe_listing_subscription_status)
    && !host.is_sponsored_by_market_directory);
}

export function isPubliclyVisible(host) {
  if (host.sponsorship_test_only || host.storefront_archived || onboardingDraftStages.has(host.onboarding_stage) || isBillingBlocked(host)) return false;
  if (host.owner_consent_required && !hasCurrentOwnerConsent(host)) return false;
  // Publishing is controlled by the saved account status, as in the native app.
  if (host.status === "Active") {
    return true;
  }
  if (host.status === "Late Member") {
    const lateSince = Date.parse(host.late_member_since);
    return !Number.isFinite(lateSince) || Date.now() < lateSince + 15 * 24 * 60 * 60 * 1000;
  }
  return false;
}

function normalizedStorefrontName(payload) {
  return text(payload.storefront_name || payload.business_name);
}

function productFromRecord(record, req) {
  const payload = record.payload || {};
  const storefrontName = normalizedStorefrontName(payload);
  const productTitle = text(payload.product_title);

  if (!storefrontName || !productTitle) {
    return null;
  }

  return {
    revision_id: record.id,
    product_id: text(payload.product_id) || record.id,
    storefront_name: storefrontName,
    product_title: productTitle,
    product_description: text(payload.product_description),
    price: text(payload.price),
    turnaround_time: text(payload.turnaround_time),
    lead_time: text(payload.lead_time),
    product_notes: text(payload.product_notes),
    media_notes: text(payload.media_notes),
    product_image_url: text(payload.product_image_url) || mediaURL(req, text(payload.product_image_asset_key)),
    product_photo_urls: textArray(payload.product_photo_urls),
    icon: text(payload.icon) || "shippingbox.fill",
    layout_type: text(payload.layout_type) || "General Product",
    storefront_category: text(payload.storefront_category),
    status: text(payload.status) || "listed",
    review_note: text(payload.review_note),
    reviewed_by: text(payload.reviewed_by),
    reviewed_at: text(payload.reviewed_at),
    created_at: record.createdAt,
    updated_at: text(payload.updated_at) || record.createdAt
  };
}

function productSortTimestamp(product) {
  return String(product.updated_at || product.created_at || "");
}

function setLatestProduct(productsByID, product) {
  const existing = productsByID.get(product.product_id);
  if (!existing || productSortTimestamp(product).localeCompare(productSortTimestamp(existing)) >= 0) {
    productsByID.set(product.product_id, product);
  }
}

function orderFromRecord(record) {
  const payload = record.payload || {};
  const storefrontName = normalizedStorefrontName(payload);
  const orderId = text(payload.order_id) || record.id;

  if (!storefrontName || !orderId) {
    return null;
  }

  return {
    order_id: orderId,
    storefront_name: storefrontName,
    consumer_email: text(payload.consumer_email),
    consumer_name: text(payload.consumer_name),
    consumer_phone: text(payload.consumer_phone),
    consumer_address: text(payload.consumer_address),
    status: text(payload.status) || "Received",
    merchant_note: text(payload.merchant_note),
    fulfillment_type: text(payload.fulfillment_type) || "Pickup / Delivery / Shipping TBD",
    submitted_at: text(payload.submitted_at) || record.createdAt,
    updated_at: text(payload.updated_at) || record.createdAt,
    items: Array.isArray(payload.items) ? payload.items.map((item) => ({
      product_title: text(item.product_title),
      quantity: int(item.quantity, 1),
      note: text(item.note)
    })).filter((item) => item.product_title) : [],
    timeline: Array.isArray(payload.timeline) ? payload.timeline : []
  };
}

async function existingStorefrontOrder(orderID) {
  if (!text(orderID)) return null;
  const records = await listStoreJSONByPrefixes(marketDirectoryStore(), ["market_storefront_order_", "market_storefront_order_update_"]);
  return records.map(orderFromRecord).filter(order => order?.order_id === text(orderID))
    .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))[0] || null;
}

async function listStorefrontOrders(req) {
  const url = new URL(req.url);
  const storefrontFilter = text(url.searchParams.get("storefront_name")).toLowerCase();
  const consumerFilter = text(url.searchParams.get("consumer_email")).toLowerCase();
  const auth = await readToken(bearerToken(req));
  if (!auth || !["admin", "store-host", "consumer"].includes(auth.role)) {
    return json({ error: "Order history requires a signed-in account." }, { status: 401 });
  }

  if (auth.role === "store-host" && (auth.review_only === true || !await currentOwnerHost(auth, "can_view_customer_contacts"))) {
    return json({ error: "Customer order access is not enabled for this storefront." }, { status: 403 });
  }
  const signedInConsumerEmail = auth.role === "consumer" ? text(auth.email).toLowerCase() : "";
  if (auth.role === "consumer" && (!signedInConsumerEmail || (consumerFilter && consumerFilter !== signedInConsumerEmail))) {
    return json({ error: "Consumer order history does not match the signed-in account." }, { status: 403 });
  }

  const records = await listStoreJSON(marketDirectoryStore());
  const latestOrders = new Map();

  for (const record of records) {
    if (record.endpoint !== "storefront-order" && record.endpoint !== "storefront-order-update") {
      continue;
    }

    const order = orderFromRecord(record);
    if (!order) {
      continue;
    }

    const key = order.order_id;
    const existing = latestOrders.get(key);
    if (!existing || String(order.updated_at).localeCompare(String(existing.updated_at)) >= 0) {
      latestOrders.set(key, order);
    }
  }

  let orders = Array.from(latestOrders.values());
  if (auth?.role === "store-host") {
    const owned = text(auth.storefront_name).toLowerCase();
    orders = orders.filter((order) => order.storefront_name.toLowerCase() === owned);
  } else if (auth?.role === "consumer") {
    if (storefrontFilter) {
      orders = orders.filter((order) => order.storefront_name.toLowerCase() === storefrontFilter);
    }
    orders = orders.filter((order) => order.consumer_email.toLowerCase() === signedInConsumerEmail);
  }

  return json({
    ok: true,
    storefront_orders: orders.sort((a, b) => String(b.updated_at || b.submitted_at).localeCompare(String(a.updated_at || a.submitted_at)))
  });
}

function reviewFromRecord(record) {
  const payload = record.payload || {};
  const storefrontName = normalizedStorefrontName(payload);

  if (!storefrontName) {
    return null;
  }

  return {
    review_id: record.id,
    storefront_name: storefrontName,
    reviewer_name: text(payload.reviewer_name) || "A Customer",
    rating: int(payload.rating, 0),
    purchased: bool(payload.purchased),
    badges: Array.isArray(payload.badges) ? payload.badges.map((badge) => text(badge)).filter(Boolean) : [],
    body: text(payload.body),
    submitted_at: text(payload.submitted_at) || record.createdAt
  };
}

function storefrontReviewID(storefront, email) {
  const key = Netlify.env.get("DIRECTORY_REVIEW_ID_SECRET") || Netlify.env.get("ADMIN_SESSION_SECRET") || Netlify.env.get("ADMIN_PASSWORD");
  if (!key) throw new Error("Review identity signing is not configured.");
  return "market_storefront_review_" + createHmac("sha256", key).update(JSON.stringify([storefront.toLowerCase(),email])).digest("hex");
}

async function listStorefrontReviews(req, restrictedName = "") {
  const records = await listStoreJSONByPrefixes(marketDirectoryStore(), ["market_storefront_review_"]);
  const url = new URL(req.url);
  const storefrontFilter = text(url.searchParams.get("storefront_name")).toLowerCase();

  const hosts = await listStoreHosts();
  const visible = new Set(hosts.filter(host => isPubliclyVisible(host) && (host.requires_age_verification
    ? host.business_name.toLowerCase() === restrictedName : !restrictedName)).map(host => host.business_name.toLowerCase()));
  const latest = new Map();
  for (const record of records) {
    if (record.endpoint !== "storefront-review") continue;
    const payload = record.payload || {};
    const name = normalizedStorefrontName(payload).toLowerCase();
    const email = text(payload.consumer_email).toLowerCase();
    const key = email ? `${name}|${email}` : record.id;
    if (visible.has(name) && (!storefrontFilter || name === storefrontFilter)
      && (!latest.has(key) || record.createdAt > latest.get(key).createdAt)) latest.set(key, record);
  }
  const reviews = [...latest.values()]
    .filter(record => record.status !== "removed" && !contentViolation(record.payload?.body))
    .map((record) => reviewFromRecord(record))
    .filter(Boolean)
    .filter((review) => !storefrontFilter || review.storefront_name.toLowerCase() === storefrontFilter);

  return json({
    ok: true,
    storefront_reviews: reviews.sort((a, b) => String(b.submitted_at).localeCompare(String(a.submitted_at)))
  });
}

async function listConsumerFavorites(req) {
  const url = new URL(req.url);
  const consumerFilter = text(url.searchParams.get("consumer_email")).toLowerCase();
  const authorization = await authorizeConsumer(req, consumerFilter);
  if (authorization.error) return authorization.error;
  const records = await listStoreJSON(marketDirectoryStore());
  const authorizedEmail = authorization.email;

  const latestByStorefront = new Map();

  for (const record of records) {
    if (record.endpoint !== "storefront-upvote") {
      continue;
    }

    const payload = record.payload || {};
    if (text(payload.consumer_email).toLowerCase() !== authorizedEmail) {
      continue;
    }

    const storefrontName = normalizedStorefrontName(payload);
    if (!storefrontName) {
      continue;
    }

    const timestamp = text(payload.updated_at) || record.createdAt;
    const existing = latestByStorefront.get(storefrontName.toLowerCase());
    if (!existing || String(timestamp).localeCompare(String(existing.timestamp)) >= 0) {
      latestByStorefront.set(storefrontName.toLowerCase(), {
        storefront_name: storefrontName,
        upvoted: bool(payload.upvoted),
        timestamp
      });
    }
  }

  const favoriteStorefrontNames = Array.from(latestByStorefront.values())
    .filter((entry) => entry.upvoted)
    .sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)))
    .map((entry) => entry.storefront_name);

  return json({ ok: true, favorite_storefront_names: favoriteStorefrontNames });
}

const businessIdentity = name => storefrontKey({business_name:name});
const voteHistory = email => listStoreJSONByPrefixes(marketDirectoryStore(), ["market_storefront_upvote_"])
  .then(records => latestBusinessVotes(records, email, businessIdentity));
const savedBusinesses = createSavedBusinesses({
  store:marketDirectoryStore,
  initialSaved:async email => {
    const [votes, hosts] = await Promise.all([voteHistory(email), listStoreHosts({fresh:true,includeScheduled:true})]);
    const ids = new Map(hosts.map(host => [host.key, host.directory_id]));
    return votes.flatMap(({name, at}) => ids.has(businessIdentity(name)) ? [[ids.get(businessIdentity(name)), at]] : []);
  }
});

async function consumerBusinesses(req, payload) {
  const auth = await authorizeConsumer(req);
  if (auth.error) return auth.error;
  if (payload) {
    const id = businessID(payload.business_id);
    if (!id || typeof payload.saved !== "boolean") return json({error:"Choose a business and whether to save it."},{status:400});
    if (payload.saved && !(await listStoreHosts()).some(host => host.directory_id === id && isPubliclyVisible(host))) {
      return json({error:"This business is not available."},{status:404});
    }
    return await savedBusinesses.set(auth.email,id,payload.saved) ? json({ok:true})
      : json({error:"Your saved list changed. Please try again."},{status:409});
  }
  const [saved, votes] = await Promise.all([savedBusinesses.list(auth.email), voteHistory(auth.email)]);
  return json({ok:true,saved_business_ids:saved,voted_storefront_names:votes.map(vote => vote.name)});
}

export async function sharedDirectoryBusiness(id, name = "") {
  const identifier = businessID(id);
  if (!identifier && !name) return null;
  const host = (await listStoreHosts()).find(item => isPubliclyVisible(item)
    && (identifier ? item.directory_id === identifier : item.key === businessIdentity(name)));
  if (!host) return null;
  const restricted = host.requires_age_verification === true;
  const photo = restricted ? null : ["profile_image_data_url", "logo_image_data_url", "cover_image_data_url"]
    .find(field => /^data:image\/(jpeg|png);base64,/.test(publicHostMediaSource(host, field) || ""));
  return {id:host.directory_id,name:host.business_name,city:host.city,state:host.state,category:host.category_name,restricted,
    ...(photo ? {photo,photo_version:await sha256(publicHostMediaSource(host,photo))} : {})};
}

function consumerContactFromRecord(record) {
  const payload = record.payload || {};
  const email = text(payload.email).toLowerCase();
  if (!email) {
    return null;
  }

  return {
    email,
    first_name: text(payload.first_name),
    last_name: text(payload.last_name),
    phone: text(payload.phone),
    created_at: record.createdAt
  };
}

async function listConsumerContacts(req) {
  const unauthorized = await requireDirectoryAdmin(req);
  if (unauthorized) return unauthorized;

  const records = await listStoreJSON(marketDirectoryStore());
  const latestByEmail = new Map();

  for (const record of records) {
    if (record.endpoint !== "consumer-signup") {
      continue;
    }

    const contact = consumerContactFromRecord(record);
    if (!contact) {
      continue;
    }

    const existing = latestByEmail.get(contact.email);
    if (!existing || String(contact.created_at).localeCompare(String(existing.created_at)) >= 0) {
      latestByEmail.set(contact.email, contact);
    }
  }

  return json({
    ok: true,
    consumer_contacts: Array.from(latestByEmail.values())
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
  });
}

function merchantContactFromRecord(record) {
  const payload = record.payload || {};
  const storefrontName = normalizedStorefrontName(payload);
  const contactId = text(payload.contact_id) || text(payload.customer_email).toLowerCase() || record.id;

  if (!storefrontName || !contactId) {
    return null;
  }

  return {
    contact_id: contactId,
    storefront_name: storefrontName,
    customer_name: text(payload.customer_name),
    customer_email: text(payload.customer_email),
    customer_phone: text(payload.customer_phone),
    customer_address: text(payload.customer_address),
    updated_at: text(payload.updated_at) || record.createdAt
  };
}

async function authorizeMerchantContact(req, payload) {
  const token = await readToken(bearerToken(req));
  if (token?.role === "admin") {
    return null;
  }

  if (token?.role === "store-host" && token.review_only !== true && text(token.storefront_name).toLowerCase() === normalizedStorefrontName(payload).toLowerCase()
      && await currentOwnerHost(token, "can_view_customer_contacts")) {
    return null;
  }

  return json({ error: "Merchant contact access requires admin or matching merchant token." }, { status: 401 });
}

async function listMerchantContacts(req) {
  const token = await readToken(bearerToken(req));
  if (!token || (!isDirectoryAdminRole(token.role) && token.role !== "store-host")) {
    return json({ error: "Merchant contacts require signed-in merchant or admin access." }, { status: 401 });
  }

  if (token.role === "store-host" && (token.review_only === true || !await currentOwnerHost(token, "can_view_customer_contacts"))) {
    return json({ error: "Customer contact access is not enabled for this storefront." }, { status: 403 });
  }
  const records = await listStoreJSON(marketDirectoryStore());
  const url = new URL(req.url);
  const storefrontFilter = token.role === "store-host"
    ? text(token.storefront_name).toLowerCase()
    : text(url.searchParams.get("storefront_name")).toLowerCase();
  const latestContacts = new Map();

  for (const record of records) {
    const contact = record.endpoint === "merchant-contact"
      ? merchantContactFromRecord(record)
      : null;
    if (!contact) {
      continue;
    }

    if (storefrontFilter && contact.storefront_name.toLowerCase() !== storefrontFilter) {
      continue;
    }

    const key = `${contact.storefront_name.toLowerCase()}:${contact.contact_id.toLowerCase()}`;
    const existing = latestContacts.get(key);
    if (!existing || String(contact.updated_at).localeCompare(String(existing.updated_at)) >= 0) {
      latestContacts.set(key, contact);
    }
  }

  return json({
    ok: true,
    merchant_contacts: Array.from(latestContacts.values()).sort((a, b) => a.customer_name.localeCompare(b.customer_name))
  });
}

function isLaterProductRecord(candidate, current) {
  if (!current) return true;
  // A decision is ordered with the revision it reviewed, not a newer owner edit.
  const version = record => [
    text(record.reviewedRevision?.at) || text(record.payload?.updated_at) || record.createdAt,
    record.reviewedRevision?.id || record.id,
    record.reviewedRevision ? "1" : "0"
  ].join("|");
  return version(candidate) > version(current);
}

async function productRevisions() {
  const records = await listStoreJSONByPrefixes(marketDirectoryStore(), ["market_storefront_product_"]);
  const latest = new Map();
  const published = new Map();
  const setLatest = (target, id, record) => {
    if (isLaterProductRecord(record, target.get(id))) target.set(id, record);
  };
  for (const record of records) {
    if (record.endpoint !== "storefront-product") continue;
    const key = `${normalizedStorefrontName(record.payload || {}).toLowerCase()}|${text(record.payload?.product_id) || record.id}`;
    setLatest(latest, key, record);
    if (!["pending_review", "rejected"].includes(text(record.payload?.status))) setLatest(published, key, record);
  }
  // Keep the most recent approved version live while an edit awaits a decision.
  return [...new Set([...latest.values(), ...published.values()])];
}

function selectLatestProductRecords(records, publishedOnly = false) {
  const byProduct = new Map();
  for (const record of records) {
    if (publishedOnly && ["pending_review", "rejected"].includes(text(record.payload?.status))) continue;
    const key = `${normalizedStorefrontName(record.payload || {}).toLowerCase()}|${text(record.payload?.product_id) || record.id}`;
    if (isLaterProductRecord(record, byProduct.get(key))) byProduct.set(key, record);
  }
  return [...byProduct.values()];
}

async function listStorefrontProducts(req, restrictedName = "") {
  const [records, hosts] = await Promise.all([
    readProductSnapshot(productRevisions),
    listStoreHosts()
  ]);
  const publicHostNames = new Set(
    hosts
      .filter(host => isPubliclyVisible(host) && host.storefront_content?.productsEnabled !== false && (host.requires_age_verification
        ? host.business_name.toLowerCase() === restrictedName : !restrictedName))
      .map((host) => host.business_name.toLowerCase())
  );

  const latestProducts = new Map();
  for (const record of selectLatestProductRecords(records, true)) {
    if (record.endpoint !== "storefront-product") {
      continue;
    }

    const product = productFromRecord(record, req);
    if (product) {
      setLatestProduct(latestProducts, product);
    }
  }

  return Array.from(latestProducts.values())
    .filter((product) => product.status === "listed" && publicHostNames.has(product.storefront_name.toLowerCase()))
    .map(publicProduct)
    .sort((a, b) => String(b.updated_at || b.created_at || "").localeCompare(String(a.updated_at || a.created_at || "")));
}

async function listProductsForReview(req) {
  const unauthorized = await requireDirectoryAdmin(req);
  if (unauthorized) return unauthorized;

  const records = selectLatestProductRecords(await readProductSnapshot(productRevisions));
  const identity = await readToken(bearerToken(req));
  const hosts = await listStoreHosts();
  const latestProducts = new Map();
  for (const record of records) {
    if (record.endpoint !== "storefront-product") {
      continue;
    }

    const product = productFromRecord(record, req);
    if (product) {
      setLatestProduct(latestProducts, product);
    }
  }

  const reviewableStatuses = new Set(["pending_review", "rejected"]);
  return json({
    ok: true,
    storefront_products: await Promise.all(Array.from(latestProducts.values())
      .filter((product) => reviewableStatuses.has(product.status))
      .sort((a, b) => String(b.updated_at || b.created_at || "").localeCompare(String(a.updated_at || a.created_at || "")))
      .map(product => privateMediaURLs(product, req, hosts.find(host => host.business_name === product.storefront_name), identity)))
  });
}

async function listOwnedStorefrontProducts(req) {
  const token = await readToken(bearerToken(req));
  if (token?.role !== "store-host" && !isDirectoryAdminRole(token?.role)) {
    return json({ error: "Unauthorized" }, { status: 401 });
  }

  const ownedStorefrontName = text(token.storefront_name).toLowerCase();
  if (token.role === "store-host" && !ownedStorefrontName) {
    return json({ error: "Store host token is missing storefront authority." }, { status: 403 });
  }

  if (token.role === "store-host" && token.review_only !== true && !await currentOwnerHost(token)) {
    return json({ error: "This account no longer owns the requested storefront." }, { status: 403 });
  }
  const records = selectLatestProductRecords(await readProductSnapshot(productRevisions));
  const hosts = await listStoreHosts();
  const latestProducts = new Map();
  for (const record of records) {
    if (record.endpoint !== "storefront-product") {
      continue;
    }

    const product = productFromRecord(record, req);
    if (product) {
      setLatestProduct(latestProducts, product);
    }
  }

  return json({
    ok: true,
    storefront_products: await Promise.all(Array.from(latestProducts.values())
      .filter((product) => isDirectoryAdminRole(token.role) || product.storefront_name.toLowerCase() === ownedStorefrontName)
      .filter((product) => product.status !== "removed")
      .sort((a, b) => String(b.updated_at || b.created_at || "").localeCompare(String(a.updated_at || a.created_at || "")))
      .map(product => privateMediaURLs(product, req, hosts.find(host => host.business_name === product.storefront_name), token)))
  });
}

async function listStorefrontAnalytics(req) {
  const identity = await readToken(bearerToken(req));
  const [records, hosts] = await Promise.all([
    listStoreJSONByPrefixes(marketDirectoryStore(), ["market_storefront_open_", "market_message_", "market_storefront_upvote_"]),
    listStoreHosts()
  ]);
  const publicHostsByName = new Map(
    hosts
      .filter(host => {
        if (isDirectoryAdminRole(identity?.role)) return true;
        if (identity?.role === "store-host") return text(identity.email).toLowerCase() === text(host.email).toLowerCase()
          && text(identity.storefront_name).toLowerCase() === text(host.business_name).toLowerCase()
          && host.can_view_analytics === true;
        return isPubliclyVisible(host);
      })
      .map((host) => [host.business_name.toLowerCase(), host])
  );
  const analyticsByName = new Map();
  const upvotesByStorefront = new Map();

  function analyticsFor(storefrontName) {
    const key = storefrontName.toLowerCase();
    if (!publicHostsByName.has(key)) {
      return null;
    }

    if (!analyticsByName.has(key)) {
      const host = publicHostsByName.get(key);
      analyticsByName.set(key, {
        storefront_name: host.business_name,
        open_count: 0,
        message_count: 0,
        upvote_count: 0,
        is_adc_hosted: host.beta_service_mode === "90-Day American Dev Corp Managed Trial" || host.setup_package_purchased === true
      });
    }

    return analyticsByName.get(key);
  }

  for (const record of records.slice().reverse()) {
    const payload = record.payload || {};
    const storefrontName = normalizedStorefrontName(payload);
    if (!storefrontName) {
      continue;
    }

    const analytics = analyticsFor(storefrontName);
    if (!analytics) {
      continue;
    }

    if (record.endpoint === "storefront-open") {
      analytics.open_count += 1;
    } else if (record.endpoint === "message") {
      analytics.message_count += 1;
    } else if (record.endpoint === "storefront-upvote") {
      const voterKey = text(payload.consumer_email).toLowerCase() || record.id;
      const storeKey = storefrontName.toLowerCase();
      if (!upvotesByStorefront.has(storeKey)) {
        upvotesByStorefront.set(storeKey, new Map());
      }
      upvotesByStorefront.get(storeKey).set(voterKey, bool(payload.upvoted));
    }
  }

  for (const [storeKey, votes] of upvotesByStorefront.entries()) {
    const analytics = analyticsByName.get(storeKey);
    if (analytics) {
      analytics.upvote_count = Array.from(votes.values()).filter(Boolean).length;
    }
  }

  return Array.from(analyticsByName.values()).sort((a, b) => {
    const aTotal = a.open_count + a.message_count + a.upvote_count;
    const bTotal = b.open_count + b.message_count + b.upvote_count;
    if (aTotal === bTotal) {
      return a.storefront_name.localeCompare(b.storefront_name);
    }
    return bTotal - aTotal;
  });
}

async function dailyWatchSummary() {
  const [records, hosts] = await Promise.all([
    listStoreJSON(marketDirectoryStore()),
    listStoreHosts()
  ]);
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const todayStart = today.getTime();
  const isToday = (record) => {
    const timestamp = Date.parse(record.createdAt);
    return Number.isFinite(timestamp) && timestamp >= todayStart;
  };

  return {
    app_downloads: null,
    active_storefronts: hosts.filter((host) => isPubliclyVisible(host) && host.status !== "Frozen" && host.status !== "Scheduled for Deletion").length,
    frozen_storefronts: hosts.filter((host) => host.status === "Frozen").length,
    pending_deletion: hosts.filter((host) => host.status === "Scheduled for Deletion").length,
    total_storefront_views: records.filter((record) => record.endpoint === "storefront-open" && isToday(record)).length,
    total_storefronts_messaged: records.filter((record) => record.endpoint === "message" && isToday(record)).length,
    refreshed_at: new Date().toISOString()
  };
}

function parseDataURL(dataURL) {
  const match = String(dataURL || "").match(/^data:([^;,]+);base64,(.+)$/);
  if (!match) {
    return null;
  }

  return {
    contentType: match[1],
    buffer: Buffer.from(match[2], "base64")
  };
}

async function storeProductImage(req, payload) {
  const image = parseDataURL(payload.product_image_data_url);
  if (!image) {
    delete payload.product_image_data_url;
    return null;
  }

  if (!allowedProductImageContentTypes.has(image.contentType)) {
    return json({ error: "Product image must be a JPEG or PNG." }, { status: 415 });
  }

  if (image.buffer.byteLength > maxProductImageBytes) {
    return json({ error: "Product image is too large. Upload an image smaller than 5 MB." }, { status: 413 });
  }

  const productId = text(payload.product_id) || makeId("product");
  payload.product_id = productId;
  const extension = image.contentType.includes("png") ? "png" : "jpg";
  const assetKey = `product-images/${productId}/${makeId("image")}.${extension}`;
  await marketDirectoryMediaStore().set(assetKey, image.buffer, {
    metadata: {
      contentType: image.contentType,
      productId,
      storefrontName: normalizedStorefrontName(payload)
    }
  });

  payload.product_image_asset_key = assetKey;
  payload.product_image_url = mediaURL(req, assetKey);
  delete payload.product_image_data_url;
  return null;
}

async function storeProductPhotoSet(req, payload) {
  const incomingDataURLs = textArray(payload.product_photo_data_urls);
  const incomingURLs = textArray(payload.product_photo_urls);

  if (!incomingDataURLs.some(Boolean)) {
    payload.product_photo_urls = incomingURLs;
    delete payload.product_photo_data_urls;
    return null;
  }

  const productId = text(payload.product_id) || makeId("product");
  payload.product_id = productId;
  const storedURLs = [];

  for (let index = 0; index < 3; index += 1) {
    const dataURL = incomingDataURLs[index] || "";
    if (!dataURL) {
      storedURLs[index] = incomingURLs[index] || "";
      continue;
    }

    const image = parseDataURL(dataURL);
    if (!image) {
      storedURLs[index] = "";
      continue;
    }

    if (!allowedProductImageContentTypes.has(image.contentType)) {
      return json({ error: "Product images must be JPEG or PNG." }, { status: 415 });
    }

    if (image.buffer.byteLength > maxProductImageBytes) {
      return json({ error: "One product image is too large. Upload images smaller than 5 MB." }, { status: 413 });
    }

    const extension = image.contentType.includes("png") ? "png" : "jpg";
    const assetKey = `product-images/${productId}/slot-${index + 1}-${makeId("image")}.${extension}`;
    await marketDirectoryMediaStore().set(assetKey, image.buffer, {
      metadata: {
        contentType: image.contentType,
        productId,
        storefrontName: normalizedStorefrontName(payload),
        slot: String(index + 1)
      }
    });

    storedURLs[index] = mediaURL(req, assetKey);
  }

  payload.product_photo_urls = storedURLs;
  payload.product_image_url = storedURLs.find(Boolean) || text(payload.product_image_url);
  delete payload.product_photo_data_urls;
  return null;
}

// Returns a Stripe Terminal ConnectionToken secret for the iOS Terminal SDK's ConnectionTokenProvider.
// Admin-only: only the admin's device drives Tap to Pay collection.
async function createStripeConnectionToken() {
  try {
    const stripe = stripeClient();
    const connectionToken = await stripe.terminal.connectionTokens.create();
    return json({ ok: true, secret: connectionToken.secret });
  } catch (error) {
    return json({ error: `Could not create a Stripe Terminal connection token: ${error?.message || String(error)}` }, { status: 502 });
  }
}

// Tap to Pay readers must be associated with a Terminal Location at connect time. This is
// self-configuring: it looks up (or creates on first use) a single Location for the admin's device.
async function createStripeTerminalLocation() {
  try {
    const location = await getOrCreateTerminalLocation();
    return json({ ok: true, location_id: location.id });
  } catch (error) {
    return json({ error: `Could not resolve a Stripe Terminal location: ${error?.message || String(error)}` }, { status: 502 });
  }
}

// Billing architecture (see project notes): the admin has already collected a $4.99 PaymentIntent
// via Tap to Pay with setup_future_usage=off_session. This endpoint:
//   1. Confirms that PaymentIntent succeeded and pulls the reusable "generated_card" PaymentMethod
//      out of its latest charge (card_present payments only attach a saved card there, not on the
//      PaymentIntent itself, unless a Customer was supplied at creation time - it wasn't here).
//   2. Gets or creates a Stripe Customer for this business and attaches/defaults that PaymentMethod.
//   3. Creates a monthly Subscription anchored to the 1st of the month with proration disabled, so
//      the stub period between today and the 1st is free (already covered by the immediate charge)
//      and real recurring billing starts cleanly on the 1st.
//   4. Flips is_live_subscription_active on the business's Store Host record via the same
//      append-only "storefront-status" record mechanism the rest of this file uses.
async function createStripeStartSubscription(payload) {
  const businessName = text(payload.business_name);
  const email = text(payload.email).toLowerCase();
  const paymentIntentId = text(payload.payment_intent_id);

  if (!businessName) {
    return json({ error: "Business name is required to start a subscription." }, { status: 400 });
  }

  if (!paymentIntentId) {
    return json({ error: "A completed Tap to Pay payment intent ID is required." }, { status: 400 });
  }

  let stripe;
  try {
    stripe = stripeClient();
  } catch (error) {
    return json({ error: error.message }, { status: 500 });
  }

  let paymentIntent;
  try {
    paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId, {
      expand: ["latest_charge"]
    });
  } catch (error) {
    return json({ error: `Could not look up the Tap to Pay payment: ${error?.message || String(error)}` }, { status: 502 });
  }

  const paymentError = listingPaymentError(paymentIntent);
  if (paymentError) return json({error:paymentError}, {status:409});

  const paymentMethodDetails = paymentIntent.latest_charge?.payment_method_details;
  const generatedCardId = paymentMethodDetails?.card_present?.generated_card
    || paymentMethodDetails?.interac_present?.generated_card;

  if (!generatedCardId) {
    return json({
      error: "The card was charged, but no reusable saved card was generated for recurring billing. Do not collect another payment. Review this transaction in Stripe and contact the administrator to finish or refund the enrollment."
    }, { status: 422 });
  }

  let customer;
  try {
    customer = await getOrCreateCustomerForBusiness({ businessName, email });
  } catch (error) {
    return json({ error: `Could not create the Stripe customer record: ${error?.message || String(error)}` }, { status: 502 });
  }

  try {
    await stripe.paymentMethods.attach(generatedCardId, { customer: customer.id });
  } catch (error) {
    const alreadyAttached = String(error?.message || "").toLowerCase().includes("already been attached");
    if (!alreadyAttached) {
      return json({ error: `Could not save the card to the business's billing profile: ${error?.message || String(error)}` }, { status: 502 });
    }
  }

  try {
    await stripe.customers.update(customer.id, {
      invoice_settings: { default_payment_method: generatedCardId }
    });
  } catch (error) {
    return json({ error: `Could not set the saved card as the default payment method: ${error?.message || String(error)}` }, { status: 502 });
  }

  let price;
  try {
    price = await getOrCreateListingPrice();
  } catch (error) {
    return json({ error: `Could not resolve the $4.99/month listing price: ${error?.message || String(error)}` }, { status: 502 });
  }

  let subscription;
  try {
    subscription = await findOrCreateListingSubscription({stripe,customerID:customer.id,priceID:price.id,paymentMethodID:generatedCardId,paymentIntentID:paymentIntentId});
  } catch (error) {
    return json({ error: `Could not start the recurring subscription: ${error?.message || String(error)}` }, { status: 502 });
  }

  const now = new Date();
  const nextBillingAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();

  const statusRecord = {
    id: makeId("market_storefront_status"),
    type: "market-directory",
    endpoint: "storefront-status",
    title: businessName,
    status: "new",
    source: "stripe-listing-enrollment",
    createdAt: now.toISOString(),
    payload: {
      business_name: businessName,
      email,
      is_live_subscription_active: true,
      stripe_listing_subscription_id: subscription.id,
      stripe_listing_subscription_status: subscription.status,
      live_subscription_renews_at: nextBillingAt,
      last_purchase_note: `Tap to Pay: admin-collected $4.99 signup charge; Stripe subscription ${subscription.id} bills $4.99 on the 1st of each month.`
    }
  };
  await marketDirectoryStore().setJSON(statusRecord.id, statusRecord);

  // The native enrollment flow has already collected business details and authorization.
  // Its post-subscription save sends the signed enrollment package after the listing is saved.

  return json({
    ok: true,
    business_name: businessName,
    customer_id: customer.id,
    subscription_id: subscription.id,
    payment_intent_id: paymentIntent.id,
    next_billing_at: nextBillingAt
  });
}

export async function reconcileListingBilling(req, {stripe, secret, listHosts, write}) {
  const signature = req.headers.get("stripe-signature");
  if (!signature) return json({error:"Missing Stripe signature."}, {status:400});
  let event;
  try { event = await stripe.webhooks.constructEventAsync(await req.text(), signature, secret); }
  catch { return json({error:"Invalid Stripe signature."}, {status:400}); }
  if (!/^customer\.subscription\.(created|updated|deleted|paused|resumed)$/.test(event.type)) return json({ok:true, ignored:true});
  const id = text(event.data?.object?.id);
  const hosts = (await listHosts()).filter(host => host.stripe_listing_subscription_id === id);
  if (!id || hosts.length !== 1) return json({ok:true, ignored:true});
  // Deliveries can arrive out of order. Read the subscription's current state.
  const subscription = await stripe.subscriptions.retrieve(id);
  if (subscription.id !== id || subscription.livemode !== event.livemode
    || !["active","trialing","past_due","unpaid","canceled","incomplete","incomplete_expired","paused"].includes(subscription.status)) {
    return json({error:"Subscription state could not be reconciled."}, {status:502});
  }
  if (hosts[0].stripe_listing_subscription_status === subscription.status) return json({ok:true, unchanged:true});
  const createdAt = new Date().toISOString();
  const record = {id:makeId("market_storefront_status"), endpoint:"storefront-status", source:"stripe-listing-webhook",
    createdAt, payload:{business_name:hosts[0].business_name, stripe_listing_subscription_id:id, stripe_listing_subscription_status:subscription.status}};
  await write(record);
  return json({ok:true});
}

const consumerSupportStore = () => getStore({ name: "market-directory-consumer-support", consistency: "strong" });
const consumerSupport = createConsumerSupport({
  authorize: async req => {
    const auth = await authorizeConsumer(req);
    if (auth.error) return auth;
    const account = await consumerSignupForEmail(auth.email);
    if (!account) return { error: json({ error: "This account is no longer available. Please sign in again." }, { status: 401 }) };
    return { ...auth, account_id: account.key || account.id, name: [account.payload.first_name, account.payload.last_name].filter(Boolean).join(" ") };
  },
  store: { setJSON: (...args) => consumerSupportStore().setJSON(...args) },
  listRecords: (prefix, tickets = false) => listStoreJSONByPrefixes(tickets ? marketDirectoryStore() : consumerSupportStore(), [prefix]),
  getEnv: key => Netlify.env.get(key),
  createTicket: async ({ id, auth, topic, message, lookup = false }) => {
    if (lookup) return marketDirectoryStore().get(id, { type: "json" });
    await marketDirectoryStore().setJSON(id, { id, endpoint: "support-request", type: "market-directory", status: "pending", createdAt: new Date().toISOString(), source: "ben-consumer-support", payload: { name: auth.name, email: auth.email, topic, message, requester_role:"consumer", requester_email:auth.email } });
    // Queue only: consumer support never sends email or changes an account/listing.
  }
});

const outreachStore = () => getStore({ name: "market-directory-ben-outreach", consistency: "strong" });
export const benOutreach = createOutreach({
  store: { get: (...args) => outreachStore().get(...args), setJSON: (...args) => outreachStore().setJSON(...args) },
  listRecords: () => listStoreJSON(outreachStore()),
  loadHosts: listStoreHosts,
  isLive: isPubliclyVisible,
  send: sendEmail,
  getEnv: key => Netlify.env.get(key),
  authorizeAdmin: (req, write) => requireDirectoryAdmin(req, { write }),
  createTicket: async ({ id, host, body, reason, message_id }) => {
    const ticketID = `ben_support_${id}`;
    const existing = await marketDirectoryStore().get(ticketID, { type: "json" });
    if (!existing) await marketDirectoryStore().setJSON(ticketID, {
      id: ticketID, endpoint: "support-request", type: "market-directory", status: "pending", createdAt: new Date().toISOString(), title: `Ben: ${host.business_name}`, source: "ben-owner-reply", outreach_reply_id: id,
      payload: { topic: `Ben owner reply: ${host.business_name}`, business_name: host.business_name, name: host.owner_name, email: host.email, message: `${body}\n\nBen’s review note: ${reason}\n\nReply in Gmail to this business’s BD-BEN conversation after deciding the course of action. Ben has not changed the storefront.`, gmail_message_id: message_id }
    });
    return ticketID;
  },
  ticketStatus: async id => (await marketDirectoryStore().get(id, { type: "json" }))?.status || "pending"
});

const growthStore = () => getStore({name:"market-directory-growth",consistency:"strong"});
export const directoryGrowth = createDirectoryGrowth({
  store:growthStore,
  listRecords:prefixes=>listStoreJSONByPrefixes(growthStore(),prefixes),
  excludedEmails:()=>[Netlify.env.get("MARKET_DIRECTORY_REVIEW_OWNER_EMAIL"),Netlify.env.get("MARKET_DIRECTORY_REVIEW_CONSUMER_EMAIL"),"app-review-consumer@americandevcorp.com","app-review-owner@americandevcorp.com"]
});

const benStore = () => getStore({ name: "market-directory-ben", consistency: "strong" });
const ownerMembershipStore = () => getStore({name:"market-directory-owner-memberships", consistency:"strong"});
const sponsorshipEnabled = () => Netlify.env.get("MARKET_DIRECTORY_SPONSORSHIP_ENABLED")==="1"
  && Boolean(Netlify.env.get("ADMIN_SESSION_SECRET"));
function sponsorshipPilotEmail() {
  const email = text(Netlify.env.get("MARKET_DIRECTORY_SPONSORSHIP_PILOT_EMAIL")).toLowerCase();
  return Netlify.env.get("ADMIN_SESSION_SECRET") && validStoreHostEmail(email) ? email : "";
}
function enrollmentSponsorshipRoster() {
  return sponsorshipEnabled() ? sponsorships : (sponsorshipPilotEmail() ? sponsorshipPilot : null);
}
function hasCurrentOwnerConsent(host) {
  return host.owner_content_consent?.version===ownerConsentVersion && host.owner_content_consent.email===host.email
    && host.owner_content_consent.authority_confirmed===true && host.owner_content_consent.listing_permission===true
    && host.owner_content_consent.terms_accepted===true;
}
const ownerSession = host => createRoleToken("store-host",{email:host.email,storefront_name:host.business_name});
const ownerSubscriptionsEnabled = () => Netlify.env.get("MARKET_OWNER_SUBSCRIPTIONS_ENABLED") === "1"
  && Boolean(Netlify.env.get("ADMIN_SESSION_SECRET") || Netlify.env.get("ADMIN_PASSWORD"));
const enrollmentHosts = () => loadStoreHostsFromHistory({includeScheduled:true});
const enrollmentConflict = (hosts, fields) => hosts.some(host =>
  host.key === storefrontKey(fields) || host.email === text(fields.email).toLowerCase());

async function createEnrolledStorefront(fields, sponsored, invitation = null) {
  const email = text(fields.email).toLowerCase();
  const business = text(fields.business_name);
  const key = storefrontKey({business_name:business, email});
  if (!business || business.length > 150 || !validStoreHostEmail(email) || !text(fields.owner_name)
    || !text(fields.city) || !/^[A-Z]{2}$/.test(text(fields.state)) || !text(fields.category_name)
    || key === "business:") return null;
  const source = invitation ? "sponsored-invitation" : sponsored ? "admin-sponsored-enrollment" : "apple-owner-enrollment";
  const id = "market_storefront_status_enrollment_" + await sha256(key);
  const store = marketDirectoryStore();
  const existing = await store.get(id,{type:"json"});
  if (existing?.source === source && existing.payload?.email === email) {
    const current = (await enrollmentHosts()).find(host => host.key === key && host.email === email);
    return current && !current.storefront_archived && current.status !== "Scheduled for Deletion" ? current : null;
  }
  if (await enrollmentConflict(await enrollmentHosts(), fields)) return null;
  if (!invitation && sponsorshipEnabled() && await sponsorships.reserved(email)) return null;
  const accountKey = "enrolled-email-" + await sha256(email);
  const lockStore = ownerMembershipStore();
  await lockStore.setJSON(accountKey,{key, source},{onlyIfNew:true});
  const lock = await lockStore.get(accountKey,{type:"json"});
  if (lock?.key !== key || lock.source !== source) return null;
  const payload = sponsored ? sponsoredEnrollment(fields) : {
    ...fields,...ownerPermissions,is_sponsored_by_market_directory:false,status:"Active",has_physical_location:false,
    beta_service_mode:"None",owner_subscription_account_token:crypto.randomUUID(),is_live_subscription_active:false,
    content_authorized_at:new Date().toISOString()
  };
  if (invitation || (sponsored && sponsorshipEnabled())) {
    Object.assign(payload,{status:"Frozen",onboarding_stage:"quality_control",owner_consent_required:true});
    if (invitation) Object.assign(payload,{directory_id:invitation.id,sponsorship_test_only:invitation.pilot === true,
      onboarding_owner_permission_at:fields.owner_content_consent.accepted_at});
  }
  await store.setJSON(id,{id,endpoint:"storefront-status",source,createdAt:new Date().toISOString(),payload},{onlyIfNew:true});
  const saved = await store.get(id,{type:"json"});
  if (saved?.source !== source || saved.payload.email !== email) return null;
  return (await enrollmentHosts()).find(host => host.key === key && host.email === email) || null;
}

const ownerEnrollment = createOwnerEnrollment({
  store:ownerMembershipStore,
  secret:() => Netlify.env.get("ADMIN_SESSION_SECRET") || Netlify.env.get("ADMIN_PASSWORD"),
  limit:credentialAttemptError,send:sendEmail,
  conflict:async profile => enrollmentConflict(await enrollmentHosts(),profile) ||
    (sponsorshipEnabled() && await sponsorships.reserved(profile.email)),
  create:profile => createEnrolledStorefront(profile,false),
  token:ownerSession, consent:ownerConsent, consentRequired:sponsorshipEnabled
});
function sponsorshipRoster(pilot) {
  return createSponsorshipRoster({
    store:pilot ? () => getStore({name:"market-directory-sponsorship-pilot",consistency:"strong"}) : ownerMembershipStore,
    eligibleEmail:pilot ? email => email === sponsorshipPilotEmail() : undefined,
    secret:()=>Netlify.env.get("ADMIN_SESSION_SECRET"),limit:credentialAttemptError,send:sendEmail,
    conflicts:async (email,name) => enrollmentConflict(await enrollmentHosts(),{email,business_name:name}),
    enroll:async (input, invitation, consent) => {
      const profile = ownerEnrollmentProfile({...input,email:invitation.email,business_name:invitation.name,authorized:true});
      if (!profile || !marketDirectoryLocations.some(location=>location.state_code===profile.state)) return null;
      return createEnrolledStorefront({...profile,owner_content_consent:consent,has_physical_location:false},true,{...invitation,pilot});
    },
    issue:ownerSession
  });
}
const sponsorships = sponsorshipRoster(false);
const sponsorshipPilot = sponsorshipRoster(true);

async function acceptManagedOwnerConsent(input) {
  const token = await readToken(text(input.setup_token));
  if (token?.role !== "owner-content-setup" || token.until <= Date.now()) return json({error:"Sign in again to continue setup."},{status:401});
  const host = await managedStoreHostForEmail(token.email);
  if (!host || host.directory_id!==token.business_id || !host.owner_consent_required) return json({error:"This listing is no longer available."},{status:404});
  if (!hasCurrentOwnerConsent(host)) {
    const accepted = ownerConsent(input,Date.now(),host.email);
    if (!accepted) return json({error:"Review and accept the current storefront terms."},{status:400});
    const id = makeId("market_storefront_status");
    await marketDirectoryStore().setJSON(id,{id,endpoint:"storefront-status",source:"owner-content-consent",createdAt:accepted.accepted_at,
      payload:{business_name:host.business_name,owner_content_consent:accepted,onboarding_owner_permission_at:accepted.accepted_at,
        onboarding_stage:host.onboarding_qc_at ? "ready_to_publish" : "quality_control",status:"Frozen"}});
  }
  return json({ok:true,email:host.email,storefront_name:host.business_name,store_host_token:await ownerSession(host)});
}

async function ownerPrivacyRequest(req, input) {
  const identity = await readToken(bearerToken(req));
  const host = await currentOwnerHost(identity);
  if (!host || identity?.review_only) return json({error:"Owner sign-in is required."},{status:401});
  const action = input.action;
  if (!["delete-account","withdraw-marketing"].includes(action)) return json({error:"Choose an account privacy action."},{status:400});
  const store = marketDirectoryStore();
  const id = "market_support_request_privacy_" + await sha256(host.directory_id + ":" + host.email + ":" + action);
  const topic = action==="delete-account" ? "Owner account deletion" : "Withdraw storefront marketing permission";
  const record = {id,endpoint:"support-request",createdAt:new Date().toISOString(),status:"pending",title:topic,payload:{
    name:host.owner_name,email:host.email,topic,message:topic + " requested for " + host.business_name + " (" + host.directory_id + ").",
    requester_role:"store-host",requester_email:host.email,requester_storefront_key:host.key
  }};
  const result = await store.setJSON(id,record,{onlyIfNew:true});
  if (action==="withdraw-marketing" && host.owner_content_consent?.marketing_permission) {
    const change = makeId("market_storefront_status");
    const now = new Date().toISOString();
    await store.setJSON(change,{id:change,endpoint:"storefront-status",source:"owner-content-consent",createdAt:now,
      payload:{business_name:host.business_name,owner_content_consent:{...host.owner_content_consent,marketing_permission:false,marketing_withdrawn_at:now}}});
  }
  if (result.modified) await sendOperationalEmail(adminMarketDirectoryEmail(record));
  return json({ok:true});
}
const appleOwnerBilling = createAppleOwnerBilling({
  store:ownerMembershipStore,loadHosts:enrollmentHosts,enabled:ownerSubscriptionsEnabled,
  verifier:() => ownerStoreKitVerifier(Netlify.env.get("MARKET_OWNER_SUBSCRIPTIONS_SANDBOX") === "1" &&
    Netlify.env.get("CONTEXT") !== "production"),
  write:(id,event) => marketDirectoryStore().setJSON(id,{
    id,endpoint:"apple-owner-membership-event",createdAt:new Date().toISOString(),payload:event
  },{onlyIfNew:true})
});
const ben = createBen({
  authorize: (req, write) => requireDirectoryAdmin(req, { write }),
  getEnv: key => Netlify.env.get(key),
  store: { get: (...args) => benStore().get(...args), setJSON: (...args) => benStore().setJSON(...args) },
  listRecords: () => listStoreJSONByPrefixes(benStore(), ["draft_", `usage_${new Date().toISOString().slice(0, 10)}_`]),
  loadSnapshot: async (_req, { fresh = false } = {}) => {
    const [hosts, records] = await Promise.all([listStoreHosts({ fresh }), listStoreJSONByPrefixes(marketDirectoryStore(), ["market_storefront_product_"])]);
    const latest = new Map();
    for (const r of records) {
      if (r.endpoint !== "storefront-product") continue;
      const p = { ...r.payload, product_id: text(r.payload.product_id) || r.id, storefront_name: normalizedStorefrontName(r.payload), updated_at: text(r.payload.updated_at) || r.createdAt };
      setLatestProduct(latest, p);
    }
    return { hosts, products: Array.from(latest.values()).filter(p => (p.status || "listed") !== "removed"), growth: await directoryGrowth.summary() };
  },
  commit: async (req, { draft, target, value, operation_id }) => {
    const endpoint = draft.kind === "product_description" ? "storefront-product" : "storefront-status";
    const payload = draft.kind === "product_description"
      ? { ...target.product, product_description: value, updated_at: new Date().toISOString() }
      : { business_name: target.host.business_name, email: target.host.email, [draft.kind === "overview" ? "storefront_content" : draft.kind]: value };
    const id = `market_${endpoint.replaceAll("-", "_")}_${Date.parse(draft.created_at)}_${operation_id}`;
    if (await marketDirectoryStore().get(id, { type: "json" })) return;
    const url = new URL(req.url); url.pathname = `/api/market-directory/${endpoint}`;
    const response = await marketDirectoryHandler(new Request(url, { method: "POST", headers: { "Content-Type": "application/json", Authorization: req.headers.get("Authorization") || "" }, body: JSON.stringify(payload) }), undefined, id);
    if (!response.ok) {
      const result = await response.json();
      throw Object.assign(new Error(result.error || "The directory could not publish this draft."), { status: response.status });
    }
  }
});

export default async function marketDirectoryHandler(req, context, benRecordID = "") {
  let response = await withCatalogContext(context, () => handleDirectoryRequest(req, context, benRecordID));
  if ([401, 403].includes(response.status) && bearerToken(req)) {
    const token = await readRenewalToken(bearerToken(req));
    if (token?.role === "admin" && token.email === directoryAdminEmail) {
      try {
        if (!await directoryAdminSecurity.allows(token)) {
          response = json({error:"This admin session ended. Sign in again.",code:"DIRECTORY_ADMIN_SESSION_REVOKED"}, {status:401});
        }
      } catch { /* Keep the original denial during transient storage failures. */ }
    }
  }
  // Observe only server-validated, successful authentication. An analytics failure
  // must never turn a successful sign-in into a failed sign-in.
  if(req.method === "POST" && response.ok && ["consumer-session","consumer-code-verify","consumer-refresh","store-host-session","store-host-code-verify","session-renew"].includes(endpointFromRequest(req))) {
    const observation=(async()=>{
      try {
        const result=await response.clone().json();
        const identity=await readToken(result.consumer_token || result.store_host_token || result.token || "");
        await directoryGrowth.observe(identity);
      } catch { console.warn("Directory account analytics observation failed; authentication succeeded."); }
    })();
    if(context?.waitUntil) context.waitUntil(observation);
    else await observation;
  }
  if (req.method !== "GET" || bearerToken(req)) {
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Netlify-CDN-Cache-Control", "no-store");
  }
  response.headers.set("X-Content-Type-Options", "nosniff");
  return response;
}

async function supportIdentity(req) {
  const token = await readToken(bearerToken(req));
  if (token?.role === "consumer") {
    const auth = await authorizeConsumer(req);
    return auth.error ? auth : { role: "consumer", email: auth.email };
  }
  const host = token?.role === "store-host" && token.review_only !== true ? await currentOwnerHost(token) : null;
  if (host) {
    return {role:"store-host", email:text(token.email).toLowerCase(), storefrontKey:host.key};
  }
  return { error: json({error:"Sign in to view your support requests."}, {status:401}) };
}

async function legacyOwnerSupportEmails(ownerStorefrontKey) {
  const records = await listStoreJSONByPrefixes(marketDirectoryStore(), ["market_store_host_signup_", "market_storefront_status_"]);
  const storesByEmail = new Map();
  for (const record of records) {
    const email = text(record.payload?.email).toLowerCase();
    if (!email || !text(record.payload?.business_name)) continue;
    const keys = storesByEmail.get(email) || new Set();
    keys.add(storefrontKey(record.payload || {}));
    storesByEmail.set(email, keys);
  }
  return new Set([...storesByEmail].filter(([,keys]) => keys.size === 1 && keys.has(ownerStorefrontKey)).map(([email]) => email));
}

const storyLifetime = 24 * 60 * 60 * 1000;
const contentViolation = value => /\b(?:f+[\W_]*u+[\W_]*c+[\W_]*k+(?:ing|er|ed)?|bitch|cunt|nigger|kike|faggot|kill yourself)\b/i
  .test(String(value || "").normalize("NFKC"));
function communityState(value) {
  const key = text(value).toLowerCase();
  return marketDirectoryLocations.find(entry => [entry.state_code,entry.state_name].some(s => text(s).toLowerCase() === key))?.state_code || key;
}
const communityPlace = async (city, state) => (await sha256(JSON.stringify([text(city).toLowerCase(), communityState(state)]))).slice(0, 24);
const communityKind = id => id.includes("community_story_") ? "story" : id.includes("community_post_") ? "post" : "review";

async function getModeratedContent(store, id, {metadata = false} = {}) {
  if (!/^(?:(?:community-local\/[a-f0-9]{24}\/)?community_(?:post|story)_|market_storefront_review_)[\w-]{10,120}$/.test(id)) return null;
  return metadata ? store.getWithMetadata(id, {type:"json"}) : store.get(id, {type:"json"});
}

function communityProjection(record) {
  return {id:record.id, business:record.business, message:record.message, created:record.created, photoID:record.photoID};
}

const ownerHistoryBackfills = new Map();
function communityPosition(id) {
  const suffix = text(id).slice(-50);
  return /^[0-9]{13}_[a-f0-9-]{36}$/i.test(suffix) ? suffix : "";
}

async function indexOwnerCommunityRecord(store, prefix, record) {
  const position = communityPosition(record.id);
  if (position) await store.setJSON(prefix + position, {id:record.id}, {onlyIfNew:true});
}

async function ownerCommunityHistory(req, host) {
  const store = marketDirectoryStore();
  const prefix = `community-owner/${await sha256(host.key)}/`;
  const marker = prefix + "indexed-v1";
  if (!(await store.get(marker,{type:"json"}))) {
    let backfill = ownerHistoryBackfills.get(prefix);
    if (!backfill) {
      backfill = (async () => {
        const records = await listStoreJSONByPrefixes(store, ["community-local/", "community_post_", "community_story_"]);
        const owned = records.filter(record => storefrontKey({business_name:record.business}) === host.key);
        for (let offset = 0; offset < owned.length; offset += 12) {
          await Promise.all(owned.slice(offset, offset + 12).map(record => indexOwnerCommunityRecord(store, prefix, record)));
        }
        await store.setJSON(marker, {complete:true}, {onlyIfNew:true});
      })().finally(() => ownerHistoryBackfills.delete(prefix));
      ownerHistoryBackfills.set(prefix, backfill);
    }
    await backfill;
  }

  const query = new URL(req.url).searchParams;
  const before = communityPosition(query.get("before"));
  const limit = query.get("limit") === "3" ? 3 : 15;
  const posts = [];
  const active = isPubliclyVisible(host) && !host.requires_age_verification;
  for await (const item of iterateStoreJSONByPrefixes(store, [prefix], {before})) {
    if (!item.id) continue;
    const record = await getModeratedContent(store, item.id);
    if (!record || record.status === "removed" || storefrontKey({business_name:record.business}) !== host.key) continue;
    const expired = communityKind(record.id) === "story" && Date.parse(record.created) <= Date.now() - storyLifetime;
    posts.push({...communityProjection(record), city:record.city, state:record.state, expired,
      editable:active && !expired});
    if (posts.length > limit) break;
  }
  return json({posts:posts.slice(0, limit), next:posts.length > limit ? communityPosition(posts[limit - 1].id) : null},
    {headers:{"Cache-Control":"no-store"}});
}

async function communityPage(req) {
  const params = new URL(req.url).searchParams;
  const city = text(params.get("city")).toLowerCase();
  const state = communityState(params.get("state"));
  const before = text(params.get("before"));
  if (!city || !state) return json({posts:[], stories:[], next:null});
  const hosts = new Map((await listStoreHosts()).filter(h => isPubliclyVisible(h) && !h.requires_age_verification)
    .map(h => [h.business_name,h]));
  const place = await communityPlace(city, state);
  const store = marketDirectoryStore();
  const position = row => row.id.slice(-50);
  const eligible = row => {
    const host = hosts.get(row.business);
    return host && row.status !== "removed" && !contentViolation(row.message)
      && text(host.city).toLowerCase() === city && communityState(host.state) === state
      && text(row.city || host.city).toLowerCase() === city && communityState(row.state || host.state) === state;
  };
  async function read(kind, limit) {
    const prefix = `community_${kind}_`;
    const collected = [];
    // The legacy prefix deliberately excludes the new city-indexed namespace.
    for (const ns of [`community-local/${place}/${prefix}`, prefix]) {
      let count = 0;
      for await (const row of iterateStoreJSONByPrefixes(store, [ns], {before})) {
        if (kind === "story" && Date.parse(row.created) <= Date.now() - storyLifetime) break;
        if (!eligible(row) || (kind === "story" && !hosts.get(row.business).gallery_photos?.some(p => p.id === row.photoID))) continue;
        collected.push(row);
        if (++count >= limit) break;
      }
    }
    return collected.sort((a,b) => position(b).localeCompare(position(a))).slice(0, limit);
  }
  const [rows, stories] = await Promise.all([read("post", 16), before ? [] : read("story", 20)]);
  return json({posts:rows.slice(0,15).map(communityProjection), stories:stories.map(communityProjection),
    next:rows.length > 15 ? position(rows[14]) : null}, {headers:{"Cache-Control":"no-store"}});
}

async function handleDirectoryRequest(req, _context, benRecordID = "") {
  const endpoint = endpointFromRequest(req);
  if (endpoint==="admin-sponsorship-roster") {
    const unauthorized = await requireDirectoryAdmin(req,{write:true});
    if (unauthorized) return unauthorized;
    const roster = enrollmentSponsorshipRoster();
    if (!roster) return json({error:"The sponsorship roster is not enabled yet."},{status:503});
    if (req.method==="GET") return roster.list();
    if (req.method==="POST") {
      const input = await readJSON(req);
      if (input.action==="revoke") return roster.revoke(input.business_id);
      const limited = await credentialAttemptError("sponsored-invite-admin",text(input.email).toLowerCase(),{limit:1,windowMs:60_000});
      return limited || roster.invite(input);
    }
  }
  if (req.method==="POST" && endpoint==="sponsored-owner-claim") {
    const roster = enrollmentSponsorshipRoster();
    return roster ? roster.claim(await readJSON(req),_context?.ip)
      : json({error:"Sponsored enrollment is not available yet."},{status:503});
  }
  if (req.method==="POST" && endpoint==="owner-content-accept") return acceptManagedOwnerConsent(await readJSON(req));
  if (req.method==="POST" && endpoint==="owner-privacy-request") return ownerPrivacyRequest(req,await readJSON(req));
  if (req.method === "GET" && endpoint === "shared-business") {
    const id = new URL(req.url).searchParams.get("id");
    const listing = await sharedDirectoryBusiness(id);
    return listing ? json({ok:true,business:listing},{headers:{"Cache-Control":"no-store"}})
      : json({error:"This business is not available."},{status:404});
  }
  if (endpoint === "consumer-businesses" && ["GET","POST"].includes(req.method)) {
    return consumerBusinesses(req, req.method === "POST" ? await readJSON(req) : null);
  }
  if (endpoint === "owner-membership-availability") {
    return req.method === "GET" ? json({ok:true,enabled:ownerSubscriptionsEnabled()},{headers:{"Cache-Control":"no-store"}})
      : json({error:"Method not allowed."},{status:405});
  }
  if (["owner-enrollment-request","owner-enrollment-verify","owner-membership-sync","apple-owner-subscription-notification","admin-sponsored-enrollment"].includes(endpoint)) {
    if (req.method !== "POST") return json({error:"Method not allowed."},{status:405});
    if (endpoint === "admin-sponsored-enrollment") {
      const unauthorized = await requireDirectoryAdmin(req,{write:true});
      if (unauthorized) return unauthorized;
      const input = stripMediaAccess(await readJSON(req));
      const { owner_subscription_account_token, owner_apple_active_until, ...fields } = input;
      delete fields.owner_content_consent;
      delete fields.owner_consent_required;
      delete fields.directory_id;
      const host = await createEnrolledStorefront({...fields,email:text(input.email).toLowerCase()},true);
      if (!host) return json({error:"Check the business details. This business name or owner email may already be enrolled."},{status:409});
      return json({ok:true});
    }
    if (endpoint === "apple-owner-subscription-notification") return appleOwnerBilling.notify(await readJSON(req));
    if (!ownerSubscriptionsEnabled()) return json({error:"Apple owner subscriptions aren't available yet."},{status:503});
    const input = await readJSON(req);
    if (endpoint === "owner-enrollment-request") return ownerEnrollment.request(input,_context?.ip);
    if (endpoint === "owner-enrollment-verify") return ownerEnrollment.verify(input,_context?.ip);
    const identity = await readToken(bearerToken(req));
    if (identity?.role !== "store-host" || identity.review_only === true) return json({error:"Owner sign-in is required."},{status:401});
    return appleOwnerBilling.sync(input,await currentOwnerHost(identity));
  }
  if (endpoint === "stripe-listing-webhook") {
    if (req.method !== "POST") return json({error:"Method not allowed."}, {status:405});
    const secret = Netlify.env.get("STRIPE_LISTING_WEBHOOK_SECRET");
    if (!secret) return json({error:"Listing billing webhook is not configured."}, {status:503});
    return reconcileListingBilling(req, {stripe:stripeClient(), secret,
      listHosts:() => loadStoreHostsFromHistory({includeScheduled:true}),
      write:record => marketDirectoryStore().setJSON(record.id, record)});
  }
  if (req.method === "GET" && bearerToken(req)) {
    const identity = await readToken(bearerToken(req));
    const review = identity?.role === appReviewAdminRole || identity?.review_only === true;
    if (review) {
      // A review login demonstrates the app; it is not access to live private records.
      // Normal administrators and enrolled owners continue through their existing paths.
      const emptyLists = {
        "admin-inbox": "requests", "storefront-archives": "archives",
        "consumer-contacts": "consumer_contacts", "merchant-contacts": "merchant_contacts",
        "storefront-orders": "storefront_orders", "store-host-agreements": "agreements",
        "storefront-products-review": "storefront_products", "support-requests": "requests",
        "community-mine": "posts"
      };
      if (emptyLists[endpoint]) return json({ok:true, review_only:true, [emptyLists[endpoint]]:[]});
      const publicEndpoints = new Set(["store-hosts", "storefront-products", "storefront-reviews", "storefront-analytics",
        "marketplace-promotion", "city-heroes", "locations", "storefront-media", "product-media"]);
      // The owner demo retains its explicitly configured, redacted storefront scope.
      if (!(identity.role === "store-host" && endpoint === "store-hosts")) {
        if (publicEndpoints.has(endpoint) || endpoint === "storefront-products-owned") {
          const url = new URL(req.url);
          if (endpoint === "storefront-products-owned") {
            url.pathname = url.pathname.replace(/[^/]+$/, "storefront-products");
            if (identity.role === "store-host") url.searchParams.set("storefront_name", identity.storefront_name || "");
          }
          const headers = new Headers(req.headers); headers.delete("Authorization");
          const response = await handleDirectoryRequest(new Request(url, {method:"GET", headers}), _context, benRecordID);
          if (endpoint !== "store-hosts" || !response.ok) return response;
          return json({ ...await response.json(), review_only:true }, { headers:{ "Cache-Control":"no-store" } });
        }
        return json({error:"The review demo does not include private account or business records."}, {status:403});
      }
    }
  }
  if(endpoint === "admin-growth") {
    const unauthorized=await requireDirectoryAdmin(req,{write:true});
    if(unauthorized) return unauthorized;
    if(req.method !== "GET") return json({error:"Method not allowed."},{status:405});
    return json({ok:true,growth:{...await directoryGrowth.summary(),apple_connection_configured:Boolean(await appleReportingEnvironment())}},{headers:{"Cache-Control":"no-store"}});
  }
  if(endpoint === "admin-growth-import") {
    const unauthorized=await requireDirectoryAdmin(req,{write:true});
    if(unauthorized) return unauthorized;
    if(req.method !== "POST") return json({error:"Method not allowed."},{status:405});
    if(Number(req.headers.get("content-length"))>3_100_000) return json({error:"Report too large."},{status:413});
    try {
      const body=await readJSON(req);
      const report=await directoryGrowth.importReport(body.report,body.date);
      return json({ok:true,report});
    } catch(error) { return json({error:error.message || "Could not import report."},{status:400}); }
  }
  if(endpoint === "account-activity") {
    if(req.method !== "POST") return json({error:"Method not allowed."},{status:405});
    const identity=await readToken(bearerToken(req));
    if(identity?.role === "consumer") { const auth=await authorizeConsumer(req); if(auth.error) return auth.error; }
    else if(identity?.role === "store-host" && identity.review_only !== true) { if(!await currentOwnerHost(identity)) return json({error:"Unauthorized"},{status:401}); }
    else return json({error:"Unauthorized"},{status:401});
    await directoryGrowth.observe(identity);
    return json({ok:true});
  }
  if (["ben-support", "ben-support-ticket", "ben-support-tickets"].includes(endpoint)) return consumerSupport(req, endpoint);
  if (endpoint === "ben-outreach-worker") return benOutreach.handler(req);
  if (endpoint === "ben-outreach-admin") return benOutreach.handler(req, true);
  if (["ben-inbox", "ben-chat", "ben-draft", "ben-approve", "ben-dismiss", "ben-undo"].includes(endpoint)) return ben(req, endpoint);

  if (req.method === "GET") {
    if (endpoint === "community-feed") {
      return communityPage(req);
    }
    if (endpoint === "community-reports") {
      const error = await requireDirectoryAdmin(req, {write:true});
      if (error) return error;
      const store = marketDirectoryStore();
      const identity = await readToken(bearerToken(req));
      const open = (await listStoreJSONByPrefixes(store, ["community_report_"])).filter(row => !row.resolved);
      const hosts = new Map((await listStoreHosts({includeScheduled:true})).map(host => [host.business_name, host]));
      const mediaByHost = new Map();
      const reports = await Promise.all(open.slice(0,100).map(async report => {
        if (report.kind !== "story" && report.kind !== "post") return report;
        const host = hosts.get(report.business);
        if (!host) return report;
        const photoID = report.photoID || (await getModeratedContent(store, report.id))?.photoID;
        if (!photoID) return report;
        if (!mediaByHost.has(host.key)) {
          mediaByHost.set(host.key, storefrontMediaURLs(
            {business_name:host.business_name, gallery_photos:host.gallery_photos}, req.url, sha256
          ).then(value => privateMediaURLs(value, req, host, identity)));
        }
        const media = await mediaByHost.get(host.key);
        const photoURL = media.gallery_photos?.find(photo => photo.id === photoID)?.image;
        return photoURL ? {...report, photoURL} : report;
      }));
      return json({reports, openCount:open.length}, {headers:{"Cache-Control":"no-store"}});
    }
    if (endpoint === "community-mine") {
      const host = await currentOwnerHost(await readToken(bearerToken(req)));
      if (!host) return json({error:"Sign in as the storefront owner."}, {status:401});
      if (new URL(req.url).searchParams.has("limit")) return ownerCommunityHistory(req, host);
      const place = await communityPlace(host.city, host.state);
      const records = await listStoreJSONByPrefixes(marketDirectoryStore(), [`community-local/${place}/`, "community_post_", "community_story_"]);
      const posts = records.filter(record => record.business === host.business_name && record.status !== "removed"
        && (communityKind(record.id) !== "story" || Date.parse(record.created) > Date.now() - storyLifetime));
      return json({posts:posts.sort((a,b)=>b.created.localeCompare(a.created)).map(communityProjection)}, {headers:{"Cache-Control":"no-store"}});
    }
    if (endpoint === "storefront-archives") {
      const unauthorized = await requireDirectoryAdmin(req);
      if (unauthorized) return unauthorized;
      const records = await listStoreJSONByPrefixes(marketDirectoryStore(), ["market_storefront_archive_"]);
      return json({ok:true, archives:records.filter(record => record.endpoint === "storefront-archive" && !record.restored_at).map(record => record.payload)}, {headers:{"Cache-Control":"no-store"}});
    }
    if (endpoint === "support-requests") {
      const identity = await supportIdentity(req);
      if (identity.error) return identity.error;
      const records = await listStoreJSONByPrefixes(marketDirectoryStore(), ["market_support_request_", "ben_consumer_support_"]);
      const legacyEmails = identity.role === "store-host" && records.some(r => r.payload?.requester_role === "store-host" && !r.payload.requester_storefront_key)
        ? await legacyOwnerSupportEmails(identity.storefrontKey) : new Set();
      return json({ok:true, requests:records.filter(record => record.endpoint === "support-request"
        && ((record.payload?.requester_role === identity.role && (record.payload?.requester_storefront_key
          ? record.payload.requester_storefront_key === identity.storefrontKey
          : identity.role === "store-host" ? legacyEmails.has(record.payload.requester_email) : record.payload?.requester_email === identity.email))
          || (identity.role === "consumer" && record.source === "ben-consumer-support" && record.payload?.email === identity.email)))
        .map(record => ({id:record.id, topic:text(record.payload.topic), message:text(record.payload.message), status:record.status || "pending",
          outcome:text(record.outcome), created_at:record.createdAt, updated_at:record.updatedAt || record.createdAt}))
        .sort((a,b)=>b.created_at.localeCompare(a.created_at))}, {headers:{"Cache-Control":"no-store"}});
    }
    if (endpoint === "admin-inbox") {
      const unauthorized = await requireDirectoryAdmin(req);
      if (unauthorized) return unauthorized;
      const records = await listStoreJSONByPrefixes(marketDirectoryStore(), ["market_support_request_", "market_sponsorship_request_", "market_host_access_request_", "ben_consumer_support_"]);
      return json({ ok: true, requests: records.filter((r) => ["support-request", "sponsorship-request", "host-access-request"].includes(r.endpoint)).map((r) => ({
        id: r.id, kind: r.endpoint, created_at: r.createdAt, status: r.status || "pending", outcome:text(r.outcome),
        title: text(r.payload?.topic || r.payload?.business_name || r.title),
        name: text(r.payload?.name || r.payload?.owner_name), email: text(r.payload?.email),
        message: text(r.payload?.message || r.payload?.reason),
        business_name: text(r.payload?.business_name), city: text(r.payload?.city), state: text(r.payload?.state)
      })) });
    }
    if (endpoint === "marketplace-promotion") {
      const records = await listStoreJSONByPrefixes(marketDirectoryStore(), ["marketplace-promotion_", "market_marketplace_promotion_"]);
      const latest = records.find((r) => r.endpoint === "marketplace-promotion");
      return json({ ok: true, message: text(latest?.payload?.message), is_active: bool(latest?.payload?.is_active) });
    }
    if (endpoint === "city-heroes") {
      const records = await listStoreJSONByPrefixes(marketDirectoryStore(), ["city-hero_", "market_city_hero_"]);
      const heroes = new Map();
      for (const record of records.slice().reverse()) {
        if (record.endpoint === "city-hero") heroes.set(record.payload.location_id, record.payload);
      }
      return json({ ok: true, heroes: Array.from(heroes.values()) });
    }
    if (endpoint === "locations") {
      return json({ ok: true, states: marketDirectoryLocations });
    }

    if (endpoint === "storefront-media") {
      const url = new URL(req.url);
      const field = url.searchParams.get("field");
      const access = await readToken(url.searchParams.get("access"));
      const host = (await listStoreHosts()).find(host => !host.storefront_archived
        && text(host.business_name).toLowerCase() === text(url.searchParams.get("storefront")).toLowerCase());
      const privateAccess = host && permitsPrivateMedia(access, host);
      const publicAccess = host && isPubliclyVisible(host)
        && (!host.requires_age_verification || permitsRestrictedMedia(access, host));
      const mediaHost = privateAccess ? host : publicAccess ? {...host,storefront_content:publicStorefrontContent(host.storefront_content)} : null;
      let source = publicHostMediaSource(mediaHost, field);
      let version = source ? await sha256(source) : "";
      if (mediaHost && version !== url.searchParams.get("version") && storefrontReferencesMediaVersion(mediaHost, req.url)) {
        const records = iterateStoreJSONByPrefixes(marketDirectoryStore(), ["market_store_host_signup_", "market_storefront_status_"]);
        const recovered = await historicalGalleryMediaSource(mediaHost, req.url, records, sha256);
        if (recovered) { source = recovered; version = await sha256(source); }
      }
      const image = parseDataURL(source);
      if (!image || !allowedProductImageContentTypes.has(image.contentType)) return json({error:"Image not found."}, {status:404});
      if (version !== url.searchParams.get("version")) return json({error:"Image has changed. Refresh the storefront."}, {status:404});
      const headers = {"Content-Type":storefrontImageContentType(image.buffer, image.contentType), "ETag":`"${version}"`, "Cache-Control":"private, no-store",
        "Netlify-CDN-Cache-Control":"no-store", "Cache-Tag":"storefront-products"};
      if (req.headers.get("If-None-Match") === headers.ETag) return new Response(null, {status:304, headers});
      return new Response(image.buffer, {headers});
    }
    if (endpoint === "store-hosts") {
      const token = bearerToken(req);
      const identity = await readToken(token);
      if (token && !identity) {
        return json({ error: "Session expired. Sign in again to load storefront details." }, { status: 401, headers: { "Cache-Control": "no-store" } });
      }
      const hosts = await listVisibleStoreHostsForRequest(req);
      const projected = await Promise.all(hosts.map(host => privateMediaURLs(
        {...host, ...(host.key ? {listing_billing_blocked:isBillingBlocked(host)} : {}),
          gallery_photos:clientGalleryPhotos(host.gallery_photos, new URL(req.url).searchParams.get("gallery_mode") === "unified")}, req, host, identity)));
      return json(
        { ok: true, can_migrate_gallery: identity?.role === "admin" && identity?.review_only !== true, store_hosts: projected },
        { headers: { "Cache-Control": "no-store", "Netlify-CDN-Cache-Control": "no-store" } }
      );
    }

    if (endpoint === "storefront-analytics") {
      return json({ ok: true, storefront_analytics: await listStorefrontAnalytics(req) });
    }

    if (endpoint === "daily-watch") {
      const unauthorized = await requireDirectoryAdmin(req);
      if (unauthorized) return unauthorized;
      return json({ ok: true, daily_watch: await dailyWatchSummary() });
    }

    if (endpoint === "store-host-agreements") {
      return listStoreHostAgreements(req);
    }

    if (endpoint === "storefront-products") {
      return json(
        { ok: true, storefront_products: await listStorefrontProducts(req) },
        {
          headers: {
            "Cache-Control": "no-store",
            "Netlify-CDN-Cache-Control": "no-store"
          }
        }
      );
    }

    if (endpoint === "storefront-products-owned") {
      return listOwnedStorefrontProducts(req);
    }

    if (endpoint === "storefront-products-review") {
      return listProductsForReview(req);
    }

    if (endpoint === "storefront-orders") {
      return listStorefrontOrders(req);
    }

    if (endpoint === "storefront-reviews") {
      return listStorefrontReviews(req);
    }

    if (endpoint === "consumer-favorites") {
      return listConsumerFavorites(req);
    }

    if (endpoint === "merchant-contacts") {
      return listMerchantContacts(req);
    }

    if (endpoint === "consumer-profile") return consumerProfile(req);

    if (endpoint === "consumer-contacts") {
      return listConsumerContacts(req);
    }

    if (endpoint === "product-media") {
      const params = new URL(req.url).searchParams;
      const assetKey = params.get("asset") || "";
      const blob = assetKey ? await marketDirectoryMediaStore().getWithMetadata(assetKey, { type: "arrayBuffer" }) : null;
      if (!blob?.data) {
        return json({ error: "Media not found" }, { status: 404 });
      }

      const hosts = await listStoreHosts();
      const access = await readToken(params.get("access"));
      let allowed = false;
      if (assetKey.startsWith("product-images/")) {
        const host = hosts.find(host => text(host.business_name).toLowerCase() === text(blob.metadata?.storefrontName).toLowerCase());
        if (host && permitsPrivateMedia(access,host)) allowed = true;
        else if (host && isPubliclyVisible(host) && (!host.requires_age_verification || permitsRestrictedMedia(access, host))) {
          const records = selectLatestProductRecords(await readProductSnapshot(productRevisions), true);
          allowed = host.storefront_content?.productsEnabled !== false && records.some(record => {
            const product = productFromRecord(record, req);
            return product?.storefront_name === host.business_name && product.status === "listed"
              && referencesMedia(product, req, assetKey);
          });
        }
      } else {
        allowed = hosts.some(host => {
          if (permitsPrivateMedia(access,host)) return referencesMedia(host, req, assetKey);
          if (!isPubliclyVisible(host) || (host.requires_age_verification && !permitsRestrictedMedia(access,host))) return false;
          return referencesMedia(storefrontDisplayFields(host,{restricted:true}), req, assetKey);
        });
      }
      if (!allowed) return json({error:"Media not found"}, {status:404});
      return new Response(blob.data, {
        headers: {
          "Content-Type": blob.metadata?.contentType || "application/octet-stream",
          "Cache-Control": "private, no-store"
        }
      });
    }

    return json({ error: "Method not allowed" }, { status: 405 });
  }

  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, { status: 405 });
  }

  if (!allowedEndpoints.has(endpoint)) {
    return json({ error: "Unknown Market Directory endpoint" }, { status: 404 });
  }

  if (endpoint === "session-renew") return renewDirectorySession(req);

  const requestIdentity = await readToken(bearerToken(req));
  const authenticationEndpoints = ["admin-session", "consumer-session", "consumer-code-request", "consumer-code-verify", "store-host-session", "store-host-code-request", "store-host-code-verify"];
  if ((requestIdentity?.review_only === true || requestIdentity?.role === appReviewAdminRole) && !authenticationEndpoints.includes(endpoint)) {
    return json({ error: "Review access is read-only." }, { status: 403 });
  }
  const input = await readJSON(req);
  const payload = ["storefront-product", "storefront-status", "store-host-signup", "storefront-appearance", "storefront-gallery"].includes(endpoint)
    ? stripMediaAccess(input) : input;
  if (endpoint === "admin-security") {
    try {
      return await directoryAdminSecurity.action(payload, requestIdentity, _context?.ip);
    } catch (error) {
      const reasons = new Map([
        ["Admin code configuration unavailable.", "ADMIN_CODE_CONFIGURATION_UNAVAILABLE"],
        ["Admin state requires conditional storage.", "ADMIN_STATE_METADATA_UNAVAILABLE"]
      ]);
      const code = reasons.get(error?.message) || "ADMIN_SECURITY_UNAVAILABLE";
      console.error("Directory administrator security operation unavailable:", code);
      return json({ error: "Admin security is temporarily unavailable. Please try again.", code }, { status: 503 });
    }
  }
  if (endpoint === "restricted-storefront-access") return restrictedStorefrontAccess(req, payload);
  if (endpoint === "community-post") {
    const host = await currentOwnerHost(requestIdentity);
    if (!host || !isPubliclyVisible(host) || host.storefront_archived || host.requires_age_verification) return json({error:"An active, public, unrestricted storefront is required."},{status:403});
    const message = text(payload.message);
    const story = payload.kind === "story";
    if (!text(host.city) || !text(host.state)) return json({error:"Add a city and state to your storefront before publishing."},{status:400});
    if ((!message && !story) || message.length > 1200) return json({error:"Enter a post of up to 1,200 characters."},{status:400});
    if (contentViolation(message)) return json({error:"Remove abusive language before publishing."},{status:400});
    const place = await communityPlace(host.city, host.state);
    const id = makeId(`community-local/${place}/community_${story ? "story" : "post"}`);
    const photoID = text(payload.photoID);
    if (story && !photoID) return json({error:"Select a storefront photo for your story."},{status:400});
    if (photoID && !host.gallery_photos?.some(photo => photo.id === photoID)) return json({error:"Select a current storefront photo."},{status:400});
    const limit = await consumeCredentialAttempt(story ? "storefront-story" : "storefront-community-post", host.key,
      {limit:story ? 5 : 30, windowMs:storyLifetime});
    if (!limit.allowed) return json({error:"You reached today's publishing limit for this storefront."},
      {status:429, headers:{"Retry-After":String(limit.retryAfter)}});
    const store = marketDirectoryStore();
    const record = {id,business:host.business_name,city:text(host.city),state:text(host.state),message,photoID,created:new Date().toISOString()};
    await indexOwnerCommunityRecord(store, `community-owner/${await sha256(host.key)}/`, record);
    await store.setJSON(id, record);
    return json({ok:true});
  }
  if (endpoint === "community-edit") {
    const host = await currentOwnerHost(requestIdentity);
    const id = text(payload.id);
    const store = marketDirectoryStore();
    const current = await getModeratedContent(store, id, {metadata:true});
    const record = current?.data;
    const kind = communityKind(id);
    if (!host || !isPubliclyVisible(host) || host.requires_age_verification || record?.business !== host.business_name || kind === "review") {
      return json({error:"This post is not editable by this account."},{status:403});
    }
    if (record.status === "removed" || (kind === "story" && Date.parse(record.created) <= Date.now() - storyLifetime)) {
      return json({error:"This content is no longer available."},{status:409});
    }
    const message = text(payload.message);
    if ((!message && kind === "post") || message.length > 1200 || contentViolation(message)) {
      return json({error:"Enter an appropriate caption or post under 1,200 characters."},{status:400});
    }
    const result = await store.setJSON(id, {...record,message}, {onlyIfMatch:current.etag});
    if (result.modified === false) return json({error:"This post changed. Reload it before saving."},{status:409});
    return json({ok:true});
  }
  if (["community-remove", "community-report", "community-dismiss-report"].includes(endpoint)) {
    const id = text(payload.id);
    if (endpoint === "community-report") {
      const reason = text(payload.reason);
      if (!reason || reason.length > 500) return json({error:"Please enter a report reason under 500 characters."},{status:400});
      const limited = await credentialAttemptError("directory-report-network", _context?.ip || "unknown",
        {limit:10, windowMs:15*60_000});
      if (limited) return limited;
    }
    const store = marketDirectoryStore();
    const record = await getModeratedContent(store, id);
    if (!record) return json({error:"Content no longer exists."},{status:404});
    const reportID = `community_report_${await sha256(id)}`;
    const kind = communityKind(id);
    const business = record.business || normalizedStorefrontName(record.payload || {});
    if (endpoint === "community-report") {
      if (record.status === "removed" || !(await listStoreHosts()).some(h => h.business_name === business && isPubliclyVisible(h))) {
        return json({error:"Content is no longer public."},{status:404});
      }
      const reason = text(payload.reason);
      const existing = await store.getWithMetadata(reportID, {type:"json"});
      if (!existing || (existing.etag && existing.data?.resolved)) await store.setJSON(reportID, {id, business, kind, reason,
        message:record.message || text(record.payload?.body), photoID:text(record.photoID),
        createdAt:new Date().toISOString()}, existing ? {onlyIfMatch:existing.etag} : {onlyIfNew:true});
      return json({ok:true});
    }
    const host = requestIdentity?.role === "store-host" ? await currentOwnerHost(requestIdentity) : null;
    if (requestIdentity?.role !== "admin" && (endpoint !== "community-remove" || kind === "review" || host?.business_name !== business)) {
      return json({error:"This action is not available to this account."},{status:403});
    }
    if (endpoint === "community-remove") await store.setJSON(id, {...record, status:"removed", moderated:requestIdentity?.role === "admin"});
    const prior = await store.get(reportID, {type:"json"});
    if (prior) await store.setJSON(reportID, {...prior, resolved:true});
    return json({ok:true});
  }
  if (endpoint === "support-request") {
    delete payload.requester_email;
    delete payload.requester_role;
    delete payload.requester_storefront_key;
    if (!text(payload.name) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text(payload.email))
      || !text(payload.topic) || !text(payload.message) || text(payload.message).length > 10000) {
      return json({error:"Enter your name, valid email, topic, and a message under 10,000 characters."}, {status:400});
    }
    if (bearerToken(req)) {
      const identity = await supportIdentity(req);
      if (identity.error) return identity.error;
      payload.requester_email = identity.email;
      payload.requester_role = identity.role;
      if (identity.storefrontKey) payload.requester_storefront_key = identity.storefrontKey;
    }
  }
  if (endpoint === "sponsorship-request") {
    for (const key of ["business_name", "owner_name", "email", "category", "city", "state", "reason"]) {
      payload[key] = text(payload[key]);
      if (!payload[key] || payload[key].length > (key === "reason" ? 1000 : 254)) {
        return json({error:"Complete the required sponsorship fields."}, {status:400});
      }
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email)) return json({error:"Enter a valid email address."}, {status:400});
    delete payload.attachment_names;
  }
  if (endpoint === "storefront-gallery") return updateStorefrontGallery(req, payload);
  if (endpoint === "storefront-appearance") return updateStorefrontAppearance(req, payload);

  if (endpoint === "store-host-session") {
    return createStoreHostSession(payload);
  }

  if (endpoint === "consumer-session") {
    try {
      return await createConsumerSession(payload);
    } catch (error) {
      console.error("Consumer session failed.", {
        message: error?.message || String(error),
        stack: error?.stack || ""
      });
      return json({ error: "Consumer sign in is temporarily unavailable." }, { status: 503 });
    }
  }

  if (endpoint === "consumer-refresh") return consumerDevices.refresh(payload);
  if (endpoint === "consumer-logout") return consumerDevices.logout(payload);
  if (endpoint === "consumer-code-request" || endpoint === "consumer-code-verify") {
    try {
      return await consumerCodes[endpoint==="consumer-code-request" ? "request" : "verify"](payload,_context?.ip);
    } catch {
      console.error("Customer email sign-in is temporarily unavailable.");
      return json({error:"Customer sign-in is temporarily unavailable. Please try again."},{status:503,headers:{"Cache-Control":"no-store"}});
    }
  }
  if (endpoint === "consumer-recovery-request" || endpoint === "consumer-password-reset") {
    const recovery = createConsumerRecovery({store:marketDirectoryStore(), accountForEmail:consumerSignupForEmail,
      hash:sha256, credential:createPasswordCredential, passwordError:passwordPolicyError, send:sendEmail});
    return endpoint === "consumer-recovery-request" ? recovery.request(payload) : recovery.reset(payload);
  }
  if (endpoint === "consumer-profile") return consumerProfile(req, payload);

  if (endpoint === "consumer-delete-account") {
    return deleteConsumerAccount(req, payload);
  }

  if (endpoint === "store-host-code-request") {
    return createStoreHostCodeRequest(payload, _context?.requestId);
  }

  if (endpoint === "store-host-code-verify") {
    return createStoreHostCodeVerify(payload);
  }

  if (endpoint === "store-host-agreement-accept") {
    return createStoreHostAgreementAccept(req, payload);
  }

  if (endpoint === "admin-session") {
    return createAdminSession(payload);
  }

  if (adminWriteEndpoints.has(endpoint)) {
    const unauthorized = await requireDirectoryAdmin(req, { write: true });
    if (unauthorized) return unauthorized;
  }

  if (endpoint === "storefront-gallery-migrate") {
    const hosts = await loadStoreHostsFromHistory({includeScheduled:true});
    const batch = payload.all_storefronts === true;
    const selected = batch ? hosts.filter(host => !host.storefront_archived) : hosts.filter(host => text(host.business_name).toLowerCase() === text(payload.business_name).toLowerCase());
    if (!selected.length) return json({error:"Storefront not found."}, {status:404});
    const fronts = {};
    for (const host of selected) {
      const supplied = batch ? payload.legacy_images?.[host.business_name] : payload.legacy_images;
      const legacyFront = text(supplied?.front || (batch ? payload.legacy_front_images?.[host.business_name] : payload.legacy_front_image));
      const fallbacks = {storefront:text(supplied?.storefront),logo:text(supplied?.logo)};
      for (const image of Object.values(fallbacks).filter(Boolean)) {
        const prepared = await prepareLocationPhotos({storefront:image}, {}, host.business_name, req.url, sha256);
        if (prepared.error) return json({error:prepared.error}, {status:400});
      }
      fronts[host.business_name + ':fallbacks'] = fallbacks;
      if (legacyFront && !host.gallery_locations_migrated) {
        const prepared = await prepareLocationPhotos({front:legacyFront}, {}, host.business_name, req.url, sha256);
        if (prepared.error) return json({error:prepared.error}, {status:400});
      }
      fronts[host.business_name] = legacyFront;
    }
    const migrate = async host => {
      if (host.gallery_locations_version >= 2) return {ok:true, already_migrated:true, imported:0, count:(host.gallery_photos || []).length};
      const imports = galleryLocationImports(host, fronts[host.business_name], fronts[host.business_name + ":fallbacks"]);
      await Promise.all(imports.map(async photo => {
        const match = /^data:image\/(jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(photo.image);
        if (!match) return;
        const bytes = Buffer.from(match[2], "base64");
        const digest = Buffer.from(await crypto.subtle.digest("SHA-256", bytes)).toString("hex");
        const asset = "gallery-" + digest;
        await marketDirectoryMediaStore().set(asset, bytes, {metadata:{contentType:"image/"+match[1]}});
        photo.image = new URL("/api/market-directory/product-media?asset="+asset, req.url).href;
      }));
      const id = makeId("market_storefront_status");
      await marketDirectoryStore().setJSON(id, {id, endpoint:"storefront-status", type:"market-directory", title:"Consolidate business gallery", status:"new", createdAt:new Date().toISOString(), payload:{business_name:host.business_name, gallery_photo_imports:imports, gallery_locations_migrated:true, gallery_locations_version:2}});
      return {ok:true, imported:imports.length, count:applyGalleryImports(host,imports).gallery_photos.length};
    };
    const results = [];
    for (let offset=0;offset<selected.length;offset+=3) results.push(...await Promise.all(selected.slice(offset,offset+3).map(migrate)));
    return json(batch ? {ok:true, businesses:results.length, imported:results.reduce((sum,r)=>sum+r.imported,0)} : results[0]);
  }

  if (["storefront-status", "store-host-signup"].includes(endpoint)) {
    if (hasOwn(payload, "preferred_contact_method") && !["", "Call", "Text", "Email", "Website"].includes(text(payload.preferred_contact_method))) return json({error:"Choose a valid preferred contact method."}, {status:400});
    if (text(payload.public_contact_email) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text(payload.public_contact_email))) return json({error:"Enter a valid public contact email or leave it blank."}, {status:400});
  }
  let previousStorefront;
  if (["storefront-status","store-host-signup"].includes(endpoint)) {
    delete payload.directory_id;
    delete payload.sponsorship_test_only;
    delete payload.owner_consent_required;
    delete payload.owner_content_consent;
  }
  if (endpoint === "storefront-status") {
    if (!text(payload.business_name)) return json({error:"A business name is required."}, {status:400});
    // A private identity is not part of a routine status or content update.
    const hosts = await loadStoreHostsFromHistory({includeScheduled:true});
    previousStorefront = hosts.find(host => host.key === storefrontKey(payload));
    const invalidIdentity = normalizeOwnerIdentityPatch(payload, previousStorefront);
    if (invalidIdentity) return json({error:invalidIdentity.error}, {status:invalidIdentity.status});
    if (hasOwn(payload, "email") && hosts.some(host => host.key !== storefrontKey(payload) &&
      host.email === payload.email && !host.storefront_archived && host.status !== "Scheduled for Deletion")) {
      return json({error:"This owner email is already linked to another storefront."}, {status:409});
    }
  }
  if (["storefront-status", "store-host-signup", "storefront-enrollment"].includes(endpoint) && hasOwn(payload, "location_photos")) {
    if (endpoint !== "storefront-status") return json({error: "An administrator can add location photos after enrollment."}, {status: 400});
    const prepared = await prepareLocationPhotos(payload.location_photos, previousStorefront?.location_photos, text(payload.business_name), req.url, sha256);
    if (prepared.error) return json({error: prepared.error}, {status: 400});
    payload.location_photos = prepared.photos;
  }
  if (["storefront-status", "store-host-signup", "storefront-enrollment"].includes(endpoint) && hasOwn(payload, "storefront_content")) {
    const error = validateStorefrontContent(payload.storefront_content);
    if (error) return json({ error }, { status: 400 });
    const originalContent = payload.storefront_content;
    payload.storefront_content = normalizeStorefrontContent(originalContent);
    for (const key of ["galleryEnabled", "servicesLabel", "servicesHeading", "translations", "servicesEnabled", "serviceCatalog"]) {
      if (!hasOwn(originalContent, key)) delete payload.storefront_content[key];
    }
  }
  if (endpoint === "storefront-status") {
    const invalidReview = await updateOnboardingReview(payload, previousStorefront);
    if (invalidReview) return json({error:invalidReview.error}, {status:invalidReview.status});
    if (!previousStorefront && sponsorshipEnabled()) {
      if (await sponsorships.reserved(payload.email)) return json({error:"That owner has a pending sponsorship invitation."},{status:409});
      Object.assign(payload,{owner_consent_required:true,status:"Frozen",onboarding_stage:"quality_control"});
    }
  }

  if (endpoint === "storefront-archive" || endpoint === "storefront-restore") {
    const store = marketDirectoryStore();
    const id = text(payload.id);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return json({error:"A valid archive ID is required."}, {status:400});
    const key = `market_storefront_archive_${id}`;
    const archive = await store.get(key, {type:"json"});
    const hosts = await loadStoreHostsFromHistory({includeScheduled:true});
    const name = endpoint === "storefront-restore" ? archive?.payload?.businessName : text(payload.business_name);
    const host = hosts.find(host => text(host.business_name).toLowerCase() === text(name).toLowerCase());
    if (!host) return json({error:"Storefront not found."}, {status:404});
    const now = new Date().toISOString();
    if (endpoint === "storefront-restore") {
      if (!archive) return json({error:"Archive not found."}, {status:404});
      if (archive.restored_at) return json({ok:true});
      if (text(host.email).toLowerCase() !== text(archive.payload.email).toLowerCase()) return json({error:"Ownership changed. Review the account before restoring it."}, {status:409});
      await store.setJSON(makeId("market_storefront_status"), {endpoint:"storefront-status",createdAt:now,payload:{business_name:host.business_name,email:host.email,status:"Frozen",storefront_archived:false,updated_at:now}});
      await store.setJSON(key,{...archive,restored_at:now});
      return json({ok:true});
    }
    if (archive && archive.payload.businessName !== host.business_name) return json({error:"Archive ID belongs to another business."}, {status:409});
    if (host.status !== "Scheduled for Deletion") return json({error:"Schedule the storefront for deletion before archiving it."}, {status:409});
    const seconds = value => Number.isFinite(Date.parse(value)) ? Date.parse(value)/1000 : null;
    const record = {id:key,endpoint:"storefront-archive",createdAt:now,payload:{id,businessName:host.business_name,ownerName:text(host.owner_name),email:text(host.email),
      categoryName:text(host.category_name),location:[host.city,host.state].filter(Boolean).join(", "),lastPurchaseNote:text(host.last_purchase_note),
      lastPurchasedProductID:text(host.last_purchased_product_id),lastVerifiedTransactionID:text(host.last_verified_transaction_id),lastVerifiedPurchaseAt:seconds(host.last_verified_purchase_at),
      accountCreatedAt:seconds(host.created_at)||Date.now()/1000,deletedAt:Date.now()/1000,archiveTag:"Archived storefront",deletionCause:text(payload.reason)||"Archived by an administrator"}};
    if (!archive) await store.setJSON(key,record);
    await store.setJSON(makeId("market_storefront_status"), {endpoint:"storefront-status",createdAt:now,payload:{business_name:host.business_name,email:host.email,status:"Scheduled for Deletion",storefront_archived:true,updated_at:now}});
    return json({ok:true,id});
  }
  if (endpoint === "admin-request-status") {
    if (!["pending", "in_progress", "resolved", "rejected"].includes(payload.status)) return json({ error: "Invalid request status." }, { status: 400 });
    const store = marketDirectoryStore();
    const id = text(payload.id);
    const record = id ? await store.get(id, { type: "json" }) : null;
    if (!record || !["support-request", "sponsorship-request", "host-access-request"].includes(record.endpoint)) return json({ error: "Request not found." }, { status: 404 });
    if (hasOwn(payload, "outcome")) {
      if (text(payload.outcome).length > 5000) return json({error:"Keep the update under 5,000 characters."}, {status:400});
      record.outcome = text(payload.outcome);
    }
    record.status = payload.status;
    record.updatedAt = new Date().toISOString();
    await store.setJSON(id, record);
    return json({ ok: true });
  }
  if (endpoint === "business-invite") {
    const to = text(payload.email).toLowerCase();
    const business = text(payload.business_name);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) || !business || business.length > 200) return json({ error: "Enter a business name and valid email." }, { status: 400 });
    const result = await sendEmail({ to, subject: "You're invited to The Business Directory", text: `Hello ${text(payload.name) || "there"},\n\nYou're invited to list ${business} in The Business Directory. Open The Business Directory app and choose Sign In to create your account. Contact the directory administrator to complete your business enrollment.\n\nThe Business Directory` });
    if (!result?.sent) return json({ error: "Invitation email could not be sent. Please try again." }, { status: 503 });
    const record = { id: makeId("business-invite"), endpoint, createdAt: new Date().toISOString(), status: "sent", payload: { email: to, business_name: business } };
    await marketDirectoryStore().setJSON(record.id, record);
    return json({ ok: true });
  }
  if (endpoint === "marketplace-promotion") {
    const message = text(payload.message);
    if (message.length > 2000 || (bool(payload.is_active) && !message)) return json({ error: "Enter a promotion message under 2,000 characters." }, { status: 400 });
    const record = { id: makeId("marketplace-promotion"), endpoint, createdAt: new Date().toISOString(), payload: { message, is_active: bool(payload.is_active) } };
    await marketDirectoryStore().setJSON(record.id, record);
    return json({ ok: true });
  }

  if (endpoint === "city-hero") {
    const state = marketDirectoryLocations.find((entry) => entry.state_code === text(payload.state).toUpperCase());
    const hosts = await listStoreHosts();
    const city = state && (state.cities.find((entry) => entry.city.toLowerCase() === text(payload.city).toLowerCase())?.city
      || hosts.find((host) => text(host.city).toLowerCase() === text(payload.city).toLowerCase()
        && [state.state_code.toLowerCase(), state.state_name.toLowerCase()].includes(text(host.state).toLowerCase()))?.city);
    const match = /^data:image\/(jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(text(payload.image));
    if (!city || !match || Buffer.from(match[2], "base64").length > maxProductImageBytes) {
      return json({ error: "Choose a valid city, state, and JPEG or PNG under 5 MB." }, { status: 400 });
    }
    const record = {
      id: makeId("city-hero"), endpoint, createdAt: new Date().toISOString(),
      payload: { location_id: `${city.toLowerCase()}|${state.state_code.toLowerCase()}`, city, state: state.state_code, image: payload.image }
    };
    await marketDirectoryStore().setJSON(record.id, record);
    return json({ ok: true });
  }

  if (consumerWriteEndpoints.has(endpoint)) {
    const authorization = await authorizeConsumer(req, payload.consumer_email);
    if (authorization.error) return authorization.error;
    payload.consumer_email = authorization.email;
  }

  if (endpoint === "storefront-review" || endpoint === "storefront-upvote") {
    const host = (await listStoreHosts()).find(host => isPubliclyVisible(host) && text(host.business_name).toLowerCase() === normalizedStorefrontName(payload).toLowerCase());
    if (!host) return json({error:"This storefront is no longer publicly available."}, {status:404});
    payload.storefront_name = host.business_name;
    if (endpoint === "storefront-upvote") {
      if (typeof payload.upvoted !== "boolean") return json({error:"Choose whether to vote for this storefront."}, {status:400});
      // Old apps still treat votes as favorites. Only the split-list client starts the migration.
      if (payload.separate_saved === true) await savedBusinesses.list(payload.consumer_email);
      delete payload.separate_saved;
    }
    if (endpoint === "storefront-review") {
      const rating = Number(payload.rating);
      if (!Number.isInteger(rating) || rating < 1 || rating > 5 || !text(payload.body) || text(payload.body).length > 3000) return json({error:"Choose 1–5 stars and write a review under 3,000 characters."}, {status:400});
      if (contentViolation(payload.body)) return json({error:"Remove abusive language before submitting your review."}, {status:400});
      const reviewID = storefrontReviewID(host.business_name, payload.consumer_email);
      const previousReview = await marketDirectoryStore().get(reviewID, {type:"json"});
      if (previousReview?.moderated) return json({error:"This review was removed by moderation. Contact support to discuss it."},{status:409});
      const account = await consumerSignupForEmail(payload.consumer_email);
      const first = text(account?.payload?.first_name);
      const initial = [...text(account?.payload?.last_name)][0];
      payload.reviewer_name = first ? first + (initial ? ` ${initial}.` : "") : "A Customer";
      payload.rating = rating;
      payload.body = text(payload.body);
      const permitted = new Set(["Communicative", "Timely response", "Polite", "Item as described"]);
      payload.badges = bool(payload.purchased) && Array.isArray(payload.badges) ? [...new Set(payload.badges.map(text).filter(badge => permitted.has(badge)))] : [];
    }
  }

  if (endpoint === "storefront-order") {
    const existing = await existingStorefrontOrder(payload.order_id);
    if (existing) {
      if (existing.consumer_email.toLowerCase() !== text(payload.consumer_email).toLowerCase()
          || existing.storefront_name.toLowerCase() !== normalizedStorefrontName(payload).toLowerCase()) {
        return json({ error: "This order belongs to another account or storefront." }, { status: 403 });
      }
      return json({ ok: true, id: existing.order_id, duplicate: true });
    }
    if (!["new", "submitted", "requested"].includes(text(payload.status))) payload.status = "new";
    payload.updated_at = new Date().toISOString();
  }

  if (endpoint === "sponsorship-code-validate") {
    return validateSponsorshipEnrollmentCode(payload);
  }

  if (endpoint === "storefront-enrollment-email") {
    return createStorefrontEnrollmentEmail(payload);
  }

  if (endpoint === "stripe-connection-token") {
    return createStripeConnectionToken();
  }

  if (endpoint === "stripe-terminal-location") {
    return createStripeTerminalLocation();
  }

  if (endpoint === "stripe-start-subscription") {
    return createStripeStartSubscription(payload);
  }

  if (endpoint === "storefront-product") {
    const unauthorized = await authorizeStorefrontProduct(req, payload);
    if (unauthorized) return unauthorized;
    const invalidProduct = validateStorefrontProductPayload(payload);
    if (invalidProduct) return invalidProduct;
    const previous = selectLatestProductRecords(await productRevisions()).find(record =>
      (text(record.payload?.product_id) || record.id) === text(payload.product_id)
      && normalizedStorefrontName(record.payload || {}).toLowerCase() === normalizedStorefrontName(payload).toLowerCase());
    Object.assign(payload, preserveProductMedia(payload, previous?.payload));
    payload.updated_at = new Date().toISOString();
    const photoSetError = await storeProductPhotoSet(req, payload);
    if (photoSetError) return photoSetError;
    const imageError = await storeProductImage(req, payload);
    if (imageError) return imageError;
  }

  if (endpoint === "storefront-product-decision") {
    const previous = selectLatestProductRecords(await productRevisions()).find(record =>
      (text(record.payload?.product_id) || record.id) === text(payload.product_id)
      && normalizedStorefrontName(record.payload || {}).toLowerCase() === normalizedStorefrontName(payload).toLowerCase());
    if (!previous || previous.payload.status !== "pending_review"
      || previous.id !== text(payload.expected_revision_id)) {
      return json({error:"This submission changed. Refresh the review queue before deciding."}, {status:409});
    }
    const approved = payload.decision === "approve";
    const note = text(payload.note);
    if ((!approved && payload.decision !== "reject") || (!approved && !note) || note.length > 1000) {
      return json({error:"Choose a decision and include a reason for rejection."}, {status:400});
    }
    const now = new Date().toISOString();
    const record = {id:`market_storefront_product_decision_${await sha256(previous.id)}`, endpoint:"storefront-product", createdAt:now, status:"new",
      reviewedRevision:{id:previous.id, at:text(previous.payload.updated_at) || previous.createdAt},
      payload:{...previous.payload, product_id:text(previous.payload.product_id) || previous.id,
        status:approved ? "listed" : "rejected", review_note:note, reviewed_by:"Directory administrator", reviewed_at:now, updated_at:now}};
    const result = await marketDirectoryStore().setJSON(record.id, record, {onlyIfNew:true});
    if (result.modified === false) return json({error:"This revision already has a review decision."}, {status:409});
    return json({ok:true});
  }

  if (endpoint === "merchant-contact") {
    const unauthorized = await authorizeMerchantContact(req, payload);
    if (unauthorized) return unauthorized;
    payload.updated_at = new Date().toISOString();
  }

  if (endpoint === "storefront-order-update") {
    const unauthorized = await authorizeMerchantContact(req, payload);
    if (unauthorized) return unauthorized;
    const existing = await existingStorefrontOrder(payload.order_id);
    if (!existing) return json({ error: "Order not found." }, { status: 404 });
    if (requestIdentity?.role !== "admin" && (existing.storefront_name.toLowerCase() !== normalizedStorefrontName(payload).toLowerCase()
        || (text(payload.consumer_email) && text(payload.consumer_email).toLowerCase() !== existing.consumer_email.toLowerCase()))) {
      return json({ error: "This order does not belong to the signed-in storefront." }, { status: 403 });
    }
    if (requestIdentity?.role !== "admin") payload.consumer_email = existing.consumer_email;
    payload.updated_at = new Date().toISOString();
  }

  if (endpoint === "billing-receipt") {
    const unauthorized = await authorizeBillingReceipt(req, payload);
    if (unauthorized) return unauthorized;

    const existingReceipt = await existingBillingReceiptForTransaction(payload.transaction_id);
    if (existingReceipt) {
      return json({ ok: true, id: existingReceipt.id, duplicate: true });
    }
  }

  if (endpoint === "store-host-signup") {
    if (sponsorshipEnabled()) return json({error:"Use the current Business Directory app to enroll or claim your sponsored listing."},{status:409});
    if (!text(payload.email) || !String(payload.password || "")) {
      return json({ error: "Email and password are required." }, { status: 400 });
    }
    if (await storeHostForEmail(payload.email)) {
      return json({ error: "An account already exists for this email." }, { status: 409 });
    }
    if (!text(payload.business_name) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text(payload.email))) return json({ error: "A business name and valid email are required." }, { status: 400 });
    const managed = await listStoreHosts({ fresh: true });
    if (managed.some(host => storefrontKey(host) === storefrontKey(payload) || text(host.email).toLowerCase() === text(payload.email).toLowerCase())) {
      return json({ error: "This business or owner email is already managed. Use the owner sign-in code or contact support." }, { status: 409 });
    }
    const ownerName = text(payload.owner_name) || text(payload.full_name);
    if (!ownerName) return json({error:"The owner's name is required."}, {status:400});
    payload.owner_name = ownerName;
    const passwordError = passwordPolicyError(payload.password);
    if (passwordError) return json({ error: passwordError }, { status: 400 });
    if (requestIdentity?.role !== "admin") {
      const allowed = ["business_name", "owner_name", "full_name", "email", "password", "phone", "website", "hours", "business_summary", "about_story", "category_name", "subcategory_name", "city", "state", "county_name", "street_address", "address_line_2", "postal_code", "has_physical_location"];
      for (const key of Object.keys(payload)) if (!allowed.includes(key)) delete payload[key];
      payload.status = "Non-Public";
      payload.can_request_edits = true;
    }
    Object.assign(payload, await createPasswordCredential(payload.email, payload.password));
    delete payload.password;
  }

  if (endpoint === "consumer-signup") {
    if (!text(payload.email) || !String(payload.password || "")) {
      return json({ error: "Email and password are required." }, { status: 400 });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text(payload.email))) return json({ error: "Enter a valid email address." }, { status: 400 });
    const profile = validatedConsumerProfile(payload, payload.email);
    if (profile.error) return json({ error: profile.error }, { status: 400 });
    payload.email = text(payload.email).toLowerCase();
    Object.assign(payload, profile.fields);
    if (await consumerSignupForEmail(payload.email)) {
      return json({ error: "An account already exists for this email." }, { status: 409 });
    }
    const passwordError = passwordPolicyError(payload.password);
    if (passwordError) return json({ error: passwordError }, { status: 400 });
    Object.assign(payload, await createPasswordCredential(payload.email, payload.password));
    payload.credential_version = crypto.randomUUID();
    delete payload.password;
  }

  const now = new Date().toISOString();
  const record = {
    id: benRecordID || (endpoint === "consumer-signup" ? `market_consumer_signup_${await sha256(text(payload.email).toLowerCase())}`
      : endpoint === "storefront-review" ? storefrontReviewID(normalizedStorefrontName(payload), payload.consumer_email)
      : makeId(`market_${endpoint.replaceAll("-", "_")}`)),
    type: "market-directory",
    endpoint,
    title: titleFor(endpoint, payload),
    status: "new",
    createdAt: now,
    payload
  };

  const writeResult = await marketDirectoryStore().setJSON(record.id, record, endpoint === "consumer-signup" ? { onlyIfNew: true } : undefined);
  if (writeResult?.modified === false) return json({ error: "An account already exists for this email." }, { status: 409 });

  if (endpoint === "storefront-product" || endpoint === "storefront-status") {
    try {
      await purgeCache({ tags: ["storefront-products"] });
    } catch (error) {
      console.log("Storefront product cache purge failed.", {
        endpoint,
        error: error?.message || String(error)
      });
    }
  }

  if (["support-request", "host-access-request", "store-host-signup", "sponsorship-request", "storefront-review", "storefront-order", "billing-receipt"].includes(endpoint)) {
    await sendOperationalEmail(adminMarketDirectoryEmail(record));
  }

  return json({ ok: true, id: record.id });
};

export const config = {
  path: "/api/market-directory/:endpoint"
};
