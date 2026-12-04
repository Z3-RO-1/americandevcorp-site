import { secureHandler, sameOrigin, readBody, privateJSON, limit } from './_shared/intake-security.mjs';
import { createToken } from "./_shared/auth.mjs";
import { json, readJSON } from "./_shared/json.mjs";
import { signInCodeStore } from "./_shared/storage.mjs";

const encoder = new TextEncoder();
const allowedEmail = "gilbert.aguirre.office@gmail.com";

function env(name) {
  return Netlify.env.get(name);
}

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function cleanCode(code) {
  return String(code || "").replace(/\D/g, "").slice(0, 6);
}

function base64url(buffer) {
  return Buffer.from(buffer)
    .toString("base64")
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

async function digest(value) {
  const encoded = encoder.encode(value);
  const hash = await crypto.subtle.digest("SHA-256", encoded);
  return Buffer.from(hash).toString("hex");
}

async function signature(payload) {
  const secret = env("USER_SESSION_SECRET") || env("ADMIN_SESSION_SECRET") || env("ADMIN_PASSWORD");
  if (!secret) throw new Error("Session signing unavailable");
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signed = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return base64url(signed);
}

async function createUserToken(email) {
  const payload = base64url(encoder.encode(JSON.stringify({
    role: "site-user",
    email,
    exp: Date.now() + 1000 * 60 * 60 * 24 * 30
  })));
  return `${payload}.${await signature(payload)}`;
}

export default secureHandler(async (req, context) => {
  if (req.method !== "POST") {
    return privateJSON({ error: "Method not allowed" }, { status: 405 });
  }

  sameOrigin(req);
  const body = await readBody(req, 2048);
  await limit(req, context, 'site-sign-in-verify', 'gilbert.aguirre.office@gmail.com', {limit:5});
  const email = normalizeEmail(body.email);
  const code = cleanCode(body.code);

  if (!email || code.length !== 6) {
    return privateJSON({ error: "Enter the 6-digit code." }, { status: 400 });
  }
  if (email !== allowedEmail) {
    return privateJSON({ error: "This email is not authorized." }, { status: 403 });
  }

  const store = signInCodeStore();
  const entry = await store.getWithMetadata(email, { type: "json" });
  const record = entry?.data;
  if (!record || record.usedAt || !entry.etag || new Date(record.expiresAt).getTime() < Date.now()) {
    return privateJSON({ error: "That code expired. Request a new one." }, { status: 401 });
  }

  if ((record.attempts || 0) >= 5) {
    await store.delete(email);
    return privateJSON({ error: "Too many attempts. Request a new code." }, { status: 401 });
  }

  const codeHash = await digest(`${email}:${code}`);
  if (codeHash !== record.codeHash) {
    await store.setJSON(email, { ...record, attempts: (record.attempts || 0) + 1 });
    return privateJSON({ error: "Invalid code." }, { status: 401 });
  }

  const claimed = await store.setJSON(email, {...record, codeHash: "", usedAt: new Date().toISOString(), expiresAt: new Date(Date.now() - 1000).toISOString()}, {onlyIfMatch: entry.etag});
  if (!claimed.modified) return privateJSON({error:"That code is no longer available."}, {status:401});
  const token = await createUserToken(email);
  const adminToken = await createToken();

  return privateJSON(
    { ok: true, email, admin_token: adminToken },
    {
      headers: {
        "Set-Cookie": `adc_user=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000`
      }
    }
  );
});

export const config = {
  path: "/api/sign-in/verify"
};
