import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.Netlify = { env: { get: k => k === 'ADMIN_SESSION_SECRET' ? 'ben-integration-test-only' : undefined } };
globalThis.netlifyBlobsContext = Buffer.from(JSON.stringify({siteID:'ben-auth-fixture',token:'fixture',edgeURL:'https://ben-auth.test',uncachedEdgeURL:'https://ben-auth.test'})).toString('base64');
globalThis.fetch = async (input, init) => {
 assert.equal(new URL(input).hostname, 'ben-auth.test');
 assert.match(decodeURIComponent(new URL(input).pathname), /\/directory-admin\/security-v1$/);
 assert.equal((init?.method || 'get').toLowerCase(), 'get');
 return new Response(null,{status:404});
};
const { default: handler } = await import('../netlify/functions/market-directory.mjs');
const { createRoleToken } = await import('../netlify/functions/_shared/auth.mjs');
const { directoryAdminEmail } = await import('../netlify/functions/_shared/directory-admin-security.mjs');
const endpoints=['ben-inbox','ben-chat','ben-draft','ben-approve','ben-dismiss','ben-undo','ben-outreach-admin'];
const request=(endpoint,token='',method)=>new Request(`https://local.test/api/market-directory/${endpoint}`,{method:method || (endpoint==='ben-inbox'?'GET':'POST'),headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},...(method==='GET'||endpoint==='ben-inbox'?{}:{body:'{}'})});
test('real router denies anonymous, consumer and owner access to every Ben endpoint before storage',async()=>{
 for(const role of ['', 'consumer','store-host']) {
  const token=role?await createRoleToken(role,{email:'fixture@example.invalid'}):'';
  for(const endpoint of endpoints) assert.equal((await handler(request(endpoint,token))).status,401);
 }
});
test('read-only review admin cannot generate, publish, dismiss or undo',async()=>{
 const token=await createRoleToken('app-review-admin');
 for(const endpoint of endpoints.filter(e=>e!=='ben-inbox')) assert.equal((await handler(request(endpoint,token))).status,403);
});
test('real admin invalid methods fail before Ben storage or model access',async()=>{
 const token=await createRoleToken('admin',{email:directoryAdminEmail});
 for(const endpoint of endpoints.filter(e=>!['ben-inbox','ben-outreach-admin'].includes(e))) assert.equal((await handler(request(endpoint,token,'GET'))).status,405);
});
