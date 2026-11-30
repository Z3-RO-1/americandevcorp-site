import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { businessID, newBusinessID } from "./directory-businesses.mjs";
import { json } from "./json.mjs";

export const sponsorshipCapacity = 1000;
export const ownerConsentVersion = "directory-owner-consent-2026-11-v1";
const rosterKey = "sponsored-owner-roster-v1";
const minute = 60_000;
const emailOf = value => typeof value === "string" ? value.trim().toLowerCase() : "";
const validEmail = value => value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const nameKey = value => value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
const hash = value => createHash("sha256").update(value).digest("hex");
const secure = () => randomBytes(32).toString("base64url");
const failure = () => json({error:"The code or setup link is invalid or expired. Start again from Owner sign-in."},{status:401});
const out = row => ({position:row.position,business_id:row.id,business_name:row.name,email:row.email,
  state:row.claimed ? "claimed" : row.revoked ? "revoked" : row.sent ? "sent" : "reserved",expires_at:row.expiresAt});

export function ownerConsent(input, acceptedAt, email) {
  if (input.consent_version !== ownerConsentVersion || input.authority_confirmed !== true || input.listing_permission !== true ||
    input.terms_accepted !== true || typeof input.marketing_permission !== "boolean") return null;
  return { version:ownerConsentVersion, accepted_at:new Date(acceptedAt).toISOString(), email,
    authority_confirmed:true, listing_permission:true, terms_accepted:true, marketing_permission:input.marketing_permission };
}

export function createSponsorshipRoster({ store, secret, limit, send, conflicts, enroll, issue,
  eligibleEmail = () => true, now = Date.now }) {
  const sign = (purpose, value) => createHmac("sha256",secret()).update(purpose + ":" + value).digest("hex");
  const matches = (a,b) => /^[a-f0-9]{64}$/.test(a || "") && /^[a-f0-9]{64}$/.test(b || "")
    && timingSafeEqual(Buffer.from(a,"hex"),Buffer.from(b,"hex"));
  const active = row => row && !row.revoked && !row.claimed && row.expiresAt > now();
  const read = () => store().getWithMetadata(rosterKey,{type:"json"});
  async function edit(change) {
    for (let attempt = 0; attempt < 10; attempt++) {
      const before = await read();
      const rows = before?.data?.rows || [];
      const result = change(rows);
      if (!result.rows) return result;
      const write = await store().setJSON(rosterKey,{rows:result.rows},
        before?.etag ? {onlyIfMatch:before.etag} : {onlyIfNew:true});
      if (write.modified) return result;
    }
    return {error:"The roster changed. Reload and try again.",status:409};
  }
  async function find(email) {
    return (await read())?.data?.rows?.find(row => row.email === email);
  }
  function otpKey(email) { return "sponsored-owner-code/" + hash(email); }
  async function setup(data) {
    const token = secure();
    await store().setJSON("sponsored-owner-setup/" + hash(token),{...data,expiresAt:now()+30*minute},{onlyIfNew:true});
    return token;
  }
  async function sendInvite(row, code) {
    let sent;
    try {
      sent = await send({to:row.email,subject:"Your Business Directory sponsorship invitation",
        text:`You are invited to set up ${row.name} on The Business Directory with sponsored hosting.\n\nOpen the latest iPhone app and choose Sign In > Owner. Verify this email address, then enter sponsorship code ${code}. Your Business ID is ${row.id}. No purchase is required. Your storefront is not published until you give permission and we review it. This invitation expires in 30 days.\n\nAmerican Dev Corp`});
    } catch { sent = null; }
    return sent?.sent === true;
  }

  return {
    async list() {
      const rows = ((await read())?.data?.rows || []).filter(row => eligibleEmail(row.email));
      return json({ok:true,capacity:sponsorshipCapacity,available:sponsorshipCapacity-rows.length,
        invitations:rows.map(row => ({...out(row),state:active(row) || row.claimed || row.revoked ? out(row).state : "expired"}))});
    },
    async reserved(email) { return eligibleEmail(emailOf(email)) && active(await find(emailOf(email))); },
    async invite(input) {
      const email = emailOf(input.email);
      const name = typeof input.business_name === "string" ? input.business_name.trim() : "";
      if (!validEmail(email) || !name || name.length > 150) return json({error:"Enter a business name and a valid owner email."},{status:400});
      if (!eligibleEmail(email)) return json({error:"This email is not enabled for the sponsorship pilot."},{status:403});
      if (await conflicts(email,name)) return json({error:"That email or business already has a listing."},{status:409});
      const code = randomBytes(8).toString("hex").toUpperCase();
      const id = newBusinessID();
      const result = await edit(rows => {
        const current = rows.find(row => row.email === email);
        if (current?.claimed) return {error:"This invitation was already claimed.",status:409};
        if (current?.claiming && current.claimingUntil > now()) return {error:"This invitation is currently being claimed.",status:409};
        if (rows.some(row => row !== current && active(row) && nameKey(row.name) === nameKey(name))) {
          return {error:"This business already has a pending invitation.",status:409};
        }
        if (!current && rows.some(row => row.id === id)) return {error:"Try assigning this invitation again.",status:409};
        if (!current && rows.length >= sponsorshipCapacity) return {error:"All sponsorship positions are assigned.",status:409};
        const row = { id:current?.id || id, position:current?.position || rows.length+1, email,name,expiresAt:now()+30*24*60*minute,
          inviteHash:sign("invite",email + ":" + code) };
        return {row,rows:current ? rows.map(item=>item.id===row.id ? row : item) : [...rows,row]};
      });
      if (!result.row) return json({error:result.error},{status:result.status});
      const sent = await sendInvite(result.row,code.match(/.{4}/g).join("-"));
      if (sent) await edit(rows => ({rows:rows.map(row=>row.inviteHash===result.row.inviteHash ? {...row,sent:true} : row)}));
      return json({ok:true,sent,invitation:out({...result.row,sent})});
    },
    async revoke(id) {
      const result = await edit(rows => {
        const row = rows.find(entry=>entry.id===businessID(id));
        if (!row || !eligibleEmail(row.email) || row.claimed || (row.claiming && row.claimingUntil > now())) {
          return {error:"Only unclaimed invitations can be revoked.",status:409};
        }
        return {rows:rows.map(item=>item===row ? {...item,revoked:true} : item)};
      });
      return result.error ? json({error:result.error},{status:result.status}) : json({ok:true});
    },
    async requestCode(email) {
      if (!eligibleEmail(email)) return;
      const invite = await find(email);
      if (!active(invite) || !invite.sent) return;
      const code = String(randomInt(1_000_000)).padStart(6,"0");
      const nonce = secure();
      const key = otpKey(email);
      await store().setJSON(key,{hash:sign("otp",nonce + ":" + code),nonce,inviteHash:invite.inviteHash,expiresAt:now()+10*minute});
      try {
        if (!(await send({to:email,subject:"Your Business Directory owner verification code",
          text:`Your owner verification code is ${code}. It expires in 10 minutes. Use your separate sponsorship invitation code after verifying. If you did not request this, ignore this message.`})).sent) throw new Error();
      } catch {
        const saved = await store().getWithMetadata(key,{type:"json"});
        if (saved?.etag && saved.data.nonce===nonce) await store().setJSON(key,{...saved.data,used:true},{onlyIfMatch:saved.etag});
      }
    },
    async verifyCode(email, code) {
      if (!eligibleEmail(email)) return null;
      const invite = await find(email);
      if (!active(invite)) return null;
      const key = otpKey(email);
      const saved = await store().getWithMetadata(key,{type:"json"});
      const proof = saved?.data;
      if (!saved?.etag || !proof || proof.used || proof.expiresAt<=now() || proof.inviteHash!==invite.inviteHash ||
        !matches(proof.hash,sign("otp",proof.nonce + ":" + code))) return null;
      if (!(await store().setJSON(key,{...proof,used:true},{onlyIfMatch:saved.etag})).modified) return null;
      return {ok:true,email,storefront_name:invite.name,business_id:invite.id,invite_required:true,
        setup_token:await setup({email,inviteHash:invite.inviteHash,id:invite.id,name:invite.name})};
    },
    async claim(input, ip) {
      if (typeof input.setup_token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(input.setup_token)) return failure();
      const network = await limit("sponsor-claim-network",ip || "unknown",{limit:30});
      if (network) return network;
      const pending = await store().get("sponsored-owner-setup/" + hash(input.setup_token),{type:"json"});
      if (!pending || pending.expiresAt<=now() || !eligibleEmail(pending.email)) return failure();
      const limited = await limit("sponsor-claim-owner",pending.email,{limit:8});
      if (limited) return limited;
      const code = typeof input.invite_code === "string" ? input.invite_code.replace(/[-\s]/g,"").toUpperCase() : "";
      const consent = ownerConsent(input,now(),pending.email);
      if (!consent) return json({error:"Review the current agreements before creating the storefront."},{status:400});
      if (!/^[A-F0-9]{16}$/.test(code) || !matches(pending.inviteHash,sign("invite",pending.email + ":" + code))) return failure();
      const attempt = hash(input.setup_token);
      const lock = await edit(rows => {
        const row = rows.find(item=>item.id===pending.id);
        if (!active(row) || row.inviteHash!==pending.inviteHash || (row.claiming && row.claimingUntil>now())) {
          return {error:"This invitation is no longer available. Sign in as an owner or contact support.",status:409};
        }
        return {row,rows:rows.map(item=>item===row ? {...item,claiming:attempt,claimingUntil:now()+minute} : item)};
      });
      if (lock.error) return json({error:lock.error},{status:lock.status});
      let host;
      try { host = await enroll(input,lock.row,consent); }
      catch {
        await edit(rows=>({rows:rows.map(row=>row.claiming===attempt ? {...row,claiming:null} : row)}));
        return json({error:"Setup is temporarily unavailable. Please try again."},{status:503});
      }
      if (!host) {
        await edit(rows=>({rows:rows.map(row=>row.claiming===attempt ? {...row,claiming:null} : row)}));
        return json({error:"Check all business details or contact support if the business already exists."},{status:400});
      }
      const finalized = await edit(rows=>({rows:rows.map(row=>row.claiming===attempt ? {...row,claiming:null,claimed:true} : row)}));
      if (finalized.error) return json({error:"Your listing was created. Return to Owner sign-in."},{status:409});
      return json({ok:true,email:host.email,storefront_name:host.business_name,store_host_token:await issue(host)});
    }
  };
}
