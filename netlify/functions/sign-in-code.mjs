import { secureHandler, sameOrigin, readBody, privateJSON, limit } from './_shared/intake-security.mjs';
import { sendEmail } from "./_shared/email.mjs";
import { json, readJSON } from "./_shared/json.mjs";
import { signInCodeStore } from "./_shared/storage.mjs";

const codeLifetimeMs = 1000 * 60 * 10;
const allowedEmail = "gilbert.aguirre.office@gmail.com";

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function makeCode() {
  return String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0");
}

async function digest(value) {
  const encoded = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest("SHA-256", encoded);
  return Buffer.from(hash).toString("hex");
}

export default secureHandler(async (req, context) => {
  if (req.method !== "POST") {
    return privateJSON({ error: "Method not allowed" }, { status: 405 });
  }

  sameOrigin(req);
  const body = await readBody(req, 2048);
  await limit(req, context, 'site-sign-in-request', 'gilbert.aguirre.office@gmail.com', {limit:3});
  const email = normalizeEmail(body.email);
  if (!isValidEmail(email)) {
    return privateJSON({ error: "Enter a valid email address." }, { status: 400 });
  }
  if (email !== allowedEmail) {
    return privateJSON({ error: "This email is not authorized." }, { status: 403 });
  }

  const code = makeCode();
  const codeHash = await digest(`${email}:${code}`);
  const expiresAt = new Date(Date.now() + codeLifetimeMs).toISOString();

  await signInCodeStore().setJSON(email, {
    email,
    codeHash,
    expiresAt,
    attempts: 0,
    createdAt: new Date().toISOString()
  });

  let emailResult;
  try {
    emailResult = await sendEmail({
      to: email,
      subject: "Your American Dev Corp sign-in code",
      text: [
        "Use this code to sign in to American Dev Corp:",
        "",
        code,
        "",
        "This code expires in 10 minutes. If you did not request it, you can ignore this email."
      ].join("\n")
    });
  } catch (error) {
    console.error("Sign-in email provider failed.", {
      email,
      reason: "Delivery unavailable"
    });
    emailResult = { sent: false, reason: "Email provider failed" };
  }

  if (!emailResult.sent) {
    await signInCodeStore().delete(email);
    return privateJSON({ error: "Email delivery is not configured on the server." }, { status: 503 });
  }

  return privateJSON({ ok: true, message: "Code sent." });
});

export const config = {
  path: "/api/sign-in/code"
};
