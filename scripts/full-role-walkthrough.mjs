// Actual router, isolated local storage. No production records or delivery services are used.
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
const origin=process.env.DIRECTORY_WALKTHROUGH_ORIGIN||'http://127.0.0.1:8778';
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
const evidence=[];
async function call(endpoint,payload,token='',expected=200){
 const response=await fetch(origin+(endpoint.startsWith('/')?endpoint:'/api/market-directory/'+endpoint),{method:payload?'POST':'GET',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},...(payload?{body:JSON.stringify(payload)}:{})});
 const body=await response.json();assert.equal(response.status,expected,endpoint+': '+JSON.stringify(body));return body;
}
async function check(label,run){await run();evidence.push({label,status:'passed',at:new Date().toISOString()});console.log('PASS '+label);}
const email='walkthrough-customer@example.invalid',password='WalkthroughOnly!123',name='Walkthrough Services Studio';
try {
 await call('/__reset',{});
 const admin=(await call('admin-session',{email:'gilbert.aguirre.office@gmail.com',password})).admin_token;
 assert.ok(admin);
 let owner;
 await check('Unregistered owner request does not disclose an account or send an email',async()=>{const result=await call('store-host-code-request',{email:'unknown-owner@example.invalid'});assert.equal(result.ok,true);assert.equal(result.storefront_name,'');assert.equal((await call('/__state')).emails.length,0);});
 await check('Owner code is atomic: only one concurrent sign-in succeeds; replay is rejected',async()=>{
  const requested=await call('store-host-code-request',{email:'services-owner@example.invalid'});assert.equal(requested.storefront_name,'');
  const mail=(await call('/__state')).emails.at(-1);const code=mail.text.match(/\b\d{6}\b/)[0];
  const results=await Promise.all(Array.from({length:4},async()=>{const response=await fetch(origin+'/api/market-directory/store-host-code-verify',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'services-owner@example.invalid',code})});return {status:response.status,body:await response.json(),cache:response.headers.get('Cache-Control')};}));
  assert.equal(results.filter(r=>r.status===200).length,1);assert.equal(results.filter(r=>r.status===401).length,3);assert.ok(results.every(r=>r.cache==='no-store'));
  owner=results.find(r=>r.status===200).body.store_host_token;assert.ok(owner);
  await call('store-host-code-verify',{email:'services-owner@example.invalid',code},'',401);
 });
 await check('Owner sees only their own private record',async()=>{
  const hosts=(await call('store-hosts',null,owner)).store_hosts;assert.equal(hosts.length,1);assert.equal(hosts[0].business_name,name);
  await call('storefront-appearance',{business_name:'Journey Test Studio',field:'profile',image:''},owner,403);
 });
 await check('Focused edits save once and preserve independent Products / Services / About',async()=>{
  await call('storefront-appearance',{business_name:name,field:'overview',section:{headline:'Verified introduction',introduction:'A saved introduction.',overviewImage:''}},owner);
  const h=(await call('store-hosts')).store_hosts.find(h=>h.business_name===name);
  assert.equal(h.storefront_content.headline,'Verified introduction');assert.equal(h.storefront_content.servicesEnabled,true);assert.equal(h.storefront_content.productsEnabled,false);assert.equal(h.about_story,'A local team focused on clear communication.');
 });
 const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X6x8AAAAASUVORK5CYII=';
 await check('Gallery add, caption, duplicate retry and delete persist',async()=>{
  const p={business_name:name,id:'walkthrough-gallery-001',action:'add',caption:'Front',image};
  await call('storefront-gallery',p,owner);await call('storefront-gallery',p,owner);
  await call('storefront-gallery',{business_name:name,id:p.id,action:'caption',caption:'Inside'},owner);
  let host=(await call('store-hosts?gallery_mode=unified')).store_hosts.find(h=>h.business_name===name);
  assert.equal(host.gallery_photos.filter(p=>p.id==='walkthrough-gallery-001').length,1);assert.equal(host.gallery_photos.find(p=>p.id==='walkthrough-gallery-001').caption,'Inside');
  await call('storefront-gallery',{business_name:name,id:p.id,action:'delete',caption:''},owner);
  host=(await call('store-hosts?gallery_mode=unified')).store_hosts.find(h=>h.business_name===name);assert.ok(!host.gallery_photos.some(p=>p.id==='walkthrough-gallery-001'));
  await call('storefront-gallery',p,owner,409);
 });
 let consumer,refresh;
 await check('Customer signup, authentication, private profile and refresh',async()=>{
  await call('consumer-signup',{email,password,first_name:'Test',last_name:'Customer',phone:''});
  await call('consumer-session',{email,password:'wrong'},'',401);
  const login=await call('consumer-session',{email,password});consumer=login.consumer_token;refresh=login.consumer_refresh_token;assert.ok(consumer&&refresh);
  await call('consumer-profile',{email,first_name:'Updated',last_name:'Customer',phone:'503-555-0100'},consumer);
  assert.equal((await call('consumer-profile',null,consumer)).profile.first_name,'Updated');
  await call('consumer-profile',{email:'other@example.invalid',first_name:'No',last_name:'Access',phone:''},consumer,403);
 });
 await check('Favorites save and remove are visible to the same customer',async()=>{
  await call('storefront-upvote',{storefront_name:name,consumer_email:email,upvoted:true},consumer);
  const saved=await call('consumer-favorites',null,consumer);assert.ok(JSON.stringify(saved).includes(name));
  await call('storefront-upvote',{storefront_name:name,consumer_email:email,upvoted:false},consumer);
  assert.ok(!JSON.stringify(await call('consumer-favorites',null,consumer)).includes(name));
 });
 await check('Review and support ticket persist with authenticated identity',async()=>{
  await call('storefront-review',{storefront_name:name,consumer_email:email,rating:4,body:'A synthetic walkthrough review.',purchased:false,badges:[]},consumer);
  assert.ok(JSON.stringify(await call('storefront-reviews')).includes('A synthetic walkthrough review.'));
  await call('support-request',{name:'Updated Customer',email,topic:'Walkthrough support',message:'This is an isolated support request.'},consumer);
  assert.ok(JSON.stringify(await call('support-requests',null,consumer)).includes('isolated support request'));
 });
 await check('Admin edits details and freezes owner without losing public photo/content data',async()=>{
  await call('storefront-status',{business_name:name,email:'services-owner@example.invalid',about_story:'Verified Admin About story.',status:'Frozen'},admin);
  assert.ok(!(await call('store-hosts')).store_hosts.some(h=>h.business_name===name));
  await call('storefront-appearance',{business_name:name,field:'profile',image:''},owner,403);
  await call('storefront-gallery',{business_name:name,id:'walkthrough-gallery-002',action:'add',caption:'Blocked',image},owner,403);
  await call('storefront-status',{business_name:name,email:'services-owner@example.invalid',status:'Active'},admin);
  assert.equal((await call('store-hosts')).store_hosts.find(h=>h.business_name===name).about_story,'Verified Admin About story.');
 });
 await check('Password recovery rotates credentials and revokes previous device sessions',async()=>{
  await call('consumer-recovery-request',{email});
  const code=(await call('/__state')).emails.at(-1).text.match(/code is ([a-f0-9]+)/)[1];
  await call('consumer-password-reset',{email,code,password:'ChangedOnly!123'});
  await call('consumer-session',{email,password},'',401);
  await call('consumer-profile',null,consumer,401);
  await call('consumer-password-reset',{email,code,password:'ChangedOnly!123'},'',401);
  const login=await call('consumer-session',{email,password:'ChangedOnly!123'});consumer=login.consumer_token;refresh=login.consumer_refresh_token;
 });
 await check('Account deletion removes private account access and cannot be undone by refresh',async()=>{
  await call('consumer-delete-account',{email},consumer);
  await call('consumer-session',{email,password:'ChangedOnly!123'},'',401);
  await call('consumer-refresh',{refresh_token:refresh},'',401);
 });
 await check('Admin password attempts are limited across concurrent requests without issuing tokens',async()=>{
  const results=await Promise.all(Array.from({length:14},async()=>{const response=await fetch(origin+'/api/market-directory/admin-session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'gilbert.aguirre.office@gmail.com',password:'wrong'})});return {status:response.status,body:await response.json()};}));
  assert.ok(results.some(r=>r.status===429));assert.ok(results.every(r=>[401,429].includes(r.status)));assert.ok(results.every(r=>!r.body.admin_token));
 });
} catch(error){evidence.push({status:'failed',error:error.message});process.exitCode=1;console.error(error.message);}
await writeFile(process.env.DIRECTORY_WALKTHROUGH_REPORT||'/private/tmp/directory-full-role-api-results.json',JSON.stringify({startedBy:'full-role-walkthrough.mjs',origin,realHandler:true,isolatedStorage:true,realMailSent:false,evidence},null,2));
