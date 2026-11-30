import { json } from "./json.mjs";

const encoder = new TextEncoder();

function env(name) {
  return Netlify.env.get(name);
}

function base64url(buffer) {
  return Buffer.from(buffer)
    .toString("base64")
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

function base64urlDecode(value) {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  return Buffer.from(normalized, "base64");
}

async function signature(payload) {
  const secret = env("ADMIN_SESSION_SECRET") || env("ADMIN_PASSWORD");
  if (!secret) {
    return null;
  }
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
  const signed = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return base64url(signed);
}

export async function createRoleToken(role = "admin", claims = {}) {
  const payload = base64url(encoder.encode(JSON.stringify({
    role,
    ...claims,
    exp: Date.now() + 1000 * 60 * 60 * 12
  })));
  const signed = await signature(payload);
  if (!signed) {
    throw new Error("Session signing is not configured.");
  }
  return `${payload}.${signed}`;
}

export async function createToken() {
  return createRoleToken("admin");
}

async function readSignedToken(token, renewal = false) {
  if (!token || !token.includes(".")) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSignature = await signature(payload);
  if (!expectedSignature || sig !== expectedSignature) return null;

  try {
    const parsed = JSON.parse(base64urlDecode(payload).toString("utf8"));
    return Number.isFinite(parsed.exp) && parsed.exp + (renewal ? 30 * 24 * 60 * 60 * 1000 : 0) > Date.now() ? parsed : null;
  } catch {
    return null;
  }
}

export async function verifyToken(token) {
  const parsed = await readToken(token);
  return parsed?.role === "admin" && !parsed.email && !parsed.directory_admin_epoch;
}

export function cookieToken(req) {
  const cookie = req.headers.get("cookie") || "";
  return cookie
    .split(";")
    .map(part => part.trim())
    .find(part => part.startsWith("adc_admin="))
    ?.split("=")[1];
}

export function bearerToken(req) {
  const authorization = req.headers.get("authorization") || "";
  const [scheme, token] = authorization.split(/\s+/);
  return scheme?.toLowerCase() === "bearer" ? token : "";
}

export async function requireAdmin(req) {
  if (await verifyToken(cookieToken(req))) return null;
  if (await verifyToken(bearerToken(req))) return null;
  return json({ error: "Unauthorized" }, { status: 401 });
}

export function adminPasswordMatches(password) {
  const configured = env("ADMIN_PASSWORD");
  return configured && password === configured;
}

// Expired signatures are accepted ONLY by the account-revalidating renewal endpoint.
export const readToken = token => readSignedToken(token);
export const readRenewalToken = token => readSignedToken(token, true);
