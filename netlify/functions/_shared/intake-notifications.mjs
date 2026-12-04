import { sendEmail } from "./email.mjs";
import { intakeAdminEmail, newID, updateRequest } from "./intake-security.mjs";

// The outbox contains delivery metadata only. Message bodies never include form fields.
export async function deliverIntakeNotice(id, kind) {
  if (!["request", "application"].includes(kind))
    throw new Error("Unsupported intake notification");
  const lease = newID("session");
  let claimed = false;
  const row = await updateRequest(id, (record) => {
    const notice = record.notifications?.[kind];
    if (
      !notice ||
      notice.status === "sent" ||
      (notice.status === "sending" && notice.leaseUntil > Date.now())
    )
      return null;
    claimed = true;
    return {
      ...record,
      notifications: {
        ...record.notifications,
        [kind]: {
          ...notice,
          status: "sending",
          lease,
          leaseUntil: Date.now() + 60000,
        },
      },
    };
  });
  if (!claimed || row.notifications?.[kind]?.lease !== lease)
    return row.notifications?.[kind]?.status || "pending";
  let sent = false;
  try {
    const result = await sendEmail({
      to: intakeAdminEmail,
      subject:
        kind === "application"
          ? "New application intake received"
          : "New iOS submission service request",
      text: [
        kind === "application"
          ? "A detailed application intake was saved."
          : "A service request was saved.",
        `Intake reference: ${id}`,
        "Sign in and verify your email to view the private intake inbox:",
        "https://americandevcorp.com/admin/",
        "Do not forward passwords, verification codes or secret-sharing links by email.",
      ].join("\n"),
      idempotencyKey: `intake-v2-${id}-${kind}`,
    });
    sent = result.sent === true;
  } catch {
    /* Values and provider diagnostics must never enter logs or receipts. */
  }
  await updateRequest(id, (record) => {
    if (record.notifications?.[kind]?.lease !== lease) return null;
    return {
      ...record,
      notifications: {
        ...record.notifications,
        [kind]: {
          status: sent ? "sent" : "pending",
          updatedAt: new Date().toISOString(),
        },
      },
    };
  });
  return sent ? "sent" : "pending";
}
