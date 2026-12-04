import { deliverIntakeNotice } from "./_shared/intake-notifications.mjs";
import {
  secureHandler,
  requireMethod,
  sameOrigin,
  readBody,
  fieldsError,
  requestFields,
  safeFields,
  validEmail,
  intakeStore,
  intakeAdminEmail,
  keyedHash,
  limit,
  privateJSON,
  IntakeError,
} from "./_shared/intake-security.mjs";
export default secureHandler(async (req, context) => {
  requireMethod(req, "POST");
  sameOrigin(req);
  const body = await readBody(req);
  const { submissionKey, ...fields } = body;
  const error = fieldsError(fields, requestFields);
  if (error) throw new IntakeError(422, error);
  if (
    typeof submissionKey !== "string" ||
    !/^[a-f0-9-]{36}$/.test(submissionKey)
  )
    throw new IntakeError(422, "Reload the form before submitting.");
  const safe = safeFields(fields, requestFields);
  if (
    !safe["Full Name"] ||
    !safe["App Name or Working Title"] ||
    !validEmail(safe.Email)
  )
    throw new IntakeError(422, "Enter your name, email address and app name.");
  await limit(req, context, "intake-request", safe.Email, {
    limit: 5,
    windowMs: 60 * 60 * 1000,
  });
  const id = "req_" + keyedHash("submission:" + submissionKey);
  const now = new Date().toISOString();
  const payloadDigest = keyedHash(JSON.stringify(safe));
  const record = {
    id,
    version: 2,
    type: "request",
    status: "new",
    createdAt: now,
    appName: safe["App Name or Working Title"],
    requesterEmail: safe.Email,
    assignedTo: intakeAdminEmail,
    fields: safe,
    payloadDigest,
    notifications: { request: { status: "pending" } },
  };
  const result = await intakeStore().setJSON("requests/" + id, record, {
    onlyIfNew: true,
  });
  if (!result.modified) {
    const prior = await intakeStore().get("requests/" + id, { type: "json" });
    if (prior?.payloadDigest !== payloadDigest)
      throw new IntakeError(
        409,
        "This request was already submitted. Start a new form for different details.",
      );
  }
  const notificationStatus = await deliverIntakeNotice(id, "request");
  return privateJSON({ ok: true, id, saved: true, notificationStatus });
});
export const config = { path: "/api/intake/request" };
