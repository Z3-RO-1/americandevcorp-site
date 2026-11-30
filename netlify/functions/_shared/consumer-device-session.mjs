import {json} from './json.mjs';

export function createConsumerDeviceSessions({store, accountForEmail, hash, issueToken}) {
  const prefix='market_consumer_device_session_';
  const version=account=>String(account?.payload?.credential_version || '');
  const denied=()=>json({error:'Please sign in again. This device session is no longer available.'},{status:401,headers:{'Cache-Control':'no-store'}});
  const keyFor=async secret=>/^[a-f0-9]{64}$/.test(String(secret||''))?prefix+await hash(secret):null;
  async function active(record) {
    if (!record || record.endpoint!=='consumer-device-session' || record.payload?.revoked === true) return false;
    const account=await accountForEmail(record.payload.email);
    return Boolean(account && (account.key||account.id)===record.payload.account_key && version(account)===record.payload.credential_version);
  }
  return {
    async issue(account) {
      const secret=Array.from(crypto.getRandomValues(new Uint8Array(32)),byte=>byte.toString(16).padStart(2,'0')).join('');
      const id=await keyFor(secret);
      const email=String(account.payload.email).trim().toLowerCase();
      const token=await issueToken('consumer',{email,credential_version:version(account),device_session_id:id});
      await store().setJSON(id,{id,endpoint:'consumer-device-session',createdAt:new Date().toISOString(),payload:{email,account_key:account.key||account.id,credential_version:version(account),revoked:false}});
      return {token,secret};
    },
    async permits(token) {
      if (!token.device_session_id) return true; // Existing app sessions keep their current renewal policy.
      if (!/^market_consumer_device_session_[a-f0-9]{64}$/.test(token.device_session_id)) return false;
      const record=await store().get(token.device_session_id,{type:'json'});
      return Boolean(record && record.payload?.email===String(token.email||'').toLowerCase()
        && record.payload?.credential_version===String(token.credential_version||'') && await active(record));
    },
    async refresh(payload) {
      const id=await keyFor(payload.consumer_refresh_token);
      if (!id) return denied();
      const record=await store().get(id,{type:'json'});
      if (!await active(record)) return denied();
      const token=await issueToken('consumer',{email:record.payload.email,credential_version:record.payload.credential_version,device_session_id:id});
      return json({ok:true,token,email:record.payload.email},{headers:{'Cache-Control':'no-store'}});
    },
    async logout(payload) {
      const id=await keyFor(payload.consumer_refresh_token);
      const record=id?await store().get(id,{type:'json'}):null;
      if (record?.endpoint==='consumer-device-session') await store().setJSON(id,{...record,payload:{...record.payload,revoked:true}});
      return json({ok:true},{headers:{'Cache-Control':'no-store'}});
    }
  };
}
