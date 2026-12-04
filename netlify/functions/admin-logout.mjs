import {
  secureHandler,
  requireMethod,
  sameOrigin,
  privateJSON,
  authCookie,
} from "./_shared/intake-security.mjs";
export default secureHandler(async (req) => {
  requireMethod(req, "POST");
  sameOrigin(req);
  const response = privateJSON({ ok: true });
  for (const name of ["adc_admin", "adc_intake", "adc_intake_pending"])
    response.headers.append("Set-Cookie", authCookie(name, "", 0));
  return response;
});
export const config = { path: "/api/admin/logout" };
