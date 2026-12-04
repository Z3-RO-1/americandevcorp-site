import { getStore } from "@netlify/blobs";
import {
  createHash,
  createHmac,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { createCredentialAttemptLimiter } from "./credential-attempt-limiter.mjs";

// Dedicated v2 namespace: immutable older deployments do not know this store.
export const intakeStore = () =>
  getStore({ name: "ios-intake-private-v2", consistency: "strong" });
export const intakeAdminEmail = "gilbert.aguirre.office@gmail.com";
export const hash = (value) =>
  createHash("sha256").update(String(value)).digest("hex");
export const newCode = () => String(randomInt(100000, 1000000));
export const newID = (prefix) => `${prefix}_${randomUUID()}`;
export const validID = (value) =>
  typeof value === "string" &&
  /^(req|app|login|session)_[a-f0-9-]{36,64}$/.test(value);
export const emailValue = (value) =>
  String(value || "")
    .trim()
    .toLowerCase();
export const validEmail = (value) =>
  typeof value === "string" &&
  value.length <= 254 &&
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
export const requestFields = [
  "Full Name",
  "Email",
  "Phone",
  "Company or Organization",
  "Preferred Contact Method",
  "City State Region",
  "App Name or Working Title",
  "App Category",
  "Target Audience",
  "App Purpose",
  "Project Stage",
  "Current Platform",
  "Apple Developer Account Status",
  "App Store Connect Status",
  "Prepared Items",
  "Help Needed",
  "Desired Submission Timeline",
  "Budget Readiness",
  "Additional Notes",
];
export const applicationFields = [
  "Full Name",
  "Email",
  "Phone",
  "App Name or Working Title",
  "Full Application Name",
  "Version Number",
  "Subtitle",
  "Primary Language",
  "Category",
  "Bundle ID",
  "SKU",
  "Copyright",
  "Promotional Text",
  "Description",
  "Keywords",
  "Support URL",
  "Marketing URL",
  "Build Upload Notes",
  "Screenshot and Asset Links",
  "Sign In Required",
  "Review Access Method",
  "Review Access Ready",
  "Review Instructions",
  "Age Rating Notes",
  "Encryption Notes",
  "Release Preference",
  "Earliest Release Date Time",
];
const secretKey = (key) =>
  /password|passwd|credential|secret|token|private.?key|recovery.?code|review.?username|review.?login/i.test(
    key,
  );
// Defense in depth for obvious pasted secrets; arbitrary prose cannot be reliably classified.
const pastedSecret = (value) =>
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\b(?:sk-proj-|sk_live_|ghp_)[A-Za-z0-9_-]{12,}|\b(?:password|passwd|contrase(?:ñ|n)a|verification code|2fa code)\s*[:=]\s*\S{3,}|https?:\/\/[^\s/]+:[^\s/]+@/i.test(
    value,
  );
export function fieldsError(fields, allowed) {
  if (!fields || typeof fields !== "object" || Array.isArray(fields))
    return "Use the supported intake fields.";
  for (const [key, value] of Object.entries(fields)) {
    if (secretKey(key))
      return "Do not submit passwords, login credentials, verification codes or secret links. Enter demo credentials directly in App Store Connect.";
    if (!allowed.includes(key))
      return "This form is out of date or contains unsupported fields. Reload it before submitting.";
    if (
      typeof value !== "string" ||
      value.length > (key === "Description" ? 10000 : 4000)
    )
      return "One or more fields exceed the supported length or format.";
    if (pastedSecret(value))
      return "Remove passwords, verification codes, private keys or secret links before submitting.";
  }
  return "";
}
export function safeFields(fields, allowed) {
  const output = {};
  for (const key of allowed)
    if (
      typeof fields?.[key] === "string" &&
      !pastedSecret(fields[key]) &&
      fields[key].trim()
    )
      output[key] = fields[key]
        .trim()
        .slice(0, key === "Description" ? 10000 : 4000);
  if (output.Email) output.Email = emailValue(output.Email);
  return output;
}
export function privateJSON(data, init = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      Pragma: "no-cache",
      "X-Content-Type-Options": "nosniff",
      ...init.headers,
    },
  });
}
export class IntakeError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export function requireMethod(req, method) {
  if (req.method !== method) throw new IntakeError(405, "Method not allowed.");
}
export function sameOrigin(req) {
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(req.url).origin)
    throw new IntakeError(
      403,
      "Open this form on the American Dev Corp website.",
    );
  if (req.headers.get("sec-fetch-site") === "cross-site")
    throw new IntakeError(
      403,
      "Open this form on the American Dev Corp website.",
    );
}
export async function readBody(req, maxBytes = 48000) {
  if (
    !req.headers
      .get("content-type")
      ?.toLowerCase()
      .startsWith("application/json")
  )
    throw new IntakeError(415, "Send this form as JSON.");
  if (Number(req.headers.get("content-length") || 0) > maxBytes)
    throw new IntakeError(413, "This form is too large.");
  const reader = req.body?.getReader();
  if (!reader) throw new IntakeError(400, "Enter the form details.");
  let bytes = 0;
  const parts = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        throw new IntakeError(413, "This form is too large.");
      }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(parts).toString("utf8"));
  } catch {
    throw new IntakeError(400, "Enter valid form details.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw new IntakeError(400, "Enter valid form details.");
  return body;
}
export function secureHandler(fn) {
  return async (req, context = {}) => {
    try {
      return await fn(req, context);
    } catch (error) {
      if (error instanceof IntakeError)
        return privateJSON({ error: error.message }, { status: error.status });
      console.error("Private intake operation unavailable.");
      return privateJSON(
        {
          error: "The intake service is temporarily unavailable. Please retry.",
        },
        { status: 503 },
      );
    }
  };
}
function secret() {
  const value =
    Netlify.env.get("ADMIN_SESSION_SECRET") ||
    Netlify.env.get("ADMIN_PASSWORD");
  if (!value) throw new Error("Intake signing unavailable");
  return value;
}
export const keyedHash = (value) =>
  createHmac("sha256", secret()).update(`ios-intake/v2:${value}`).digest("hex");
export const codeDigest = (id, email, generation, code) =>
  keyedHash(`code:${id}:${email}:${generation}:${code}`);
export function equal(a, b) {
  const x = Buffer.from(String(a || "")),
    y = Buffer.from(String(b || ""));
  return x.length === y.length && timingSafeEqual(x, y);
}
export function scopedToken(purpose, claims, lifetimeMs) {
  const payload = Buffer.from(
    JSON.stringify({
      ...claims,
      purpose,
      aud: "ios-intake-v2",
      exp: Date.now() + lifetimeMs,
    }),
  ).toString("base64url");
  return `${payload}.${keyedHash("token:" + payload)}`;
}
export function readScopedToken(token, purpose) {
  if (typeof token !== "string" || token.length > 4096) return null;
  const [payload, signature, ...extra] = token.split(".");
  if (
    extra.length ||
    !payload ||
    !signature ||
    !equal(signature, keyedHash("token:" + payload))
  )
    return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
    return claims.aud === "ios-intake-v2" &&
      claims.purpose === purpose &&
      Number.isFinite(claims.exp) &&
      claims.exp > Date.now()
      ? claims
      : null;
  } catch {
    return null;
  }
}
export function cookie(req, name) {
  return (
    (req.headers.get("cookie") || "")
      .split(";")
      .map((x) => x.trim())
      .find((x) => x.startsWith(name + "="))
      ?.slice(name.length + 1) || ""
  );
}
export function authCookie(name, value, maxAge) {
  return `${name}=${value}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAge}`;
}
export function intakeAdmin(req) {
  const claims = readScopedToken(cookie(req, "adc_intake"), "intake-admin");
  if (
    !claims ||
    claims.email !== intakeAdminEmail ||
    !claims.scopes?.includes("intake:read")
  )
    throw new IntakeError(
      401,
      "Sign in to the intake inbox and verify your email.",
    );
  return claims;
}
export function assignedAdmin(req, record, scope = "intake:read") {
  const admin = intakeAdmin(req);
  if (!admin.scopes.includes(scope) || record.assignedTo !== admin.email)
    throw new IntakeError(403, "This intake is not assigned to your account.");
  return admin;
}
export async function limit(
  req,
  context,
  kind,
  account,
  { limit: maximum = 12, windowMs = 15 * 60 * 1000 } = {},
) {
  const consume = createCredentialAttemptLimiter({
    store: intakeStore,
    hash: keyedHash,
  });
  // Only the platform context supplies the IP; forwarded headers are not trusted.
  const ip = context.ip || "unavailable";
  for (const [bucket, identity, n] of [
    [kind, account, maximum],
    [kind + "-ip", ip, maximum * 5],
  ]) {
    const result = await consume(bucket, identity, { limit: n, windowMs });
    if (!result.allowed)
      throw new IntakeError(429, "Too many attempts. Please try again later.");
  }
}
export async function readRequest(id) {
  if (!validID(id) || !id.startsWith("req_"))
    throw new IntakeError(
      401,
      "That approval is not available. Request a new approval email.",
    );
  const entry = await intakeStore().getWithMetadata("requests/" + id, {
    type: "json",
  });
  if (!entry?.data)
    throw new IntakeError(
      401,
      "That approval is not available. Request a new approval email.",
    );
  if (!entry.etag) throw new Error("Intake requires conditional storage");
  return entry;
}
export async function saveRequest(id, data, etag) {
  return (
    await intakeStore().setJSON("requests/" + id, data, { onlyIfMatch: etag })
  ).modified;
}
export function publicRecord(record, type) {
  const application = type === "applications" ? record.application : null;
  return {
    id: application?.id || record.id,
    requestId: record.id,
    type: application ? "application" : "request",
    status: record.status,
    createdAt: application?.createdAt || record.createdAt,
    appName: application?.fields?.["Full Application Name"] || record.appName,
    requesterEmail: record.requesterEmail,
    fields: safeFields(
      application?.fields || record.fields,
      application ? applicationFields : requestFields,
    ),
    notificationStatus:
      record.notifications?.[application ? "application" : "request"]?.status ||
      "pending",
    notificationKind: application ? "application" : "request",
    approvalDelivery: record.approvalDelivery || "",
    approvalExpiresAt: record.challenge?.expiresAt || null,
  };
}
export async function updateRequest(id, change) {
  for (let attempt = 0; attempt < 12; attempt++) {
    const entry = await readRequest(id);
    const next = await change(entry.data);
    if (!next) return entry.data;
    if (await saveRequest(id, next, entry.etag)) return next;
  }
  throw new IntakeError(409, "This intake changed. Refresh and try again.");
}
