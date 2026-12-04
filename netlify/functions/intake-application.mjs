import { deliverIntakeNotice } from "./_shared/intake-notifications.mjs";
import {
  secureHandler,
  requireMethod,
  sameOrigin,
  readBody,
  fieldsError,
  applicationFields,
  safeFields,
  readScopedToken,
  keyedHash,
  limit,
  updateRequest,
  privateJSON,
  IntakeError,
  newID,
} from "./_shared/intake-security.mjs";
export default secureHandler(async (req, context) => {
  requireMethod(req, "POST");
  sameOrigin(req);
  const body = await readBody(req);
  if (
    Object.keys(body).some(
      (k) => !["requestId", "intakeToken", "fields"].includes(k),
    )
  )
    throw new IntakeError(
      422,
      "Reload the updated intake form before submitting.",
    );
  const error = fieldsError(body.fields, applicationFields);
  if (error) throw new IntakeError(422, error);
  const session = readScopedToken(body.intakeToken, "intake-submit");
  if (!session || session.requestId !== body.requestId)
    throw new IntakeError(
      401,
      "Open a new approval email to continue this intake.",
    );
  const fields = safeFields(body.fields, applicationFields);
  if (
    fields.Email !== session.email ||
    !fields["Full Application Name"] ||
    !fields.Description ||
    !fields["Version Number"]
  )
    throw new IntakeError(
      422,
      "Enter the matching contact email, app name, version and description.",
    );
  if (
    fields["Sign In Required"] === "Yes" &&
    ![
      "Entered directly in App Store Connect",
      "Demo mode; instructions provided",
      "Secure handoff arranged separately",
    ].includes(fields["Review Access Method"])
  )
    throw new IntakeError(
      422,
      "Choose how App Review will access your demo. Do not include credentials.",
    );
  await limit(req, context, "intake-submit", session.email, { limit: 15 });
  const digest = keyedHash(JSON.stringify(fields));
  const id = newID("app");
  const record = await updateRequest(session.requestId, (row) => {
    if (
      row.requesterEmail !== session.email ||
      row.intakeSession?.id !== session.sessionID ||
      row.intakeSession.expiresAt <= Date.now() ||
      !["approved", "submitted"].includes(row.status)
    )
      throw new IntakeError(401, "This approval is no longer available.");
    if (row.application) {
      if (row.application.payloadDigest === digest) return null;
      throw new IntakeError(
        409,
        "This application is already saved. Contact ADC to request a change.",
      );
    }
    return {
      ...row,
      status: "submitted",
      application: {
        id,
        createdAt: new Date().toISOString(),
        fields,
        payloadDigest: digest,
      },
      notifications: {
        ...row.notifications,
        application: { status: "pending" },
      },
    };
  });
  const notificationStatus = await deliverIntakeNotice(
    record.id,
    "application",
  );
  return privateJSON({
    ok: true,
    id: record.application.id,
    saved: true,
    notificationStatus,
  });
});
export const config = { path: "/api/intake/application" };
