import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import test from "node:test";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { createDirectoryAdminSecurity, directoryAdminEmail as email } from "../netlify/functions/_shared/directory-admin-security.mjs";

const password = "test-password-only";
const setup = "interactive-fixture-key-not-used-outside-tests";
const admin = { role: "admin", email };
const origin = "https://americandevcorp.com";
const b64 = value => Buffer.from(value).toString("base64url");
const sha256 = value => createHash("sha256").update(value).digest();

function harness(options = {}) {
  const rows = new Map();
  let etag = 0, clock = 10000;
  const mail = [];
  const store = {
    getWithMetadata: async key => structuredClone(rows.get(key) || null),
    async setJSON(key, data, options = {}) {
      const before = rows.get(key);
      if ((options.onlyIfNew && before) || (options.onlyIfMatch && before?.etag !== options.onlyIfMatch)) return { modified: false };
      rows.set(key, { data: structuredClone(data), etag: String(++etag) });
      return { modified: true };
    }
  };
  const service = createDirectoryAdminSecurity({
    store: () => store, issueToken: (role, claims) => ({ role, ...claims }), limit: async () => null,
    passwordMatches: value => value === password, setupKey: () => setup, now: () => clock,
    codeSecret: () => options.codeSecret ?? "synthetic-admin-code-secret-only-for-tests",
    generateCode: () => "123456", send: async message => { mail.push(message); return { sent: options.delivery !== false }; }
  });
  return {
    ...service, mail, rows, advance: ms => { clock += ms; },
    call: (action, fields = {}, token = admin) => service.action({ action, ...fields }, token, "test-ip"),
    credentials: { password, setup_key: setup }
  };
}

function authenticator() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const rawId = randomBytes(32);
  const id = b64(rawId);
  const respond = response => ({ id, rawId: id, type: "public-key", clientExtensionResults: {}, response });
  const clientData = (options, type, relyingOrigin) => Buffer.from(JSON.stringify({
    type, challenge: options.challenge, origin: relyingOrigin, crossOrigin: false
  }));
  const challengeResponse = (options, response) => ({ challenge_id: options.challenge_id, credential: respond(response) });
  return {
    registration(options) {
      const coseKey = isoCBOR.encode(new Map([[1, 2], [3, -7], [-1, 1],
        [-2, Buffer.from(jwk.x, "base64url")], [-3, Buffer.from(jwk.y, "base64url")]]));
      const authData = Buffer.concat([sha256(options.rp_id), Buffer.from([0x45]), Buffer.alloc(4 + 16),
        Buffer.from([0, rawId.length]), rawId, coseKey]);
      const attestation = isoCBOR.encode(new Map([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]));
      return challengeResponse(options, { clientDataJSON: b64(clientData(options, "webauthn.create", origin)), attestationObject: b64(attestation) });
    },
    assertion(options, { relyingOrigin = origin, flags = 0x05 } = {}) {
      const data = clientData(options, "webauthn.get", relyingOrigin);
      const authentic = Buffer.concat([sha256(options.rp_id), Buffer.from([flags]), Buffer.alloc(4)]);
      const signature = sign("sha256", Buffer.concat([authentic, sha256(data)]), privateKey);
      return challengeResponse(options, { clientDataJSON: b64(data), authenticatorData: b64(authentic),
        signature: b64(signature), userHandle: options.user_id });
    }
  };
}

test("real WebAuthn verification enables enforcement only after passkey proof", async () => {
  const h = harness(), device = authenticator();
  assert.equal((await h.call("register", { password, setup_key: "wrong" })).status, 401);
  assert.equal((await h.call("register", h.credentials, { role: "consumer", email })).status, 403);
  const setup = await (await h.call("register", h.credentials)).json();
  const enrollment = await h.call("register-finish", { ...h.credentials, ...device.registration(setup) });
  assert.equal(enrollment.status, 200);
  const { admin_token: pending } = await enrollment.json();
  assert.equal(await h.allows(admin), false);
  assert.equal((await h.passwordSession()).status, 200);
  const { required, enrolled } = await (await h.call("status", {}, pending)).json();
  assert.deepEqual([required, enrolled], [false, true]);

  const verification = async () => (await h.call("activate", {}, pending)).json();
  for (const invalid of [{ relyingOrigin: "https://wrong.example" }, { flags: 0x01 }]) {
    const challenge = await verification();
    assert.equal((await h.call("activate-finish", device.assertion(challenge, invalid), pending)).status, 401);
    assert.equal((await h.call("activate-finish", device.assertion(challenge), pending)).status, 401);
  }
  const activation = await verification();
  const accepted = await h.call("activate-finish", device.assertion(activation), pending);
  assert.equal(accepted.status, 200);
  const { admin_token: verified } = await accepted.json();
  assert.equal(await h.allows(pending), false);
  assert.equal(await h.allows(verified), true);
  assert.equal((await h.passwordSession()).status, 403);
  assert.equal((await h.call("register", h.credentials, verified)).status, 403);

  const next = await (await h.call("sign-in", { email }, null)).json();
  const proof = { ...device.assertion(next), email };
  const outcomes = await Promise.all([h.call("sign-in-finish", proof, null), h.call("sign-in-finish", proof, null)]);
  assert.deepEqual(outcomes.map(res => res.status).sort(), [200,401]);
});

test("all-device revocation and expiry also invalidate outstanding passkey challenges", async () => {
  const h = harness(), device = authenticator();
  assert.equal(await h.allows({ role: "admin" }), false);
  assert.equal((await h.call("status", {}, { role: "app-review-admin", email })).status, 403);
  const expired = await (await h.call("register", h.credentials)).json();
  h.advance(5 * 60_000 + 1);
  assert.equal((await h.call("register-finish", { ...h.credentials, ...device.registration(expired) })).status, 401);
  const waiting = await (await h.call("register", h.credentials)).json();
  assert.equal((await h.call("revoke-all")).status, 200);
  assert.equal(await h.allows(admin), false);
  const { admin_token: fresh } = await (await h.passwordSession()).json();
  assert.equal(await h.allows(fresh), true);
  assert.equal((await h.call("register-finish", { ...h.credentials, ...device.registration(waiting) }, fresh)).status, 401);
});


async function emailProof(h) {
  assert.equal((await h.call("email-code-request", { email }, null)).status, 200);
  const response = await h.call("email-code-verify", { email, code: "123456" }, null);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.admin_token, undefined, "email code alone must not grant dashboard access");
  assert.equal(await h.allows({ role: "directory-admin-code", email }), false);
  return { email, email_proof: result.email_proof };
}

test("admin email code + real verified passkey enrolls, signs in, and blocks password/passkey-only bypass", async () => {
  const h = harness(), device = authenticator(), fields = await emailProof(h);
  assert.equal(h.mail.length, 1);
  assert.equal(h.mail[0].to, email);
  const challenge = await (await h.call("email-passkey", fields, null)).json();
  assert.equal(challenge.registration, true);
  const finish = { ...fields, ...device.registration(challenge) };
  const responses = await Promise.all([h.call("email-passkey-finish", finish, null), h.call("email-passkey-finish", finish, null)]);
  assert.deepEqual(responses.map(r => r.status).sort(), [200,401]);
  const token = (await responses.find(r => r.status === 200).json()).admin_token;
  assert.equal(token.directory_admin_method, "email-passkey");
  assert.equal(await h.allows(token), true);
  assert.equal(await h.allows(admin), false);
  assert.equal((await h.passwordSession()).status, 403);
  assert.equal((await h.call("sign-in", { email }, null)).status, 401);
  assert.equal((await h.call("email-passkey", fields, null)).status, 401);
  const next = await emailProof(h);
  const assertion = await (await h.call("email-passkey", next, null)).json();
  assert.equal(assertion.registration, false);
  const signed = await h.call("email-passkey-finish", { ...next, ...device.assertion(assertion) }, null);
  assert.equal(signed.status, 200);
  assert.equal(await h.allows((await signed.json()).admin_token), true);
});

test("admin codes reject other identities, wrong codes, reuse, expiry, supersession, and delivery failure", async () => {
  const h = harness();
  assert.equal((await h.call("email-code-request", { email: "attacker@example.invalid" }, null)).status, 401);
  assert.equal(h.mail.length, 0);
  await h.call("email-code-request", { email }, null);
  for (let i = 0; i < 5; i++) assert.equal((await h.call("email-code-verify", { email, code: "000000" }, null)).status, 401);
  assert.equal((await h.call("email-code-verify", { email, code: "123456" }, null)).status, 401);
  const fields = await emailProof(h);
  assert.equal((await h.call("email-code-verify", { email, code: "123456" }, null)).status, 401);
  h.advance(5 * 60_000 + 1);
  assert.equal((await h.call("email-passkey", fields, null)).status, 401);
  await h.call("email-code-request", { email }, null);
  h.advance(10 * 60_000 + 1);
  assert.equal((await h.call("email-code-verify", { email, code: "123456" }, null)).status, 401);
  const broken = harness({ delivery: false });
  assert.equal((await broken.call("email-code-request", { email }, null)).status, 503);
  assert.equal((await broken.call("email-code-verify", { email, code: "123456" }, null)).status, 401);
  assert.ok([...h.rows.values()].every(row => !JSON.stringify(row).includes('"123456"')), "codes are stored as keyed digests");
});

test("admin proof is bound to challenge and epoch; failed registration never creates an admin token", async () => {
  const h = harness(), device = authenticator();
  const first = await emailProof(h), second = await emailProof(h);
  const challenge = await (await h.call("email-passkey", first, null)).json();
  assert.equal((await h.call("email-passkey-finish", { ...second, ...device.registration(challenge) }, null)).status, 401);
  const wrong = await (await h.call("email-passkey", second, null)).json();
  const registration = device.registration(wrong);
  registration.credential.response.clientDataJSON = b64(JSON.stringify({ type: "webauthn.create", challenge: wrong.challenge, origin: "https://attacker.invalid" }));
  assert.equal((await h.call("email-passkey-finish", { ...second, ...registration }, null)).status, 401);
  assert.equal((await h.call("email-passkey-finish", { ...second, ...device.registration(wrong) }, null)).status, 401);
  const pending = await (await h.call("email-passkey", second, null)).json();
  await h.call("revoke-all");
  assert.equal((await h.call("email-passkey-finish", { ...second, ...device.registration(pending) }, null)).status, 401);
});

test("admin email-passkey requires user verification and rejects replay after invalid proofs", async () => {
  const h = harness(), device = authenticator(), setupFields = await emailProof(h);
  const registration = await (await h.call("email-passkey", setupFields, null)).json();
  await h.call("email-passkey-finish", { ...setupFields, ...device.registration(registration) }, null);
  for (const invalid of [{ relyingOrigin: "https://wrong.invalid" }, { flags: 0x01 }]) {
    const fields = await emailProof(h);
    const challenge = await (await h.call("email-passkey", fields, null)).json();
    assert.equal((await h.call("email-passkey-finish", { ...fields, ...device.assertion(challenge, invalid) }, null)).status, 401);
    assert.equal((await h.call("email-passkey-finish", { ...fields, ...device.assertion(challenge) }, null)).status, 401);
  }
});


test("admin code rejects undersized server secrets and accepts a dedicated random-strength secret", async () => {
  const bad = harness({codeSecret: "short-fixture"});
  await assert.rejects(() => bad.call("email-code-request", {email}, null), /Admin code configuration unavailable/);
  assert.equal(bad.mail.length, 0);
  const good = harness({codeSecret: randomBytes(32).toString("base64url")});
  assert.equal((await good.call("email-code-request", {email}, null)).status, 200);
  assert.equal(good.mail.length, 1);
  assert.equal((await good.call("email-code-verify", {email, code: "123456"}, null)).status, 200);
});
