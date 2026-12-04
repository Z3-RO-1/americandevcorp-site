import assert from "node:assert/strict";
import { createHash, randomInt } from "node:crypto";
import test from "node:test";

let sessionSecret = "market-directory-security-test-secret";
const environment = new Map();
globalThis.Netlify = {
  env: {
    get(name) {
      if (name === "ADMIN_SESSION_SECRET") return sessionSecret;
      return environment.get(name);
    }
  }
};

// Isolated conditional-write storage for credential limits; no network or secrets.
const attemptRows = new Map();
const signInMail = [];
globalThis.netlifyBlobsContext = Buffer.from(JSON.stringify({siteID:"auth-fixture",token:"fake-token",edgeURL:"https://auth-blobs.test",uncachedEdgeURL:"https://auth-blobs.test"})).toString("base64");
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(input);
  if (url.hostname === "api.resend.com") {
    assert.equal(environment.get("RESEND_API_KEY"), "fixture-mail-key");
    signInMail.push(JSON.parse(init.body));
    return Response.json({ id: "fixture-delivery" });
  }
  assert.equal(url.hostname, "auth-blobs.test");
  const key = decodeURIComponent(url.pathname);
  const current = attemptRows.get(key);
  const etag = value => '"' + createHash("sha256").update(JSON.stringify(value)).digest("hex") + '"';
  if ((init.method || "GET").toUpperCase() === "PUT") {
    const headers = new Headers(init.headers);
    if ((headers.get("if-none-match") === "*" && current) || (headers.has("if-match") && (!current || headers.get("if-match") !== etag(current)))) return new Response(null,{status:412});
    const next = JSON.parse(init.body); attemptRows.set(key,next);
    return Response.json({}, {headers:{ETag:etag(next)}});
  }
  if (current) return Response.json(current,{headers:{ETag:etag(current)}});
  if (url.searchParams.has("prefix")) return Response.json({blobs:[],directories:[]});
  return new Response(null,{status:404});
};

const {
  default: handler,
  createPasswordCredential,
  passwordPolicyError,
  verifyPasswordCredential
} = await import("/Users/gillythekid/ADC Projects/GitHub/americandevcorp-site/verification/admin-email-faceid-20261129/bundle/netlify/functions/market-directory.mjs");
const { createRoleToken, readToken } = await import("/Users/gillythekid/ADC Projects/GitHub/americandevcorp-site/netlify/functions/_shared/auth.mjs");
const { directoryAdminEmail } = await import("/Users/gillythekid/ADC Projects/GitHub/americandevcorp-site/verification/admin-email-faceid-20261129/bundle/netlify/functions/_shared/directory-admin-security.mjs");

const baseURL = "http://localhost/api/market-directory";

function postRequest(endpoint, payload, token = "") {
  const headers = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  return new Request(`${baseURL}/${endpoint}`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload)
  });
}

test("consumer data and writes reject anonymous requests before storage access", async () => {
  const requests = [
    new Request(`${baseURL}/consumer-favorites?consumer_email=someone%40example.com`),
    new Request(`${baseURL}/storefront-orders?consumer_email=someone%40example.com`),
    postRequest("storefront-open", { consumer_email: "someone@example.com", storefront_name: "Example" }),
    postRequest("storefront-upvote", { consumer_email: "someone@example.com", storefront_name: "Example", upvoted: true }),
    postRequest("storefront-review", { consumer_email: "someone@example.com", storefront_name: "Example", body: "Probe" }),
    postRequest("storefront-order", { consumer_email: "someone@example.com", storefront_name: "Example" })
  ];

  for (const request of requests) {
    const response = await handler(request);
    assert.equal(response.status, 401);
  }
});

test("consumer token cannot impersonate a different email", async () => {
  const token = await createRoleToken("consumer", { email: "signed@example.com" });
  const response = await handler(postRequest("storefront-upvote", {
    consumer_email: "victim@example.com",
    storefront_name: "Example",
    upvoted: true
  }, token));

  assert.equal(response.status, 403);
});

test("admin operational feed rejects anonymous requests", async () => {
  const response = await handler(new Request(`${baseURL}/daily-watch`));
  assert.equal(response.status, 401);
});

test("city hero uploads require an administrator", async () => {
  const payload = { city: "Portland", state: "OR", image: "data:image/png;base64,aGVsbG8=" };
  assert.equal((await handler(postRequest("city-hero", payload))).status, 401);
  const token = await createRoleToken("consumer", { email: "signed@example.com" });
  assert.equal((await handler(postRequest("city-hero", payload, token))).status, 401);
});

test("admin workflows reject guest and consumer access", async () => {
  const token = await createRoleToken("consumer", { email: "signed@example.com" });
  for (const endpoint of ["business-invite", "admin-request-status", "marketplace-promotion"]) {
    assert.equal((await handler(postRequest(endpoint, {}))).status, 401);
    assert.equal((await handler(postRequest(endpoint, {}, token))).status, 401);
  }
  assert.equal((await handler(new Request(`${baseURL}/admin-inbox`))).status, 401);
});

test("admin workflows reject invalid input before email or storage", async () => {
  const token = await createRoleToken("admin", { email: directoryAdminEmail });
  for (const [endpoint, payload] of [
    ["business-invite", { email: "not-an-email", business_name: "Example" }],
    ["admin-request-status", { id: "missing", status: "invented" }],
    ["marketplace-promotion", { message: "", is_active: true }],
    ["marketplace-promotion", { message: "x".repeat(2001), is_active: false }]
  ]) {
    assert.equal((await handler(postRequest(endpoint, payload, token))).status, 400);
  }
});

test("App Review admin credentials receive read-only admin access", async () => {
  environment.set("MARKET_DIRECTORY_REVIEW_ADMIN_EMAIL", "review-admin@example.com");
  environment.set("MARKET_DIRECTORY_REVIEW_ADMIN_PASSWORD", "ReviewOnly!123");

  const signIn = await handler(postRequest("admin-session", {
    email: "review-admin@example.com",
    password: "ReviewOnly!123"
  }));
  assert.equal(signIn.status, 200);
  const body = await signIn.json();
  const token = await readToken(body.admin_token);
  assert.equal(token.role, "app-review-admin");

  const deniedWrite = await handler(postRequest("city-hero", {
    city: "Portland",
    state: "OR",
    image: "data:image/png;base64,aGVsbG8="
  }, body.admin_token));
  assert.equal(deniedWrite.status, 403);

  environment.clear();
});

test("App Review owner code creates a review-only owner session", async () => {
  const ownerCode = String(randomInt(100000, 1000000));
  environment.set("MARKET_DIRECTORY_REVIEW_OWNER_EMAIL", "review-owner@example.com");
  environment.set("MARKET_DIRECTORY_REVIEW_OWNER_CODE", ownerCode);
  environment.set("MARKET_DIRECTORY_REVIEW_OWNER_STOREFRONT", "Delia's Beauty");

  const request = await handler(postRequest("store-host-code-request", {
    email: "review-owner@example.com"
  }));
  assert.equal(request.status, 200);

  const verify = await handler(postRequest("store-host-code-verify", {
    email: "review-owner@example.com",
    code: ownerCode
  }));
  assert.equal(verify.status, 200);
  const body = await verify.json();
  const token = await readToken(body.store_host_token);
  assert.equal(token.role, "store-host");
  assert.equal(token.review_only, true);
  assert.equal(body.agreement_required, false);

  environment.clear();
});

test("session signing fails closed when no secret is configured", async () => {
  sessionSecret = undefined;
  await assert.rejects(() => createRoleToken("consumer", { email: "someone@example.com" }));
  assert.equal(await readToken("eyJyb2xlIjoiYWRtaW4ifQ.invalid"), null);
  sessionSecret = "market-directory-security-test-secret";
});

test("new password credentials are salted PBKDF2 hashes", async () => {
  const first = await createPasswordCredential("person@example.com", "Strong!Pass1");
  const second = await createPasswordCredential("person@example.com", "Strong!Pass1");

  assert.equal(first.password_algorithm, "PBKDF2-SHA256");
  assert.ok(first.password_iterations >= 210000);
  assert.notEqual(first.password_salt, second.password_salt);
  assert.notEqual(first.password_hash, second.password_hash);
  assert.equal((await verifyPasswordCredential(first, "person@example.com", "Strong!Pass1")).valid, true);
  assert.equal((await verifyPasswordCredential(first, "person@example.com", "Wrong!Pass1")).valid, false);
});

test("password policy rejects weak account credentials", () => {
  assert.match(passwordPolicyError("short"), /10 characters/);
  assert.match(passwordPolicyError("alllowercase1!"), /uppercase/);
  assert.equal(passwordPolicyError("Strong!Pass1"), "");
});

test("legacy password hashes remain verifiable for login migration", async () => {
  const email = "legacy@example.com";
  const password = "Legacy!Pass1";
  const passwordHash = createHash("sha256").update(`${email}:${password}`).digest("hex");
  const result = await verifyPasswordCredential({ password_hash: passwordHash }, email, password);

  assert.deepEqual(result, { valid: true, legacy: true });
});


test("App Review credentials cannot bypass exhausted attempt limits", async () => {
  attemptRows.clear();
  environment.set("MARKET_DIRECTORY_REVIEW_ADMIN_EMAIL", "throttled-admin@example.com");
  environment.set("MARKET_DIRECTORY_REVIEW_ADMIN_PASSWORD", "ReviewOnly!123");
  environment.set("MARKET_DIRECTORY_REVIEW_OWNER_EMAIL", "throttled-owner@example.com");
  environment.set("MARKET_DIRECTORY_REVIEW_OWNER_CODE", "654321");
  environment.set("MARKET_DIRECTORY_REVIEW_OWNER_STOREFRONT", "Demo Studio");
  try {
    for (let i=0;i<12;i++) assert.equal((await handler(postRequest("admin-session",{email:"throttled-admin@example.com",password:"wrong"}))).status,401);
    assert.equal((await handler(postRequest("admin-session",{email:"throttled-admin@example.com",password:"ReviewOnly!123"}))).status,429);
    for (let i=0;i<5;i++) assert.equal((await handler(postRequest("store-host-code-verify",{email:"throttled-owner@example.com",code:"000000"}))).status,401);
    assert.equal((await handler(postRequest("store-host-code-verify",{email:"throttled-owner@example.com",code:"654321"}))).status,429);
  } finally { environment.clear(); attemptRows.clear(); }
});

test('growth totals and Apple imports reject anonymous, consumer, owner and review access', async()=>{
  for(const role of ['', 'consumer', 'store-host', 'app-review-admin']) {
    const token=role?await createRoleToken(role,{email:'fixture@example.com',...(role==='app-review-admin'?{review_only:true}:{})}):'';
    const headers=token?{Authorization:`Bearer ${token}`} : {};
    for(const endpoint of ['admin-growth','admin-growth-import']) {
      const response=await handler(new Request(`${baseURL}/${endpoint}`,{method:endpoint.endsWith('import')?'POST':'GET',headers:{...headers,'content-type':'application/json'},...(endpoint.endsWith('import')?{body:JSON.stringify({date:'2026-11-17',report:'fake'})}:{})}));
      assert.ok([401,403].includes(response.status),`${role} ${endpoint} ${response.status}`);
    }
  }
});
test('account activity cannot forge a role or report an anonymous install',async()=>{
  assert.equal((await handler(postRequest('account-activity',{role:'store-host',email:'victim@example.com'}))).status,401);
  const token=await createRoleToken('admin',{email:directoryAdminEmail});
  assert.equal((await handler(postRequest('account-activity',{},token))).status,401);
});

// Configuration failure must not accuse an owner of entering a wrong password.
test("Admin login distinguishes unavailable runtime credentials from a rejected password", async () => {
  environment.delete("ADMIN_PASSWORD");
  attemptRows.clear();
  try {
    const missing = await handler(postRequest("admin-session", {email:directoryAdminEmail,password:"Configured!Pass2026"}));
    assert.equal(missing.status,503);
    const body = await missing.json();
    assert.equal(body.code,"ADMIN_SIGN_IN_UNAVAILABLE");
    assert.doesNotMatch(body.error,/incorrect|invalid admin sign in/i);
    environment.set("ADMIN_PASSWORD","Configured!Pass2026");
    assert.equal((await handler(postRequest("admin-session", {email:directoryAdminEmail,password:"Wrong!Pass2026"}))).status,401);
    const correct = await handler(postRequest("admin-session", {email:directoryAdminEmail,password:"Configured!Pass2026"}));
    assert.equal(correct.status,200);
    const session = await correct.json();
    assert.equal(session.ok,true);
    assert.ok(session.admin_token);
  } finally { environment.delete("ADMIN_PASSWORD"); attemptRows.clear(); }
});


test("Admin email code handler sends only to the configured admin and issues no dashboard token", async () => {
  attemptRows.clear(); signInMail.length = 0;
  environment.set("RESEND_API_KEY", "fixture-mail-key");
  try {
    const post = payload => handler(postRequest("admin-security", payload), { ip: "192.0.2.88" });
    assert.equal((await post({ action: "email-code-request", email: "attacker@example.invalid" })).status, 401);
    assert.equal(signInMail.length, 0);
    assert.equal((await post({ action: "email-code-request", email: directoryAdminEmail })).status, 200);
    assert.deepEqual(signInMail[0].to, [directoryAdminEmail]);
    const code = signInMail[0].text.match(/code is (\d{6})/)[1];
    const response = await post({ action: "email-code-verify", email: directoryAdminEmail, code });
    assert.equal(response.status, 200);
    const proof = await response.json();
    assert.equal(proof.admin_token, undefined);
    assert.equal((await handler(new Request(`${baseURL}/admin-growth`, { headers: { Authorization: `Bearer ${proof.email_proof}` } }))).status, 401);
    const challenge = await post({ action: "email-passkey", email: directoryAdminEmail, email_proof: proof.email_proof });
    assert.equal(challenge.status, 200);
    assert.equal((await challenge.json()).registration, true);
    assert.equal((await post({ action: "email-code-verify", email: directoryAdminEmail, code })).status, 401);
  } finally { environment.clear(); attemptRows.clear(); signInMail.length = 0; }
});
