import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

// These tests cannot reach real storage, real mail or credentials.
const stores = new Map(),
  mails = [],
  env = new Map([
    ["ADMIN_SESSION_SECRET", "synthetic-intake-test-secret"],
    ["ADMIN_PASSWORD", "SyntheticOnly!123"],
    ["RESEND_API_KEY", "synthetic-mail-key"],
  ]);
let mailFails = false,
  storageFails = false;
const bucket = (name) => {
  if (!stores.has(name)) stores.set(name, new Map());
  return stores.get(name);
};
const etag = (value) =>
  '"' + createHash("sha256").update(JSON.stringify(value)).digest("hex") + '"';
globalThis.Netlify = { env: { get: (key) => env.get(key) } };
globalThis.netlifyBlobsContext = Buffer.from(
  JSON.stringify({
    siteID: "intake-tests",
    token: "synthetic-token",
    edgeURL: "https://intake-tests.invalid",
    uncachedEdgeURL: "https://intake-tests.invalid",
  }),
).toString("base64");
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(input);
  if (url.hostname === "api.resend.com") {
    mails.push(JSON.parse(init.body));
    return mailFails
      ? new Response("NEVER-LOG-THIS-PROVIDER-DETAIL", { status: 503 })
      : Response.json({ id: "synthetic-mail-id" });
  }
  assert.equal(
    url.hostname,
    "intake-tests.invalid",
    "External network is blocked",
  );
  if (storageFails) throw Error("Synthetic outage");
  const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent),
    store = bucket(parts[1]),
    key = parts.slice(2).join("/");
  if (!key)
    return Response.json({
      blobs: [...store.keys()]
        .filter((k) => k.startsWith(url.searchParams.get("prefix") || ""))
        .map((key) => ({ key })),
      directories: [],
    });
  const current = store.get(key),
    method = (init.method || "get").toLowerCase();
  if (method === "put") {
    const headers = new Headers(init.headers);
    if (
      (headers.get("if-none-match") === "*" && current) ||
      (headers.has("if-match") &&
        (!current || headers.get("if-match") !== etag(current)))
    )
      return new Response(null, { status: 412 });
    const next = JSON.parse(init.body);
    store.set(key, next);
    return Response.json({}, { headers: { ETag: etag(next) } });
  }
  if (method === "delete") {
    store.delete(key);
    return Response.json({});
  }
  return current
    ? Response.json(current, { headers: { ETag: etag(current) } })
    : new Response(null, { status: 404 });
};
const load = async (name) =>
  (await import("../netlify/functions/" + name + ".mjs")).default;
const request = await load("intake-request"),
  decision = await load("admin-decision"),
  code = await load("intake-code"),
  application = await load("intake-application"),
  submissions = await load("admin-submissions"),
  login = await load("admin-login"),
  verify = await load("admin-intake-verify"),
  logout = await load("admin-logout"),
  retryNotice = await load("admin-intake-notification");
const security = await import(
  "../netlify/functions/_shared/intake-security.mjs"
);
const { createRoleToken } = await import(
  "../netlify/functions/_shared/auth.mjs"
);
const context = { ip: "192.0.2.15" };
const cleanFields = {
  "Full Name": "Test Customer",
  Email: "client@example.invalid",
  "App Name or Working Title": "Test App",
};
const appFields = {
  ...cleanFields,
  "Full Application Name": "Test App",
  "Version Number": "1.0",
  Description: "A synthetic test application.",
  "Sign In Required": "Yes",
  "Review Access Method": "Entered directly in App Store Connect",
  "Review Access Ready": "Ready",
};
const sentinel = "SYNTHETIC-REVIEW-PASSWORD-NEVER-RETAIN";
function reset() {
  stores.clear();
  mails.length = 0;
  mailFails = false;
  storageFails = false;
}
function req(path, body, cookie = "", options = {}) {
  return new Request("https://example.invalid" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "https://example.invalid",
      ...(cookie ? { Cookie: cookie } : {}),
      ...options.headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    ...options,
  });
}
const invoke = (handler, path, body, cookie = "", options = {}) =>
  handler(req(path, body, cookie, options), context);
const adminCookie = () =>
  `adc_intake=${security.scopedToken("intake-admin", { email: security.intakeAdminEmail, scopes: ["intake:read", "intake:decide"] }, 3600000)}`;
async function createRequest(fields = cleanFields, key = randomUUID()) {
  const response = await invoke(request, "/api/intake/request", {
    ...fields,
    submissionKey: key,
  });
  assert.equal(response.status, 200);
  return response.json();
}
function record(id) {
  return bucket("site:ios-intake-private-v2").get("requests/" + id);
}
async function approval(id) {
  const response = await invoke(
    decision,
    "/api/admin/decision",
    { id, decision: "approved" },
    adminCookie(),
  );
  assert.equal(response.status, 200);
  const value = mails.at(-1).text.match(/Approval code: (\d{6})/)[1];
  return value;
}
async function open(id, value) {
  return invoke(code, "/api/intake/code", {
    requestId: id,
    email: cleanFields.Email,
    code: value,
  });
}
async function session() {
  const { id } = await createRequest();
  const value = await approval(id);
  const response = await open(id, value);
  assert.equal(response.status, 200);
  return { id, ...(await response.json()) };
}
const submit = (s, fields = appFields) =>
  invoke(application, "/api/intake/application", {
    requestId: s.id,
    intakeToken: s.intakeToken,
    fields,
  });

test("metadata-only request, inbox and email contain no arbitrary form body", async () => {
  reset();
  const created = await createRequest();
  assert.equal(created.notificationStatus, "sent");
  assert.equal(record(created.id).fields.Email, cleanFields.Email);
  assert.ok(!mails[0].text.includes(cleanFields.Email));
  assert.ok(!mails[0].text.includes("Test Customer"));
  assert.ok(!mails[0].subject.includes("Test App"));
  assert.ok(mails[0].text.includes(created.id));
  const response = await invoke(
    submissions,
    "/api/admin/submissions?type=requests",
    undefined,
    adminCookie(),
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal((await response.json()).items.length, 1);
});
test("both endpoints reject credential aliases, nested values and unsupported fields before persistence", async () => {
  reset();
  for (const [key, value] of [
    ["Review Password", sentinel],
    ["review_password", sentinel],
    ["credentials", { password: sentinel }],
    ["Review Username", "demo@example.invalid"],
    ["Unknown Field", sentinel],
  ]) {
    const response = await invoke(request, "/api/intake/request", {
      ...cleanFields,
      [key]: value,
      submissionKey: randomUUID(),
    });
    assert.equal(response.status, 422);
  }
  assert.equal(mails.length, 0);
  assert.equal(bucket("site:ios-intake-private-v2").size, 0);
  const s = await session();
  for (const [key, value] of [
    ["Review Password", sentinel],
    ["reviewPassword", sentinel],
    ["credentials", { password: sentinel }],
    ["Unknown Field", sentinel],
  ])
    assert.equal((await submit(s, { ...appFields, [key]: value })).status, 422);
  assert.equal(record(s.id).application, undefined);
  assert.ok(!JSON.stringify([...stores]).includes(sentinel));
});
test("obvious secrets in notes are rejected without value reflection", async () => {
  reset();
  const response = await invoke(request, "/api/intake/request", {
    ...cleanFields,
    "Additional Notes": "Password: " + sentinel,
    submissionKey: randomUUID(),
  });
  assert.equal(response.status, 422);
  assert.ok(!(await response.text()).includes(sentinel));
  assert.equal(mails.length, 0);
});
test("request idempotency retains one request and one notification under concurrency", async () => {
  reset();
  const key = randomUUID();
  const results = await Promise.all([
    createRequest(cleanFields, key),
    createRequest(cleanFields, key),
  ]);
  assert.equal(results[0].id, results[1].id);
  assert.equal(
    [...bucket("site:ios-intake-private-v2").keys()].filter((k) =>
      k.startsWith("requests/"),
    ).length,
    1,
  );
  assert.equal(mails.length, 1);
});
test("code is digest-only, expiring, one-time and scoped to requester/reference", async () => {
  reset();
  const { id } = await createRequest();
  const value = await approval(id);
  assert.ok(!JSON.stringify(record(id)).includes(value));
  assert.equal(
    (
      await invoke(code, "/api/intake/code", {
        requestId: id,
        email: "other@example.invalid",
        code: value,
      })
    ).status,
    401,
  );
  const response = await open(id, value);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.ok(body.intakeToken);
  assert.equal(body.code, undefined);
  assert.equal(body.prefill["Review Password"], undefined);
  assert.equal((await open(id, value)).status, 401);
});
test("expired approval and expired intake sessions are rejected", async () => {
  reset();
  const { id } = await createRequest();
  const value = await approval(id);
  record(id).challenge.expiresAt = Date.now() - 1;
  assert.equal((await open(id, value)).status, 401);
  reset();
  const s = await session();
  record(s.id).intakeSession.expiresAt = Date.now() - 1;
  assert.equal((await submit(s)).status, 401);
});
test("only one concurrent code exchange succeeds", async () => {
  reset();
  const { id } = await createRequest(),
    value = await approval(id);
  const results = await Promise.all([
    open(id, value),
    open(id, value),
    open(id, value),
  ]);
  assert.equal(results.filter((r) => r.status === 200).length, 1);
  assert.equal(results.filter((r) => r.status === 401).length, 2);
});
test("denial and reapproval revoke earlier sessions and codes", async () => {
  reset();
  const s = await session();
  assert.equal(
    (
      await invoke(
        decision,
        "/api/admin/decision",
        { id: s.id, decision: "denied" },
        adminCookie(),
      )
    ).status,
    200,
  );
  assert.equal((await submit(s)).status, 401);
  record(s.id).challenge = null;
  const second = await approval(s.id);
  const opened = await open(s.id, second);
  assert.equal(opened.status, 200);
  assert.equal((await submit(s)).status, 401);
});
test("code attempts and request abuse are bounded, and limiter fails closed", async () => {
  reset();
  const { id } = await createRequest();
  const value = await approval(id);
  for (let i = 0; i < 5; i++)
    assert.equal((await open(id, "000000")).status, 401);
  assert.equal((await open(id, value)).status, 429);
  storageFails = true;
  assert.equal(
    (
      await invoke(request, "/api/intake/request", {
        ...cleanFields,
        submissionKey: randomUUID(),
      })
    ).status,
    503,
  );
  storageFails = false;
});
test("atomic application retry returns same receipt and does not duplicate email", async () => {
  reset();
  const s = await session();
  const results = await Promise.all([submit(s), submit(s), submit(s)]);
  const receipts = await Promise.all(
    results.map(async (r) => {
      assert.equal(r.status, 200);
      return r.json();
    }),
  );
  assert.equal(new Set(receipts.map((r) => r.id)).size, 1);
  assert.ok(record(s.id).application);
  assert.equal(
    mails.filter((m) => m.subject === "New application intake received").length,
    1,
  );
  assert.equal(
    (await submit(s, { ...appFields, Description: "Different" })).status,
    409,
  );
});
test("a code alone cannot submit and session cannot change requester or request", async () => {
  reset();
  const s = await session();
  assert.equal(
    (
      await invoke(application, "/api/intake/application", {
        requestId: s.id,
        code: "100001",
        fields: appFields,
      })
    ).status,
    422,
  );
  assert.equal(
    (await submit(s, { ...appFields, Email: "other@example.invalid" })).status,
    422,
  );
  assert.equal(
    (
      await invoke(application, "/api/intake/application", {
        requestId: security.newID("req"),
        intakeToken: s.intakeToken,
        fields: appFields,
      })
    ).status,
    401,
  );
});
test("mail failure returns a saved receipt, retains pending notice, and retries without changing data", async () => {
  reset();
  mailFails = true;
  const created = await createRequest();
  assert.equal(created.notificationStatus, "pending");
  assert.ok(record(created.id));
  mailFails = false;
  const response = await invoke(
    retryNotice,
    "/api/admin/intake-notification",
    { requestId: created.id, kind: "request" },
    adminCookie(),
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json()).notificationStatus, "sent");
  const before = record(created.id).fields;
  const sCode = await approval(created.id),
    sessionResponse = await open(created.id, sCode),
    s = { id: created.id, ...(await sessionResponse.json()) };
  mailFails = true;
  const saved = await submit(s);
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).notificationStatus, "pending");
  assert.deepEqual(record(created.id).fields, before);
});
test("private inbox rejects old generic Admin, demo, customer and owner tokens", async () => {
  reset();
  await createRequest();
  for (const role of ["admin", "app-review-admin", "consumer", "store-host"]) {
    const token = await createRoleToken(role, {
      email: security.intakeAdminEmail,
    });
    assert.equal(
      (
        await invoke(
          submissions,
          "/api/admin/submissions?type=requests",
          undefined,
          "adc_admin=" + token,
        )
      ).status,
      401,
    );
    assert.equal(
      (
        await invoke(
          submissions,
          "/api/admin/submissions?type=requests",
          undefined,
          "",
          { headers: { Authorization: "Bearer " + token } },
        )
      ).status,
      401,
    );
  }
  assert.equal(
    (await invoke(submissions, "/api/admin/submissions?type=requests")).status,
    401,
  );
});
test("intake assignment cannot be bypassed by a valid scoped administrator", async () => {
  reset();
  const { id } = await createRequest();
  record(id).assignedTo = "other@example.invalid";
  const response = await invoke(
    submissions,
    "/api/admin/submissions?type=requests",
    undefined,
    adminCookie(),
  );
  assert.deepEqual((await response.json()).items, []);
  assert.equal(
    (
      await invoke(
        decision,
        "/api/admin/decision",
        { id, decision: "approved" },
        adminCookie(),
      )
    ).status,
    403,
  );
});
test("legacy unexpected credential fields are projected out of Admin reads and prefill", async () => {
  reset();
  const { id } = await createRequest();
  record(id).fields["Review Password"] = sentinel;
  const response = await invoke(
    submissions,
    "/api/admin/submissions?type=requests",
    undefined,
    adminCookie(),
  );
  assert.ok(!(await response.text()).includes(sentinel));
  const value = await approval(id);
  assert.ok(!(await (await open(id, value)).text()).includes(sentinel));
  assert.equal(
    record(id).fields["Review Password"],
    sentinel,
    "Projection must not delete retained data",
  );
});
test("web Admin signs in with only email and an atomic one-time code", async () => {
  reset();
  const response = await invoke(login, "/api/admin/login", {
    email: security.intakeAdminEmail,
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).verificationRequired, true);
  const pending = response.headers.getSetCookie()[0].split(";")[0];
  assert.ok(!pending.startsWith("adc_intake="));
  const value = mails.at(-1).text.match(/\b\d{6}\b/)[0];
  const results = await Promise.all([
    invoke(verify, "/api/admin/intake-verify", { code: value }, pending),
    invoke(verify, "/api/admin/intake-verify", { code: value }, pending),
  ]);
  assert.equal(results.filter((r) => r.status === 200).length, 1);
  const success = results.find((r) => r.status === 200);
  const active = success.headers
    .getSetCookie()
    .find((x) => x.startsWith("adc_intake="))
    .split(";")[0];
  assert.equal(
    (
      await invoke(
        submissions,
        "/api/admin/submissions?type=requests",
        undefined,
        active,
      )
    ).status,
    200,
  );
  assert.equal(
    (await invoke(verify, "/api/admin/intake-verify", { code: value }, pending))
      .status,
    401,
  );
});
test("Admin verification cannot use a generic token, different browser or expired challenge", async () => {
  reset();
  const response = await invoke(login, "/api/admin/login", {
    email: security.intakeAdminEmail,
  });
  const pending = response.headers.getSetCookie()[0].split(";")[0],
    value = mails.at(-1).text.match(/\b\d{6}\b/)[0];
  assert.equal(
    (await invoke(verify, "/api/admin/intake-verify", { code: value })).status,
    401,
  );
  const challenge = [...bucket("site:ios-intake-private-v2").values()].find(
    (x) => x.id?.startsWith("login_"),
  );
  challenge.expiresAt = Date.now() - 1;
  assert.equal(
    (await invoke(verify, "/api/admin/intake-verify", { code: value }, pending))
      .status,
    401,
  );
});
test("Admin email requests are limited and obsolete password sign-in is rejected", async () => {
  reset();
  assert.equal(
    (await invoke(login, "/api/admin/login", { password: "SyntheticOnly!123" }))
      .status,
    422,
  );
  assert.equal(mails.length, 0);
  assert.equal(
    (
      await invoke(login, "/api/admin/login", {
        email: security.intakeAdminEmail,
      })
    ).status,
    200,
  );
  for (let i = 0; i < 2; i++)
    assert.equal(
      (
        await invoke(login, "/api/admin/login", {
          email: security.intakeAdminEmail,
        })
      ).status,
      429,
    );
  assert.equal(
    (
      await invoke(login, "/api/admin/login", {
        email: security.intakeAdminEmail,
      })
    ).status,
    429,
  );
  assert.equal(mails.length, 1);
});
test("private responses include no-store and cross-origin state changes are rejected", async () => {
  reset();
  const response = await invoke(login, "/api/admin/login", {
    email: "unknown@example.invalid",
  });
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(
    (
      await invoke(
        request,
        "/api/intake/request",
        { ...cleanFields, submissionKey: randomUUID() },
        "",
        {
          headers: {
            Origin: "https://attacker.invalid",
            "Content-Type": "application/json",
          },
        },
      )
    ).status,
    403,
  );
  const signedOut = await invoke(logout, "/api/admin/logout", {});
  assert.equal(signedOut.headers.getSetCookie().length, 3);
});
test("oversized, invalid type and non-JSON payloads are rejected without mail", async () => {
  reset();
  assert.equal(
    (
      await invoke(request, "/api/intake/request", {
        ...cleanFields,
        "Additional Notes": "x".repeat(50000),
        submissionKey: randomUUID(),
      })
    ).status,
    413,
  );
  assert.equal(
    (
      await invoke(request, "/api/intake/request", {
        ...cleanFields,
        Phone: { nested: "x" },
        submissionKey: randomUUID(),
      })
    ).status,
    422,
  );
  assert.equal(
    (
      await invoke(request, "/api/intake/request", {}, "", {
        headers: { "Content-Type": "text/plain" },
      })
    ).status,
    415,
  );
  assert.equal(mails.length, 0);
});
test("worksheet removes credentials from nested history/export copies without touching original objects", async () => {
  const window = {};
  vm.runInNewContext(
    await readFile(
      new URL("../authority/worksheet-privacy.js", import.meta.url),
      "utf8",
    ),
    { window },
  );
  const original = {
    sections: [
      {
        fields: [
          { name: "Review password", value: sentinel },
          { name: "Description", value: "Public metadata" },
        ],
      },
    ],
    history: [
      {
        sections: [
          {
            fields: [
              { name: "Review username", value: "demo@example.invalid" },
              { name: "Review password", value: sentinel },
            ],
          },
        ],
      },
    ],
  };
  const clean = window.ADCWorksheetPrivacy.clean(original);
  assert.ok(!JSON.stringify(clean).includes(sentinel));
  assert.ok(!JSON.stringify(clean).includes("demo@example.invalid"));
  assert.ok(JSON.stringify(clean).includes("Public metadata"));
  assert.ok(JSON.stringify(original).includes(sentinel));
});
test("source forms no longer contain credential controls or inline scripts; worksheet uses new sanitized namespace", async () => {
  for (const path of [
    "services/ios-app-submission.html",
    "authority/intake.html",
  ]) {
    const text = await readFile(new URL("../" + path, import.meta.url), "utf8");
    assert.doesNotMatch(
      text,
      /<input[^>]*name="Review (?:Password|Username|password|username)"/,
    );
    assert.doesNotMatch(text, /<script>/);
  }
  const script = await readFile(
    new URL("../authority/local-authority.js", import.meta.url),
    "utf8",
  );
  assert.match(script, /adc_app_store_worksheets_v3/);
  assert.match(script, /privacy.clean\(records\)/);
  assert.doesNotMatch(script, /localStorage.removeItem/);
});

test("read-only intake scope cannot approve requests or send notifications", async () => {
  reset();
  const { id } = await createRequest();
  const cookie =
    "adc_intake=" +
    security.scopedToken(
      "intake-admin",
      { email: security.intakeAdminEmail, scopes: ["intake:read"] },
      3600000,
    );
  assert.equal(
    (
      await invoke(
        submissions,
        "/api/admin/submissions?type=requests",
        undefined,
        cookie,
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await invoke(
        decision,
        "/api/admin/decision",
        { id, decision: "approved" },
        cookie,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await invoke(
        retryNotice,
        "/api/admin/intake-notification",
        { requestId: id, kind: "request" },
        cookie,
      )
    ).status,
    403,
  );
});
test("mail-provider diagnostics and submitted values do not appear in returned errors", async () => {
  reset();
  mailFails = true;
  const messages = [];
  const original = console.error;
  console.error = (...values) => messages.push(values.join(" "));
  try {
    const response = await invoke(login, "/api/admin/login", {
      email: security.intakeAdminEmail,
    });
    assert.equal(response.status, 503);
    const text = await response.text();
    assert.ok(!text.includes("NEVER-LOG-THIS"));
    assert.ok(!messages.join(" ").includes("NEVER-LOG-THIS"));
  } finally {
    console.error = original;
  }
});

test("pending denial delivery can be retried without collecting or reactivating credentials", async () => {
  reset();
  const { id } = await createRequest();
  mailFails = true;
  let response = await invoke(
    decision,
    "/api/admin/decision",
    { id, decision: "denied" },
    adminCookie(),
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json()).notificationStatus, "pending");
  record(id).decidedAt = new Date(Date.now() - 61000).toISOString();
  mailFails = false;
  response = await invoke(
    decision,
    "/api/admin/decision",
    { id, decision: "denied" },
    adminCookie(),
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json()).notificationStatus, "sent");
  assert.equal(record(id).status, "denied");
  assert.equal(record(id).challenge, null);
});

test("unknown Admin emails receive a generic response without mail or access", async () => {
  reset();
  const response = await invoke(login, "/api/admin/login", {
    email: "unknown@example.invalid",
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).verificationRequired, true);
  assert.equal(mails.length, 0);
  const pending = response.headers.getSetCookie()[0].split(";")[0];
  assert.equal(
    (
      await invoke(
        verify,
        "/api/admin/intake-verify",
        { code: "000000" },
        pending,
      )
    ).status,
    401,
  );
  assert.equal(
    [...bucket("site:ios-intake-private-v2").keys()].filter((key) =>
      key.startsWith("admin-mailboxes/"),
    ).length,
    0,
  );
});
test("replacement Admin email code revokes earlier pending browser challenges", async () => {
  reset();
  const first = await invoke(login, "/api/admin/login", {
    email: security.intakeAdminEmail,
  });
  const oldPending = first.headers.getSetCookie()[0].split(";")[0],
    oldCode = mails.at(-1).text.match(/\b\d{6}\b/)[0];
  const row = [...bucket("site:ios-intake-private-v2").values()].find((x) =>
    x.id?.startsWith("login_"),
  );
  row.createdAt = Date.now() - 61000;
  const second = await invoke(login, "/api/admin/login", {
    email: security.intakeAdminEmail,
  });
  assert.equal(second.status, 200);
  const freshPending = second.headers.getSetCookie()[0].split(";")[0],
    freshCode = mails.at(-1).text.match(/\b\d{6}\b/)[0];
  assert.equal(
    (
      await invoke(
        verify,
        "/api/admin/intake-verify",
        { code: oldCode },
        oldPending,
      )
    ).status,
    401,
  );
  assert.equal(
    (
      await invoke(
        verify,
        "/api/admin/intake-verify",
        { code: freshCode },
        freshPending,
      )
    ).status,
    200,
  );
});
test("anonymous verification attempts cannot lock a legitimate issued challenge", async () => {
  reset();
  for (let i = 0; i < 6; i++)
    assert.equal(
      (await invoke(verify, "/api/admin/intake-verify", { code: "000000" }))
        .status,
      401,
    );
  const response = await invoke(login, "/api/admin/login", {
    email: security.intakeAdminEmail,
  });
  const pending = response.headers.getSetCookie()[0].split(";")[0],
    code = mails.at(-1).text.match(/\b\d{6}\b/)[0];
  assert.equal(
    (await invoke(verify, "/api/admin/intake-verify", { code }, pending))
      .status,
    200,
  );
});
test("Admin email codes have a five-attempt limit even when the correct code follows", async () => {
  reset();
  const response = await invoke(login, "/api/admin/login", {
    email: security.intakeAdminEmail,
  });
  const pending = response.headers.getSetCookie()[0].split(";")[0],
    code = mails.at(-1).text.match(/\b\d{6}\b/)[0];
  for (let i = 0; i < 5; i++)
    assert.equal(
      (
        await invoke(
          verify,
          "/api/admin/intake-verify",
          { code: "000000" },
          pending,
        )
      ).status,
      401,
    );
  assert.equal(
    (await invoke(verify, "/api/admin/intake-verify", { code }, pending))
      .status,
    429,
  );
});
test("the Admin page and script contain no password form control or password submit path", async () => {
  const html = await readFile(
      new URL("../admin/index.html", import.meta.url),
      "utf8",
    ),
    js = await readFile(
      new URL("../admin/intake-admin.js", import.meta.url),
      "utf8",
    );
  assert.doesNotMatch(html, /<input[^>]*(?:type|name)="password"/);
  assert.doesNotMatch(js, /elements\.password/);
  assert.match(html, /name="email" type="email"/);
});
