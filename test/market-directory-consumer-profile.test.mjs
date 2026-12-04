import assert from 'node:assert/strict';
import test from 'node:test';
globalThis.Netlify={env:{get(name){return name==='ADMIN_SESSION_SECRET'?'profile-test-secret':undefined;}}};
const {default:handler,consumerProfileFields,validatedConsumerProfile}=await import('../netlify/functions/market-directory.mjs');
const {createRoleToken}=await import('../netlify/functions/_shared/auth.mjs');
const base='http://localhost/api/market-directory/consumer-profile';
const post=(payload,token='')=>new Request(base,{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:`Bearer ${token}`}:{})},body:JSON.stringify(payload)});
test('profile reads and writes reject anonymous requests before touching storage',async()=>{
 assert.equal((await handler(new Request(base))).status,401);
 assert.equal((await handler(post({first_name:'A',last_name:'B'}))).status,401);
});
test('a consumer profile write cannot impersonate a different email',async()=>{
 const token=await createRoleToken('consumer',{email:'signed@example.com'});
 assert.equal((await handler(post({email:'victim@example.com',first_name:'A',last_name:'B'},token))).status,403);
});
test('profile projection never exposes credential or permission fields',()=>{
 const profile=consumerProfileFields({createdAt:'2024-01-01T00:00:00Z',payload:{email:'A@EXAMPLE.COM',first_name:'Ada',last_name:'Lovelace',phone:'123',password_hash:'secret',password_salt:'private',role:'admin'}});
 assert.deepEqual(profile,{email:'a@example.com',first_name:'Ada',last_name:'Lovelace',phone:'123',created_at:'2024-01-01T00:00:00Z'});
});
test('profile updates accept only names and optional phone',()=>{
 const result=validatedConsumerProfile({first_name:' Ada ',last_name:' Lovelace ',phone:'+1 (503) 555-0100',role:'admin',password_hash:'replace'},'signed@example.com');
 assert.deepEqual(result.fields,{first_name:'Ada',last_name:'Lovelace',phone:'+1 (503) 555-0100'});
 assert.ok(validatedConsumerProfile({email:'other@example.com',first_name:'A',last_name:'B'},'signed@example.com').error);
 assert.ok(validatedConsumerProfile({first_name:'',last_name:'B'},'signed@example.com').error);
 assert.ok(validatedConsumerProfile({first_name:'A',last_name:'B',phone:'not a phone'},'signed@example.com').error);
});
