// One bounded record per endpoint/account. Conditional writes prevent concurrent
// attempts from evading the limit; no passwords, codes, or raw emails are stored.
export function createCredentialAttemptLimiter({store,hash,now=Date.now}) {
 return async function consume(kind,email,{limit=12,windowMs=15*60*1000}={}) {
  const key=`credential-attempts/${kind}/${await hash(String(email).trim().toLowerCase())}`;
  for(let retry=0;retry<16;retry++) {
   const storage=store();
   const current=await storage.getWithMetadata(key,{type:'json'});
   const active=current?.data?.expiresAt>now();
   if(active&&current.data.count>=limit) return {allowed:false,retryAfter:Math.max(1,Math.ceil((current.data.expiresAt-now())/1000))};
   if(current&&!current.etag) throw new Error('Credential attempt storage requires conditional-write metadata.');
   const value={count:active?current.data.count+1:1,expiresAt:active?current.data.expiresAt:now()+windowMs};
   const result=await storage.setJSON(key,value,current?{onlyIfMatch:current.etag}:{onlyIfNew:true});
   if(result.modified) return {allowed:true};
  }
  return {allowed:false,retryAfter:60};
 };
}
