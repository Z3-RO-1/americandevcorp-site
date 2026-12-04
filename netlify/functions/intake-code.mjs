import {
  secureHandler,
  requireMethod,
  sameOrigin,
  readBody,
  limit,
  emailValue,
  validEmail,
  codeDigest,
  equal,
  readRequest,
  saveRequest,
  newID,
  scopedToken,
  privateJSON,
  IntakeError,
  safeFields,
  requestFields,
} from "./_shared/intake-security.mjs";
export default secureHandler(async (req, context) => {
  requireMethod(req, "POST");
  sameOrigin(req);
  const body = await readBody(req, 2048);
  const email = emailValue(body.email);
  const id = body.requestId;
  const code = body.code;
  if (!validEmail(email) || typeof code !== "string" || !/^\d{6}$/.test(code))
    throw new IntakeError(
      401,
      "That approval is not available. Request a new approval email.",
    );
  await limit(req, context, "intake-code", email, { limit: 5 });
  const entry = await readRequest(id),
    record = entry.data,
    challenge = record.challenge;
  if (
    record.status !== "approved" ||
    record.requesterEmail !== email ||
    !challenge ||
    challenge.usedAt ||
    challenge.expiresAt <= Date.now() ||
    !equal(challenge.digest, codeDigest(id, email, challenge.id, code))
  )
    throw new IntakeError(
      401,
      "That approval is not available. Request a new approval email.",
    );
  const sessionID = newID("session"),
    expiresAt = Date.now() + 45 * 60 * 1000;
  const next = {
    ...record,
    challenge: { ...challenge, usedAt: new Date().toISOString() },
    intakeSession: { id: sessionID, expiresAt },
  };
  if (!(await saveRequest(id, next, entry.etag)))
    throw new IntakeError(
      401,
      "That approval has changed or was already opened. Request a new approval email.",
    );
  const intakeToken = scopedToken(
    "intake-submit",
    { requestId: id, email, sessionID },
    45 * 60 * 1000,
  );
  return privateJSON({
    ok: true,
    requestId: id,
    intakeToken,
    expiresAt,
    prefill: safeFields(record.fields, requestFields),
  });
});
export const config = { path: "/api/intake/code" };
