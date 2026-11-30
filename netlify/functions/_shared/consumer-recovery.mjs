import { json } from './json.mjs';

// Dependency injection keeps recovery tests completely separate from live accounts/mail.
export function createConsumerRecovery({store, accountForEmail, hash, credential, passwordError, send, now = Date.now, code = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('')}) {
  const generic = () => json({ok:true, message:'If this email has an account, a recovery code has been sent. Codes expire after 15 minutes.'});
  const emailFor = payload => String(payload.email || '').trim().toLowerCase();
  const keyFor = async email => `consumer-recovery/${await hash(email)}`;
  return {
    async request(payload) {
      const email = emailFor(payload);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({error:'Enter a valid email address.'}, {status:400});
      const key = await keyFor(email);
      const slot = `${key}/request-${Math.floor(now()/60000)}`;
      const gate = await store.setJSON(slot, {requestedAt:now()}, {onlyIfNew:true});
      if (!gate.modified) return generic();
      const secret = code();
      const record = {requestedAt:now(), expiresAt:now()+15*60*1000, id:crypto.randomUUID(), used:false, codeHash:await hash(`${email}:${secret}`)};
      await store.setJSON(key, record);
      if (await accountForEmail(email)) {
        let result;
        try { result = await send({to:email, subject:'Your Business Directory password recovery code', text:`Your password recovery code is ${secret}.\n\nIt expires in 15 minutes. Enter it in the app to set a new password.\nIf you did not request this, ignore this email.`}); }
        catch { console.error("Customer password recovery email delivery failed."); }
        if (!result?.sent) {
          // Never leave a usable challenge when delivery failed.
          await store.setJSON(key, {...record, used:true});
        }
      }
      return generic();
    },
    async reset(payload) {
      const email = emailFor(payload);
      const policy = passwordError(payload.password);
      if (policy) return json({error:policy}, {status:400});
      const key = await keyFor(email);
      const challenge = await store.get(key, {type:'json'});
      if (!challenge || challenge.used || challenge.expiresAt <= now()) return json({error:'Invalid or expired code. Request a new code.'}, {status:401});
      if (challenge.codeHash !== await hash(`${email}:${String(payload.code || '').trim()}`)) return json({error:'Invalid or expired code.'}, {status:401});
      const account = await accountForEmail(email);
      if (!account) return json({error:'Invalid or expired code.'}, {status:401});
      const claim = await store.setJSON(`${key}/used-${challenge.id}`, {usedAt:now()}, {onlyIfNew:true});
      if (!claim.modified) return json({error:'This code has already been used. Request a new code.'}, {status:401});
      const {key:accountKey, ...record} = account;
      record.payload = {...record.payload, ...await credential(email, payload.password), credential_version:crypto.randomUUID()};
      delete record.payload.password;
      await store.setJSON(accountKey || account.id, record);
      return json({ok:true});
    }
  };
}
