import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createConsumerDeviceSessions} from '../netlify/functions/_shared/consumer-device-session.mjs';
async function fixture() {
 const rows=new Map();let account={key:'account',id:'account',payload:{email:'customer@example.com',credential_version:'v1'}};
 const store={get:async key=>structuredClone(rows.get(key)||null),setJSON:async(key,value)=>rows.set(key,structuredClone(value))};
 const service=createConsumerDeviceSessions({store:()=>store,accountForEmail:async email=>account?.payload.email===email?account:null,hash:async value=>createHash('sha256').update(value).digest('hex'),issueToken:async(role,claims)=>JSON.stringify({role,...claims})});
 return {rows,service,account,removeAccount:()=>account=null};
}
test('customer device sessions survive inactivity without storing the refresh secret in the backend',async()=>{
 const f=await fixture();const session=await f.service.issue(f.account);
 assert.equal(session.secret.length,64);assert.ok(!JSON.stringify([...f.rows.values()]).includes(session.secret));
 for(const value of f.rows.values())value.createdAt='2001-01-01T00:00:00Z';
 const response=await f.service.refresh({consumer_refresh_token:session.secret});assert.equal(response.status,200);
 const claims=JSON.parse((await response.json()).token);assert.equal(claims.role,'consumer');assert.equal(claims.email,'customer@example.com');assert.equal(await f.service.permits(claims),true);
});
test('sign out revokes that device including already issued access while leaving a second device signed in',async()=>{
 const f=await fixture();const first=await f.service.issue(f.account),second=await f.service.issue(f.account);
 assert.equal((await f.service.logout({consumer_refresh_token:first.secret})).status,200);
 assert.equal((await f.service.refresh({consumer_refresh_token:first.secret})).status,401);
 assert.equal(await f.service.permits(JSON.parse(first.token)),false);
 assert.equal((await f.service.refresh({consumer_refresh_token:second.secret})).status,200);
 assert.equal((await f.service.logout({consumer_refresh_token:first.secret})).status,200);
});
test('password reset, deleted accounts, forged sessions and mismatched identities cannot refresh or authorize access',async()=>{
 const f=await fixture();const session=await f.service.issue(f.account);const claims=JSON.parse(session.token);
 assert.equal(await f.service.permits({...claims,email:'victim@example.com'}),false);
 assert.equal((await f.service.refresh({consumer_refresh_token:'wrong'})).status,401);
 f.account.payload.credential_version='v2';assert.equal((await f.service.refresh({consumer_refresh_token:session.secret})).status,401);assert.equal(await f.service.permits(claims),false);
 f.removeAccount();assert.equal((await f.service.refresh({consumer_refresh_token:session.secret})).status,401);
});
