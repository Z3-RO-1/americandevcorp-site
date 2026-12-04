import { randomBytes, randomUUID, timingSafeEqual, createHash } from "node:crypto";
import { verifyAuthenticationResponse, verifyRegistrationResponse } from "@simplewebauthn/server";
import { json } from "./json.mjs";

export const directoryAdminEmail = "gilbert.aguirre.office@gmail.com";
const rpID = "americandevcorp.com";
const origin = "https://" + rpID;
const stateKey = "directory-admin/security-v1";
const userID = createHash("sha256").update("business-directory-admin:" + directoryAdminEmail).digest("base64url");
const initial = { epoch: "initial", credential: null, required: false };
const invalid = () => json({ error: "Admin verification did not complete. Please try again." }, { status: 401 });
const stale = () => json({ error: "Security settings changed. Sign in again and retry." }, { status: 409 });
const noAccess = () => json({ error: "Full admin sign-in is required." }, { status: 403 });
const normalized = value => typeof value === "string" ? value.trim().toLowerCase() : "";
const hash = value => createHash("sha256").update(value).digest();
const match = (a, b) => typeof a === "string" && typeof b === "string" && timingSafeEqual(hash(a), hash(b));

export function createDirectoryAdminSecurity({ store, issueToken, limit, passwordMatches, setupKey, now = Date.now,
  registrationVerifier = verifyRegistrationResponse, authenticationVerifier = verifyAuthenticationResponse }) {
  async function read() {
    const saved = await store().getWithMetadata(stateKey, { type: "json" });
    if (saved && !saved.etag) throw new Error("Admin state requires conditional storage.");
    return { current: saved?.data || initial, etag: saved?.etag };
  }

  const update = (record, next) => store().setJSON(stateKey, next,
    record.etag ? { onlyIfMatch: record.etag } : { onlyIfNew: true });
  const fullAdmin = token => token?.role === "admin" && token.email === directoryAdminEmail && token.review_only !== true;
  function matchesState(token, state) {
    if (!fullAdmin(token)) return false;
    return (token.directory_admin_epoch || "initial") === state.epoch
      && (!state.required || (fullAdmin(token) && token.directory_admin_method === "passkey"));
  }
  async function issue(state, method) {
    return issueToken("admin", { email: directoryAdminEmail, directory_admin_epoch: state.epoch, directory_admin_method: method });
  }
  async function challenge(kind, epoch) {
    const key = randomUUID(), value = randomBytes(32).toString("base64url");
    await store().setJSON("directory-admin/challenge/" + key,
      { kind, epoch, value, expires: now() + 5 * 60_000 }, { onlyIfNew: true });
    return { ok: true, challenge_id: key, challenge: value, rp_id: rpID, user_id: userID };
  }
  async function consume(payload, kind, epoch) {
    if (typeof payload.challenge_id !== "string" || !/^[0-9a-f-]{36}$/.test(payload.challenge_id)) return null;
    const key = "directory-admin/challenge/" + payload.challenge_id;
    const saved = await store().getWithMetadata(key, { type: "json" });
    const data = saved?.data;
    if (!saved?.etag || !data || data.used || data.kind !== kind || data.epoch !== epoch || data.expires <= now()) return null;
    const claimed = await store().setJSON(key, { ...data, used: true }, { onlyIfMatch: saved.etag });
    return claimed.modified ? data.value : null;
  }
  function assertion(payload, type) {
    const value = payload.credential;
    if (!value || typeof value !== "object" || value.id !== value.rawId || value.type !== "public-key"
      || typeof value.id !== "string" || value.id.length > 2048 || !value.response) return null;
    const fields = type === "register" ? ["clientDataJSON", "attestationObject"] : ["clientDataJSON", "authenticatorData", "signature"];
    if (!fields.every(key => typeof value.response[key] === "string" && value.response[key].length <= 32768)) return null;
    return value;
  }

  return {
    async allows(token) {
      return fullAdmin(token) && matchesState(token, (await read()).current);
    },
    async passwordSession() {
      const { current } = await read();
      return current.required ? json({ error: "Use your passkey to sign in as admin." }, { status: 403 })
        : json({ ok: true, email: directoryAdminEmail, admin_token: await issue(current, "password") });
    },
    async action(payload, token, ip) {
      const action = payload.action;
      if (typeof action !== "string" || !["status", "register", "register-finish", "sign-in", "sign-in-finish",
        "activate", "activate-finish", "revoke-all"].includes(action)) return invalid();
      const auth = action === "sign-in" || action === "sign-in-finish";
      if (!auth && !fullAdmin(token)) return noAccess();
      if (action !== "status") {
        const limited = await limit("directory-admin-security-network", ip || "unknown", { limit: 24, windowMs: 5 * 60_000 })
          || await limit("directory-admin-security-" + action, directoryAdminEmail, { limit: 6, windowMs: 5 * 60_000 });
        if (limited) return limited;
      }
      const saved = await read();
      const state = saved.current;
      if (!auth && !matchesState(token, state)) return noAccess();
      if (auth && normalized(payload.email) !== directoryAdminEmail) return invalid();
      if (action === "status") return json({ ok: true, enrolled: Boolean(state.credential), required: state.required, setup_enabled: Boolean(setupKey()) });
      if (action === "revoke-all") {
        const result = await update(saved, { ...state, epoch: randomUUID() });
        return result.modified ? json({ ok: true }) : stale();
      }
      if (action === "register" || action === "register-finish") {
        const key = setupKey();
        if (state.required || typeof key !== "string" || key.length < 32) return noAccess();
        if (!match(payload.setup_key, key) || typeof payload.password !== "string" || !passwordMatches(payload.password)) return invalid();
        if (action === "register") return json(await challenge("register", state.epoch));
        const response = assertion(payload, "register");
        const expectedChallenge = response && await consume(payload, "register", state.epoch);
        if (!expectedChallenge) return invalid();
        let result;
        try {
          result = await registrationVerifier({ response, expectedChallenge, expectedOrigin: origin, expectedRPID: rpID,
            requireUserVerification: true, supportedAlgorithmIDs: [-7] });
        } catch { return invalid(); }
        const credential = result.registrationInfo?.credential;
        if (!result.verified || !credential) return invalid();
        const next = { ...state, epoch: randomUUID(),
          credential: { id: credential.id, publicKey: Buffer.from(credential.publicKey).toString("base64url"), counter: credential.counter } };
        const write = await update(saved, next);
        if (!write.modified) return stale();
        return json({ ok: true, email: directoryAdminEmail, admin_token: await issue(next, "password") });
      }
      if (!state.credential || (action.startsWith("activate") && state.required)) return invalid();
      const kind = auth ? "sign-in" : "activate";
      if (action === kind) return json({ ...await challenge(kind, state.epoch), credential_id: state.credential.id });
      const response = assertion(payload, "assert");
      if (response?.id !== state.credential.id || (response.response.userHandle && response.response.userHandle !== userID)) return invalid();
      const expectedChallenge = await consume(payload, kind, state.epoch);
      if (!expectedChallenge) return invalid();
      let result;
      try {
        const { publicKey, ...identity } = state.credential;
        result = await authenticationVerifier({ response, expectedChallenge, expectedOrigin: origin, expectedRPID: rpID,
          requireUserVerification: true, credential: { ...identity, publicKey: new Uint8Array(Buffer.from(publicKey, "base64url")) } });
      } catch { return invalid(); }
      if (!result.verified || !result.authenticationInfo?.userVerified) return invalid();
      const next = { ...state, credential: { ...state.credential, counter: result.authenticationInfo.newCounter } };
      if (!auth) {
        next.epoch = randomUUID();
        next.required = true;
      }
      const write = await update(saved, next);
      if (!write.modified) return stale();
      return json({ ok: true, email: directoryAdminEmail, admin_token: await issue(next, "passkey") });
    }
  };
}
