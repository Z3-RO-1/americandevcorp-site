import {
  secureHandler,
  requireMethod,
  intakeAdmin,
  intakeStore,
  privateJSON,
  publicRecord,
  IntakeError,
} from "./_shared/intake-security.mjs";
export default secureHandler(async (req) => {
  requireMethod(req, "GET");
  const admin = intakeAdmin(req);
  const type = new URL(req.url).searchParams.get("type") || "requests";
  if (!["requests", "applications"].includes(type))
    throw new IntakeError(422, "Choose a supported inbox.");
  const store = intakeStore();
  const items = [];
  for await (const page of store.list({ prefix: "requests/", paginate: true }))
    for (const blob of page.blobs) {
      const record = await store.get(blob.key, { type: "json" });
      if (
        record?.assignedTo === admin.email &&
        (type === "requests" || record.application)
      )
        items.push(publicRecord(record, type));
    }
  items.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return privateJSON({ items });
});
export const config = { path: "/api/admin/submissions" };
