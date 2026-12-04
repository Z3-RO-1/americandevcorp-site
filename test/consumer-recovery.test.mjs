import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createConsumerRecovery} from '../netlify/functions/_shared/consumer-recovery.mjs';
import {createPasswordCredential, verifyPasswordCredential, passwordPolicyError} from '../netlify/functions/market-directory.mjs';
const hash = async value => createHash('sha256').update(value).digest('hex');
async function fixture(options = {}) {
  const records = new Map(); const mail = [];
  const account = {id:'test-account',key:'test-account',endpoint:'consumer-signup',payload:{email:'customer@example.com',...await createPasswordCredential('customer@example.com','OriginalPass!123')}};
  records.set(account.id, structuredClone(account));
  const store = {
    async get(key) { return structuredClone(records.get(key) || null); },
    async setJSON(key, value, options = {}) {
      if(options.onlyIfNew && records.has(key)) return {modified:false};
      records.set(key, structuredClone(value)); return {modified:true};
    }
  };
  let time = 1000000;
  const recovery = createConsumerRecovery({store, hash, credential:createPasswordCredential, passwordError:passwordPolicyError,
    accountForEmail:async email => email === account.payload.email ? store.get(account.id) : null,
    send:async message => {mail.push(message); return {sent:options.mailSucceeds !== false};}, now:()=>time,
    ...(options.code ? {code:()=>options.code} : {})});
  const requestedCode = () => mail[0].text.match(/code is ([a-f0-9]+)\./)[1];
  return {records,mail,recovery,requestedCode,advance:milliseconds=>time+=milliseconds};
}
test('recovery sends an unguessable code only to a registered account and avoids enumeration', async()=>{
  const f = await fixture();
  const known = await f.recovery.request({email:'customer@example.com'});
  const unknown = await f.recovery.request({email:'absent@example.com'});
  assert.deepEqual(await known.json(), await unknown.json());
  assert.equal(f.mail.length,1); assert.equal(f.requestedCode().length,64);
  assert.ok(!JSON.stringify([...f.records.values()]).includes(f.requestedCode()));
});
test('only one concurrent request sends mail within a cooldown slot',async()=>{
  const f=await fixture();
  await Promise.all(Array.from({length:10},()=>f.recovery.request({email:'customer@example.com'})));
  assert.equal(f.mail.length,1);
});
test('password recovery changes credentials, rotates session version, and prevents sequential and concurrent replay',async()=>{
  const f=await fixture(); await f.recovery.request({email:'customer@example.com'});
  const input={email:'customer@example.com',code:f.requestedCode(),password:'ReplacementPass!456'};
  const results=await Promise.all([f.recovery.reset(input),f.recovery.reset(input)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,401]);
  const account=f.records.get('test-account');
  assert.ok(account.payload.credential_version);
  assert.equal((await verifyPasswordCredential(account.payload,input.email,input.password)).valid,true);
  assert.equal((await verifyPasswordCredential(account.payload,input.email,'OriginalPass!123')).valid,false);
  assert.equal((await f.recovery.reset(input)).status,401);
});
test('expired codes, incorrect codes, and failed email delivery cannot reset passwords',async()=>{
  const f=await fixture(); await f.recovery.request({email:'customer@example.com'});
  const input={email:'customer@example.com',code:f.requestedCode(),password:'ReplacementPass!456'};
  assert.equal((await f.recovery.reset({...input,code:'wrong'})).status,401);
  f.advance(15*60*1000); assert.equal((await f.recovery.reset(input)).status,401);
  const failed=await fixture({mailSucceeds:false}); await failed.recovery.request({email:input.email});
  assert.equal((await failed.recovery.reset({...input,code:failed.requestedCode()})).status,401);
});
test('weak passwords and malformed emails fail validation',async()=>{
  const f=await fixture();
  assert.equal((await f.recovery.request({email:'bad'})).status,400);
  assert.equal((await f.recovery.reset({email:'customer@example.com',password:'weak'})).status,400);
});
