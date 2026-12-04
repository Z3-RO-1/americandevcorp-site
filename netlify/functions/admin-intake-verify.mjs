import { createToken } from "./_shared/auth.mjs";
import {
  secureHandler,
  requireMethod,
  sameOrigin,
  readBody,
  limit,
  intakeAdminEmail,
  keyedHash,
  cookie,
  readScopedToken,
  codeDigest,
  equal,
  scopedToken,
  authCookie,
  intakeStore,
  privateJSON,
  IntakeError,
} from "./_shared/intake-security.mjs";
export default secureHandler(async (req, context) => {
  requireMethod(req, "POST");
  sameOrigin(req);
  const body = await readBody(req, 2048);
  const pending = readScopedToken(
    cookie(req, "adc_intake_pending"),
    "intake-admin-pending",
  );
  if (
    !pending ||
    pending.email !== intakeAdminEmail ||
    typeof body.code !== "string" ||
    !/^\d{6}$/.test(body.code)
  )
    throw new IntakeError(
      401,
      "That verification is not available. Start sign-in again.",
    );
  // An anonymous request cannot exhaust a legitimate browser's challenge budget.
  await limit(req, context, "intake-admin-code", pending.id, { limit: 5 });
  const store = intakeStore(),
    key = "admin-mailboxes/" + keyedHash(pending.email),
    entry = await store.getWithMetadata(key, { type: "json" }),
    row = entry?.data;
  if (
    !entry?.etag ||
    !row ||
    row.usedAt ||
    row.expiresAt <= Date.now() ||
    row.email !== intakeAdminEmail ||
    row.id !== pending.id ||
    !equal(row.digest, codeDigest(row.id, row.email, row.id, body.code))
  )
    throw new IntakeError(
      401,
      "That verification is not available. Start sign-in again.",
    );
  if (
    !(
      await store.setJSON(
        key,
        { ...row, usedAt: new Date().toISOString() },
        { onlyIfMatch: entry.etag },
      )
    ).modified
  )
    throw new IntakeError(
      401,
      "That verification was already used. Start sign-in again.",
    );
  const token = scopedToken(
    "intake-admin",
    {
      email: intakeAdminEmail,
      scopes: ["intake:read", "intake:decide"],
      verifiedAt: Date.now(),
    },
    60 * 60 * 1000,
  );
  const response = privateJSON({ ok: true });
  response.headers.append("Set-Cookie", authCookie("adc_intake", token, 3600));
  response.headers.append(
    "Set-Cookie",
    authCookie("adc_intake_pending", "", 0),
  );
  // Retain the existing analytics login only after verified intake Admin sign-in.
  response.headers.append(
    "Set-Cookie",
    authCookie("adc_admin", await createToken(), 3600),
  );
  return response;
});
export const config = { path: "/api/admin/intake-verify" };
