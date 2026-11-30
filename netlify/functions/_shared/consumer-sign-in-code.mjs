import { randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { json } from "./json.mjs";

const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const normalizedEmail = value => typeof value === "string" ? value.trim().toLowerCase() : "";
const noStore = {headers:{"Cache-Control":"no-store"}};
const invalid = () => json({error:"That code is invalid or expired. Request a new code and try again."},{...noStore,status:401});

export function createConsumerSignInCodes({store, accountForEmail, session, keyFor, digest, limit, send, now=Date.now,
  generateCode=()=>String(randomInt(1_000_000)).padStart(6,"0")}) {
  return {
    async request(payload,ip) {
      const email=normalizedEmail(payload.email);
      if (email.length>254 || !validEmail.test(email)) return json({error:"Enter a valid email address."},{...noStore,status:400});
      const throttled=(ip && await limit("consumer-code-request-network",ip,{limit:20,windowMs:60_000}))
        || await limit("consumer-code-request",email,{limit:1,windowMs:60_000});
      if (throttled) return throttled;
      const response=()=>json({ok:true},noStore);
      const account=await accountForEmail(email);
      if (!account) return response();
      const key=await keyFor(email);
      const id=randomUUID();
      const code=generateCode();
      const challenge={id,digest:await digest(email,id,code),expiresAt:now()+15*60_000,used:false,credentialVersion:account.payload?.credential_version || account.id};
      await store().setJSON(key,challenge);
      let delivered=false;
      try {
        const result=await send({to:email,subject:"Your Business Directory customer sign-in code",
          text:`Your customer sign-in code is ${code}. It expires in 15 minutes and can be used once.\n\nIf you did not request this, ignore this email.`});
        delivered=result?.sent===true;
      } catch { console.error("Customer sign-in code email failed."); }
      if (!delivered) {
        const stored=await store().getWithMetadata(key,{type:"json"});
        if (stored?.etag && stored.data?.id===id) await store().setJSON(key,{...challenge,used:true},{onlyIfMatch:stored.etag});
      }
      return response();
    },
    async verify(payload,ip) {
      const email=normalizedEmail(payload.email);
      const code=typeof payload.code==="string" ? payload.code.trim() : "";
      if (email.length>254 || !validEmail.test(email) || !/^\d{6}$/.test(code)) return invalid();
      const throttled=(ip && await limit("consumer-code-verify-network",ip,{limit:40}))
        || await limit("consumer-code-verify",email,{limit:5});
      if (throttled) return throttled;
      const key=await keyFor(email);
      const stored=await store().getWithMetadata(key,{type:"json"});
      const challenge=stored?.data;
      if (!stored?.etag || !challenge || challenge.used || challenge.expiresAt<=now()) return invalid();
      const actual=Buffer.from(await digest(email,challenge.id,code),"utf8");
      const expected=Buffer.from(challenge.digest,"utf8");
      if (actual.length!==expected.length || !timingSafeEqual(actual,expected)) return invalid();
      const account=await accountForEmail(email);
      if (!account || challenge.credentialVersion!==(account.payload?.credential_version || account.id)) return invalid();
      const claimed=await store().setJSON(key,{...challenge,used:true},{onlyIfMatch:stored.etag});
      if (!claimed.modified) return invalid();
      return session(account);
    }
  };
}
