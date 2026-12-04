import { sendEmail } from "./_shared/email.mjs";
import {
  secureHandler,
  requireMethod,
  sameOrigin,
  readBody,
  intakeAdmin,
  assignedAdmin,
  readRequest,
  saveRequest,
  newCode,
  newID,
  codeDigest,
  privateJSON,
  IntakeError,
  limit,
} from "./_shared/intake-security.mjs";
export default secureHandler(async (req, context) => {
  requireMethod(req, "POST");
  sameOrigin(req);
  intakeAdmin(req);
  const body = await readBody(req, 2048);
  const entry = await readRequest(body.id);
  const record = entry.data;
  const admin = assignedAdmin(req, record, "intake:decide");
  if (!["approved", "denied"].includes(body.decision))
    throw new IntakeError(422, "Choose approve or deny.");
  if (record.application)
    throw new IntakeError(409, "This application is already submitted.");
  await limit(req, context, "intake-decision", admin.email, {
    limit: 20,
    windowMs: 60 * 60 * 1000,
  });
  if (
    record.status === "denied" &&
    body.decision === "denied" &&
    record.approvalDelivery === "sent"
  )
    return privateJSON({
      ok: true,
      status: "denied",
      notificationStatus: record.approvalDelivery || "pending",
    });
  if (
    record.status === body.decision &&
    record.approvalDelivery === "pending" &&
    Date.parse(record.decidedAt || "") > Date.now() - 60000
  ) {
    throw new IntakeError(
      429,
      "Wait one minute before retrying this decision email.",
    );
  }
  if (
    body.decision === "approved" &&
    record.challenge?.createdAt > Date.now() - 60000
  )
    throw new IntakeError(
      429,
      "Wait one minute before sending another approval code.",
    );
  const now = new Date().toISOString(),
    code = newCode(),
    generation = newID("session");
  const challenge =
    body.decision === "approved"
      ? {
          id: generation,
          digest: codeDigest(
            record.id,
            record.requesterEmail,
            generation,
            code,
          ),
          createdAt: Date.now(),
          expiresAt: Date.now() + 24 * 60 * 60 * 1000,
          usedAt: null,
        }
      : null;
  const next = {
    ...record,
    status: body.decision,
    decidedAt: now,
    challenge,
    intakeSession: null,
    approvalDelivery: "pending",
  };
  if (!(await saveRequest(record.id, next, entry.etag)))
    throw new IntakeError(
      409,
      "This intake changed. Refresh before trying again.",
    );
  const text =
    body.decision === "approved"
      ? [
          "Your iOS submission service request was approved.",
          "Open your private intake using this link:",
          `https://americandevcorp.com/services/ios-app-submission.html?request=${encodeURIComponent(record.id)}`,
          `Request reference: ${record.id}`,
          `Approval code: ${code}`,
          "This code expires in 24 hours and opens one 45-minute intake session. Use the same contact email as your request.",
          "Enter demo credentials directly in App Store Connect. Never send passwords or verification codes through intake notes or email.",
        ].join("\n")
      : [
          "Your iOS submission service request is not ready to move forward.",
          "You may submit a new request when the app and submission materials are ready.",
          `Request reference: ${record.id}`,
          "Any earlier approval code for this request is now revoked.",
        ].join("\n");
  let sent = false;
  try {
    sent =
      (
        await sendEmail({
          to: record.requesterEmail,
          subject:
            body.decision === "approved"
              ? "Your ADC application intake approval"
              : "Your ADC submission service request",
          text,
          idempotencyKey: `intake-v2-decision-${record.id}-${body.decision === "denied" ? "denied" : generation}`,
        })
      ).sent === true;
  } catch {}
  // Do not overwrite a newer approval or a submission while updating delivery metadata.
  const latest = await readRequest(record.id);
  if (
    latest.data.decidedAt === now &&
    latest.data.challenge?.id === challenge?.id
  )
    await saveRequest(
      record.id,
      { ...latest.data, approvalDelivery: sent ? "sent" : "pending" },
      latest.etag,
    );
  return privateJSON({
    ok: true,
    status: body.decision,
    notificationStatus: sent ? "sent" : "pending",
    message: sent
      ? "Decision email sent."
      : body.decision === "approved"
        ? "Decision saved. Email delivery is unavailable; send a new approval code when delivery is restored."
        : "Decision saved. Email delivery is unavailable; retry the decision email when delivery is restored.",
  });
});
export const config = { path: "/api/admin/decision" };
