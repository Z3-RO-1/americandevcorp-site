import { deliverIntakeNotice } from "./_shared/intake-notifications.mjs";
import {
  secureHandler,
  requireMethod,
  sameOrigin,
  readBody,
  intakeAdmin,
  assignedAdmin,
  readRequest,
  privateJSON,
  limit,
  IntakeError,
} from "./_shared/intake-security.mjs";
export default secureHandler(async (req, context) => {
  requireMethod(req, "POST");
  sameOrigin(req);
  intakeAdmin(req);
  const body = await readBody(req, 2048);
  const entry = await readRequest(body.requestId);
  const admin = assignedAdmin(req, entry.data, "intake:decide");
  if (
    !["request", "application"].includes(body.kind) ||
    !entry.data.notifications?.[body.kind]
  )
    throw new IntakeError(422, "Choose a saved notification.");
  await limit(req, context, "intake-notification", admin.email, { limit: 20 });
  return privateJSON({
    ok: true,
    notificationStatus: await deliverIntakeNotice(body.requestId, body.kind),
  });
});
export const config = { path: "/api/admin/intake-notification" };
