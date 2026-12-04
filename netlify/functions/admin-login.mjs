import { sendEmail } from "./_shared/email.mjs";
import {
  secureHandler,
  requireMethod,
  sameOrigin,
  readBody,
  limit,
  intakeAdminEmail,
  emailValue,
  validEmail,
  keyedHash,
  newID,
  newCode,
  codeDigest,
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
  const email = emailValue(body.email);
  if (!validEmail(email) || Object.keys(body).some((key) => key !== "email"))
    throw new IntakeError(
      422,
      "Enter your Admin email address. Password sign-in is no longer used; reload this page.",
    );
  await limit(req, context, "intake-admin-email-request", email, { limit: 3 });
  const id = newID("login"),
    code = newCode(),
    expiresAt = Date.now() + 10 * 60 * 1000;
  // Unknown addresses receive the same envelope but never create a login or send mail.
  // The code verifier separately checks the configured administrator and mailbox challenge.
  if (email === intakeAdminEmail) {
    const store = intakeStore(),
      key = "admin-mailboxes/" + keyedHash(email),
      entry = await store.getWithMetadata(key, { type: "json" });
    if (entry?.data?.createdAt > Date.now() - 60000)
      throw new IntakeError(
        429,
        "Wait one minute before requesting another sign-in code.",
      );
    if (entry && !entry.etag)
      throw new Error("Admin login requires conditional storage");
    const row = {
      id,
      email,
      digest: codeDigest(id, email, id, code),
      createdAt: Date.now(),
      expiresAt,
      usedAt: null,
    };
    const result = await store.setJSON(
      key,
      row,
      entry ? { onlyIfMatch: entry.etag } : { onlyIfNew: true },
    );
    if (!result.modified)
      throw new IntakeError(
        429,
        "A sign-in code was just requested. Please try again later.",
      );
    let sent = false;
    try {
      sent =
        (
          await sendEmail({
            to: email,
            subject: "Your ADC intake Admin sign-in code",
            text: [
              "Use this code only on the ADC Admin sign-in screen:",
              code,
              "The code expires in 10 minutes. Do not send this code to anyone.",
            ].join("\n"),
          })
        ).sent === true;
    } catch {}
    if (!sent) {
      const latest = await store.getWithMetadata(key, { type: "json" });
      if (latest?.data?.id === id && latest.etag)
        await store.setJSON(
          key,
          {
            ...latest.data,
            digest: "",
            expiresAt: Date.now() - 1,
            delivery: "failed",
          },
          { onlyIfMatch: latest.etag },
        );
      throw new IntakeError(
        503,
        "The sign-in email could not be delivered. Please try again later.",
      );
    }
  }
  const pending = scopedToken(
    "intake-admin-pending",
    { id, email },
    10 * 60 * 1000,
  );
  return privateJSON(
    {
      ok: true,
      verificationRequired: true,
      message: "If this email is authorized, a sign-in code has been sent.",
    },
    {
      headers: { "Set-Cookie": authCookie("adc_intake_pending", pending, 600) },
    },
  );
});
export const config = { path: "/api/admin/login" };
