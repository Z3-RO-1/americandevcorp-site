import {createHash} from 'node:crypto';
const etag=value=>'"'+createHash('sha256').update(JSON.stringify(value)).digest('hex')+'"';
import test from 'node:test';
import assert from 'node:assert/strict';
const growthRows=new Map();const ownerMembershipRows=new Map();const rows=new Map();const cacheRows=new Map();const mediaRows=new Map();
globalThis.netlifyBlobsContext=Buffer.from(JSON.stringify({siteID:'audit-fixture',token:'fixture-not-a-real-token',edgeURL:'https://blobs.audit.test',uncachedEdgeURL:'https://blobs.audit.test'})).toString('base64');
globalThis.Netlify={env:{get:k=>k==='ADMIN_SESSION_SECRET'?'audit-signing-test-only':undefined}};
globalThis.fetch=async(input,init={})=>{
 const url=new URL(input);if(url.hostname!=='blobs.audit.test')throw new Error('No external network is permitted in fixture tests.');
 const parts=url.pathname.split('/').filter(Boolean).map(decodeURIComponent);const store=parts[1];const key=parts.slice(2).join('/');
 if(store==='site:market-directory-host-snapshots'){if((init.method||'get').toLowerCase()==='put'){cacheRows.set(key,JSON.parse(init.body));return Response.json({});}return cacheRows.has(key)?Response.json(cacheRows.get(key)):new Response(null,{status:404});}
 if (store === 'site:market-directory-media') {
   if ((init.method || 'get').toLowerCase() === 'put') {
     const headers = new Headers(init.headers);
     mediaRows.set(key, {body:init.body, metadata:headers.get('netlify-blobs-metadata') || headers.get('x-amz-meta-user')});
     return Response.json({});
   }
   const asset = mediaRows.get(key);
   return asset ? new Response(asset.body,{headers:{'netlify-blobs-metadata':asset.metadata || ''}}) : new Response(null,{status:404});
 }
 if(!['site:market-directory-beta-intake','site:market-directory-growth','site:market-directory-owner-memberships'].includes(store))throw new Error('Unexpected fixture store');
 const records=store==='site:market-directory-growth'?growthRows:store==='site:market-directory-owner-memberships'?ownerMembershipRows:rows;
 if(!key)return Response.json({blobs:[...records.keys()].filter(k=>k.startsWith(url.searchParams.get('prefix')||'')).map(key=>({key})),directories:[]});
 if((init.method||'get').toLowerCase()==='delete'){records.delete(key);return Response.json({});}
 if((init.method||'get').toLowerCase()==='put'){const h=new Headers(init.headers);if(h.get('if-none-match')==='*'&&records.has(key))return new Response(null,{status:412});if(h.has('if-match')&&(!records.has(key)||h.get('if-match')!==etag(records.get(key))))return new Response(null,{status:412});records.set(key,JSON.parse(init.body));return Response.json({},{headers:{ETag:etag(records.get(key))}});}
 return records.has(key)?Response.json(records.get(key),{headers:{ETag:etag(records.get(key))}}):new Response(null,{status:404});
};
const {default:handler}=await import('../netlify/functions/market-directory.mjs');
const {createRoleToken}=await import('../netlify/functions/_shared/auth.mjs');
const one='market_storefront_status_1700000000000_one',two='market_storefront_status_1700000000001_two';
function seed(){ownerMembershipRows.clear();growthRows.clear();rows.clear();cacheRows.clear();mediaRows.clear();for(const [id,business_name,email] of [[one,'One Studio','owner@example.com'],[two,'Other Studio','other@example.com']])rows.set(id,{id,endpoint:'storefront-status',createdAt:new Date(id===one?1700000000000:1700000000001).toISOString(),payload:{business_name,email,status:'Active',category_name:'Local Services',admin_notes:'Private administrator note',can_manage_products:true,can_view_customer_contacts:false}});}
const {directoryAdminEmail} = await import('../netlify/functions/_shared/directory-admin-security.mjs');
async function request(endpoint,role,payload,claims={},context){const token=role?await createRoleToken(role,{email:role==='admin'?directoryAdminEmail:'owner@example.com',storefront_name:'One Studio',...claims}):'';return handler(new Request('https://app.audit.test/api/market-directory/'+endpoint,{method:payload?'POST':'GET',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},...(payload?{body:JSON.stringify(payload)}:{})}),context);}
const product={product_id:'new-own-product',storefront_name:'One Studio',product_title:'Consultation',storefront_category:'Services',status:'listed',reviewed_by:'admin',review_note:'Approved',reviewed_at:'2999-01-01T00:00:00Z',updated_at:'2999-01-01T00:00:00Z'};
test('directory rejects website admin tokens and revocation stops existing directory tokens and renewal', async () => {
 seed();
 const token = await createRoleToken('admin', {email:directoryAdminEmail});
 const web = await createRoleToken('admin');
 const send = (path, bearer, body) => handler(new Request('https://app.audit.test/api/market-directory/'+path, {
  method:body?'POST':'GET',headers:{Authorization:`Bearer ${bearer}`,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})
 }), {ip:'192.0.2.30'});
 assert.equal((await send('consumer-contacts', web)).status, 401);
 assert.equal((await send('consumer-contacts', token)).status, 200);
 assert.equal((await send('admin-security', token, {action:'revoke-all'})).status, 200);
 assert.equal((await send('consumer-contacts', token)).status, 401);
 assert.equal((await send('session-renew', token, {})).status, 401);
});

test('signed-out guests can report, duplicate reports are preserved, and spam is throttled', async () => {
 seed();
 const id = 'community-local/aaaaaaaaaaaaaaaaaaaaaaaa/community_post_1700000000020_verify';
 rows.set(id, {id,business:'One Studio',message:'A public post.',created:new Date().toISOString()});
 for (let round=0; round<10; round++) {
  assert.equal((await request('community-report','',{id,reason:'Report '+round},{},{ip:'192.0.2.44'})).status,200);
 }
 const limited = await request('community-report','',{id,reason:'Another report'},{},{ip:'192.0.2.44'});
 assert.equal(limited.status,429);
 assert.ok(limited.headers.get('Retry-After'));
 const report = [...rows.values()].find(row => row.id===id && row.reason);
 assert.equal(report.reason,'Report 0');
 assert.equal((await request('community-report','',{id,reason:'Other network'},{},{ip:'192.0.2.45'})).status,200);
});
test('owner directory reads require both email and storefront identity',async()=>{seed();const r=await request('store-hosts','store-host',undefined,{storefront_name:'Other Studio'});assert.equal(r.status,200);assert.deepEqual((await r.json()).store_hosts,[]);});
test('owner reads omit administrative notes and never return other owners',async()=>{seed();const r=await request('store-hosts','store-host');const hosts=(await r.json()).store_hosts;assert.equal(hosts.length,1);assert.equal(hosts[0].business_name,'One Studio');assert.equal(hosts[0].admin_notes,'');});
test('App Review owner keeps a scoped demo view without exposing real owner email or contacts',async()=>{seed();const r=await request('store-hosts','store-host',undefined,{email:'review@example.com',review_only:true});const hosts=(await r.json()).store_hosts;assert.equal(hosts.length,1);assert.equal(hosts[0].email,'review@example.com');assert.equal(hosts[0].can_view_customer_contacts,false);});
test('owner product management flag is enforced on the server',async()=>{seed();rows.get(one).payload.can_manage_products=false;const r=await request('storefront-product','store-host',product);assert.equal(r.status,403);assert.equal(rows.size,2);});
test('review-only owner cannot write products, contacts, receipts or signup',async()=>{seed();for(const e of ['storefront-product','merchant-contact','storefront-order-update','billing-receipt','store-host-signup'])assert.equal((await request(e,'store-host',product,{review_only:true})).status,403);assert.equal(rows.size,2);});
test('owner cannot reuse another storefront’s product ID',async()=>{seed();rows.set('market_storefront_product_1700000000002_other',{id:'other-row',endpoint:'storefront-product',createdAt:'2023-11-14T22:13:22Z',payload:{product_id:'other-product',storefront_name:'Other Studio',product_title:'Other product'}});const r=await request('storefront-product','store-host',{...product,product_id:'other-product'});assert.equal(r.status,403);assert.match((await r.json()).error,/another storefront/);assert.equal(rows.size,3);});
test('permitted owner submissions enter review and cannot forge approval metadata or future ordering',async()=>{seed();const r=await request('storefront-product','store-host',product);assert.equal(r.status,200);const record=[...rows.values()].find(r=>r.endpoint==='storefront-product');assert.equal(record.payload.status,'pending_review');assert.equal(record.payload.reviewed_by,'');assert.equal(record.payload.review_note,'');assert.ok(Date.parse(record.payload.updated_at)<Date.parse('2999-01-01'));});
test('disabled customer-contact permissions protect reads, writes and orders',async()=>{seed();assert.equal((await request('merchant-contacts','store-host')).status,403);assert.equal((await request('storefront-orders','store-host')).status,403);assert.equal((await request('merchant-contact','store-host',{storefront_name:'One Studio',customer_email:'customer@example.com'})).status,401);});
test('public registration cannot take over a passwordless managed email or existing business name',async()=>{seed();const payload={email:'owner@example.com',business_name:'New Name',password:'Strong!Pass1'};assert.equal((await request('store-host-signup','',payload)).status,409);assert.equal((await request('store-host-signup','',{...payload,email:'new@example.com',business_name:'One Studio'})).status,409);assert.equal(rows.size,2);});
test('new public signup is non-public and cannot grant billing or administrative feature flags',async()=>{seed();const r=await request('store-host-signup','',{email:'new@example.com',owner_name:'New Owner',business_name:'New Business',password:'Strong!Pass1',status:'Active',can_manage_products:true,can_view_customer_contacts:true,setup_package_purchased:true,edit_request_credits:999,admin_notes:'Self-appointed admin'});assert.equal(r.status,200);const p=[...rows.values()].find(r=>r.endpoint==='store-host-signup').payload;assert.equal(p.status,'Non-Public');for(const key of ['can_manage_products','can_view_customer_contacts','setup_package_purchased','edit_request_credits','admin_notes','password'])assert.equal(p[key],undefined);assert.ok(p.password_hash);});
test('legacy receipt endpoint does not accept owner assertions of a paid purchase',async()=>{seed();assert.equal((await request('billing-receipt','store-host',{product_id:'com.americandevcorp.marketdirectory.live_storefront.monthly',transaction_id:'self-asserted',email:'owner@example.com',business_name:'One Studio'})).status,401);assert.equal(rows.size,2);});

test('owner cannot update another storefront’s order by reusing its order ID',async()=>{seed();rows.get(one).payload.can_view_customer_contacts=true;rows.set('market_storefront_order_1700000000002_foreign',{id:'foreign-row',endpoint:'storefront-order',createdAt:'2023-11-14T22:13:22Z',payload:{order_id:'foreign-order',storefront_name:'Other Studio',consumer_email:'victim@example.com'}});const r=await request('storefront-order-update','store-host',{order_id:'foreign-order',storefront_name:'One Studio',status:'completed'});assert.equal(r.status,403);assert.equal(rows.size,3);});
test('consumer cannot overwrite another customer’s order with a chosen ID',async()=>{seed();rows.set('market_consumer_signup_fixture',{id:'market_consumer_signup_fixture',endpoint:'consumer-signup',payload:{email:'owner@example.com',password_hash:'fixture-only'}});rows.set('market_storefront_order_1700000000002_foreign',{id:'foreign-row',endpoint:'storefront-order',createdAt:'2023-11-14T22:13:22Z',payload:{order_id:'foreign-order',storefront_name:'One Studio',consumer_email:'victim@example.com'}});const r=await request('storefront-order','consumer',{order_id:'foreign-order',storefront_name:'One Studio',consumer_email:'owner@example.com',status:'completed'});assert.equal(r.status,403);assert.equal(rows.size,4);});

test('cached public products are hidden immediately after an admin freezes the storefront',async()=>{seed();rows.set('market_storefront_product_1700000000002_own',{id:'product-row',endpoint:'storefront-product',createdAt:'2023-11-14T22:13:22Z',payload:{product_id:'p1',storefront_name:'One Studio',product_title:'Product',status:'listed'}});const before=await request('storefront-products','');assert.equal((await before.json()).storefront_products.length,1);assert.equal((await request('storefront-status','admin',{business_name:'One Studio',email:'owner@example.com',status:'Frozen'})).status,200);const after=await request('storefront-products','');assert.equal((await after.json()).storefront_products.length,0);});

test('admin owner contact changes persist and revoke the previous owner’s private product reads',async()=>{seed();assert.equal((await request('storefront-status','admin',{business_name:'One Studio',email:'new-owner@example.com',owner_name:'New Owner'})).status,200);const old=await request('storefront-products-owned','store-host');assert.equal(old.status,403);const next=await request('store-hosts','store-host',undefined,{email:'new-owner@example.com'});const hosts=(await next.json()).store_hosts;assert.equal(hosts.length,1);assert.equal(hosts[0].owner_name,'New Owner');assert.equal(hosts[0].email,'new-owner@example.com');});
test('invalid owner email edits are rejected before records change',async()=>{seed();assert.equal((await request('storefront-status','admin',{business_name:'One Studio',email:'invalid'})).status,400);assert.equal(rows.size,2);});

test('owner identity survives replay, routine writes and stale admin drafts', async () => {
  seed();
  rows.get(one).payload.owner_name = 'Original Owner';
  const legacyID = 'market_storefront_status_1700000000002_blank';
  rows.set(legacyID, {id:legacyID,endpoint:'storefront-status',createdAt:'2023-11-14T22:13:20.002Z',payload:{business_name:'One Studio',owner_name:' ',email:''}});
  const adminPost = fields => request('storefront-status','admin',{business_name:'One Studio',...fields});
  assert.equal((await adminPost({owner_name:' '})).status,400);
  assert.equal((await adminPost({owner_identity_change:{expected_owner_name:'Original Owner',expected_email:'owner@example.com',email:'new@example.com'}})).status,200);
  assert.equal((await adminPost({status:'Frozen',email:'owner@example.com',owner_name:'Original Owner'})).status,409);
  assert.equal((await adminPost({owner_identity_change:{expected_owner_name:'Original Owner',expected_email:'owner@example.com',email:'stale@example.com'}})).status,409);
  assert.equal((await adminPost({email:'other@example.com'})).status,409);
  assert.equal((await adminPost({status:'Frozen'})).status,200);
  const [host] = (await (await request('store-hosts','admin')).json()).store_hosts.filter(h => h.business_name === 'One Studio');
  assert.equal(host.owner_name,'Original Owner');
  assert.equal(host.email,'new@example.com');
  assert.equal(host.status,'Frozen');
  assert.equal((await request('storefront-status','admin',{business_name:'New Store',email:'new-store@example.com'})).status,400);
});

test('paid intake can fill a billing placeholder but cannot replace an existing owner', async () => {
  seed();
  rows.get(one).source = 'stripe-listing-enrollment';
  Object.assign(rows.get(one).payload, {
    stripe_listing_subscription_id:'sub_fixture', stripe_listing_subscription_status:'active'
  });
  const profile = {business_name:'One Studio',email:'owner@example.com',owner_name:'First Saved Owner',business_summary:'Enrollment profile'};
  assert.equal((await request('storefront-status','admin',profile)).status,200);
  assert.equal((await request('storefront-status','admin',{...profile,owner_name:'Stale Owner'})).status,409);
  assert.equal((await request('storefront-status','admin',{...profile,email:'different@example.com'})).status,409);
  const host = (await (await request('store-hosts','admin')).json()).store_hosts.find(h => h.business_name === 'One Studio');
  assert.equal(host.owner_name,'First Saved Owner');
  assert.equal(host.email,'owner@example.com');
});

test('admin product review remains available after owner identity checks are added',async()=>{seed();assert.equal((await request('storefront-products-review','admin')).status,200);});

test('pending and rejected owner edits leave approved copy live until a new revision is approved', async () => {
 seed();
 const publicTitles = async () => (await (await request('storefront-products','')).json()).storefront_products.map(p=>p.product_title);
 const queue = async () => (await (await request('storefront-products-review','admin')).json()).storefront_products.find(p=>p.status==='pending_review');
 const decide = (item, decision, role='admin') => request('storefront-product-decision',role,{
   storefront_name:item.storefront_name, product_id:item.product_id, expected_revision_id:item.revision_id,
   decision, note:decision==='reject'?'Please confirm pricing.':''
 });
 assert.equal((await request('storefront-product','admin',{...product,product_title:'Original product'})).status,200);
 assert.equal((await request('storefront-product','store-host',{...product,product_title:'Proposed change'})).status,200);
 assert.deepEqual(await publicTitles(),['Original product']);
 const pending=await queue();
 assert.equal((await decide(pending,'approve','store-host')).status,401);
 assert.equal((await decide(pending,'reject')).status,200);
 assert.deepEqual(await publicTitles(),['Original product']);
 assert.equal((await decide(pending,'approve')).status,409);
 assert.equal((await request('storefront-product','store-host',{...product,product_title:'Corrected product'})).status,200);
 assert.equal((await decide(await queue(),'approve')).status,200);
 assert.deepEqual(await publicTitles(),['Corrected product']);
 assert.equal((await request('storefront-product','store-host',{...product,status:'removed'})).status,200);
 assert.deepEqual(await publicTitles(),[]);
});

test('a frozen owner cannot create, edit, or delete a product using an existing login', async () => {
 seed();
 assert.equal((await request('storefront-status','admin',{business_name:'One Studio',status:'Frozen'})).status,200);
 for (const status of ['listed','pending_review','removed']) {
   assert.equal((await request('storefront-product','store-host',{...product,status})).status,403);
 }
 assert.equal((await request('storefront-products-owned','store-host')).status,200);
});

test('pending product photos require private review access and become public only on approval', async () => {
 seed();
 const created = await request('storefront-product','store-host',{...product,product_photo_data_urls:[galleryPhoto.image]});
 assert.equal(created.status,200);
 const item = (await (await request('storefront-products-review','admin')).json()).storefront_products[0];
 const scoped = new URL(item.product_photo_urls[0]);
 const ordinary = new URL(scoped); ordinary.searchParams.delete('access');
 assert.equal((await handler(new Request(scoped))).status,200);
 assert.equal((await handler(new Request(ordinary))).status,404);
 assert.equal((await request('storefront-product-decision','admin',{storefront_name:item.storefront_name,product_id:item.product_id,
   expected_revision_id:item.revision_id,decision:'approve'})).status,200);
 assert.equal((await handler(new Request(ordinary))).status,200);
 await request('storefront-status','admin',{business_name:'One Studio',requires_age_verification:true,minimum_age:21});
 assert.equal((await handler(new Request(ordinary))).status,404);
 const allowed = await (await request('restricted-storefront-access','',{storefront_name:'One Studio',birthdate:'1990-02-28'})).json();
 assert.equal((await handler(new Request(allowed.storefront_products[0].product_photo_urls[0]))).status,200);
});

test('restricted listings expose no details, products, reviews, or branding until the matching age check', async () => {
 seed();
 rows.get(one).payload = {...rows.get(one).payload, requires_age_verification:true, minimum_age:21,
   business_summary:'Adults only description', phone:'5550100', logo_image_data_url:galleryPhoto.image};
 const reviewID='market_storefront_review_1700000000300_sample-restricted';
 rows.set(reviewID,{id:reviewID,endpoint:'storefront-review',createdAt:'2023-11-14T22:13:20.300Z',
   payload:{storefront_name:'One Studio',consumer_email:'customer@example.com',body:'Restricted review',rating:5}});
 assert.equal((await request('storefront-product','admin',product)).status,200);
 const host=(await (await request('store-hosts','')).json()).store_hosts.find(h=>h.business_name==='One Studio');
 assert.equal(host.requires_age_verification,true);
 for(const key of ['business_summary','phone','logo_image_data_url','gallery_photos']) {
   if(key==='gallery_photos') assert.deepEqual(host[key],[]);
   else assert.equal(host[key],undefined);
 }
 assert.deepEqual((await (await request('storefront-products','')).json()).storefront_products,[]);
 assert.deepEqual((await (await request('storefront-reviews','')).json()).storefront_reviews,[]);
 for(const date of ['2015-01-01','1990-02-30','not a date']) {
   assert.equal((await request('restricted-storefront-access','',{storefront_name:'One Studio',birthdate:date})).status,403);
 }
 const verified=await request('restricted-storefront-access','',{storefront_name:'One Studio',birthdate:'1990-02-28'});
 assert.equal(verified.status,200);
 assert.equal(verified.headers.get('cache-control'),'no-store');
 const result=await verified.json();
 const scopedLogo=new URL(result.storefront.logo_image_data_url);
 const originalLogo=new URL(scopedLogo);originalLogo.searchParams.delete('access');
 assert.equal((await handler(new Request(originalLogo))).status,404);
 assert.equal((await handler(new Request(scopedLogo))).status,200);
 assert.equal(result.storefront.business_summary,'Adults only description');
 assert.equal(result.storefront_products.length,1);
 assert.equal(result.storefront_reviews.length,1);
 assert.equal((await request('storefront-status','admin',{business_name:'One Studio',status:'Frozen'})).status,200);
 assert.equal((await handler(new Request(scopedLogo))).status,404);
 assert.equal((await request('restricted-storefront-access','',{storefront_name:'One Studio',birthdate:'1990-02-28'})).status,404);
});

test('only one review per storefront and consumer; the latest revision is reported and moderated', async () => {
 seed();
 rows.set('market_consumer_signup_fixture',{id:'market_consumer_signup_fixture',endpoint:'consumer-signup',
   payload:{email:'customer+one@example.com',password_hash:'fixture-only'}});
 const claims={email:'customer+one@example.com'};
 const review={storefront_name:'One Studio',rating:4,body:'First visit'};
 assert.equal((await request('storefront-upvote','consumer',{storefront_name:'One Studio',upvoted:true},claims)).status,200);
 assert.deepEqual((await (await request('consumer-favorites','consumer',undefined,claims)).json()).favorite_storefront_names,['One Studio']);
 const first=await (await request('storefront-review','consumer',review,claims)).json();
 const second=await (await request('storefront-review','consumer',{...review,body:'Revised after a second visit',rating:5},claims)).json();
 assert.equal(first.id,second.id);
 const publicReviews=(await (await request('storefront-reviews','')).json()).storefront_reviews;
 assert.equal(publicReviews.length,1);
 assert.equal(publicReviews[0].rating,5);
 assert.equal((await request('community-report','',{id:second.id,reason:'Directory standards concern'})).status,200);
 assert.equal((await request('community-reports','store-host')).status,401);
 assert.equal((await (await request('community-reports','admin')).json()).reports[0].kind,'review');
 assert.equal((await request('community-remove','store-host',{id:second.id})).status,403);
 assert.equal((await request('community-remove','admin',{id:second.id})).status,200);
 assert.deepEqual((await (await request('storefront-reviews','')).json()).storefront_reviews,[]);
});

test('owner support history follows the same storefront after a validated email change', async () => {
 seed();
 const ticket={name:'Fixture Owner',email:'owner@example.com',topic:'Business help',message:'Original support request'};
 const legacyID='market_support_request_1700000000004_legacy';
 rows.set(legacyID,{id:legacyID,endpoint:'support-request',createdAt:'2023-11-14T22:13:20.004Z',
   payload:{...ticket,requester_role:'store-host',requester_email:'owner@example.com'}});
 assert.equal((await request('support-request','store-host',ticket)).status,200);
 assert.equal((await request('storefront-status','admin',{business_name:'One Studio',email:'corrected@example.com'})).status,200);
 const next=await request('support-requests','store-host',undefined,{email:'corrected@example.com'});
 assert.equal(next.status,200);
 assert.equal((await next.json()).requests.length,2);
 assert.equal((await request('support-requests','store-host')).status,401);
 const unrelated=await request('support-requests','store-host',undefined,{email:'other@example.com',storefront_name:'Other Studio'});
 assert.deepEqual((await unrelated.json()).requests,[]);
});

test('sponsorship acknowledges only persisted, valid applications and drops legacy phantom attachments', async () => {
 seed();
 const applicant={business_name:'Fixture Bakery',owner_name:'Test Applicant',email:'applicant@example.com',
   city:'Portland',state:'OR',category:'Food & Drink',reason:'A neighborhood bakery.',attachment_names:['phantom photo']};
 assert.equal((await request('sponsorship-request','',{...applicant,email:'invalid'})).status,400);
 assert.equal(rows.size,2);
 const response=await request('sponsorship-request','',applicant);
 assert.equal(response.status,200);
 const {id}=await response.json();
 assert.equal(rows.get(id).payload.attachment_names,undefined);
 assert.equal(rows.get(id).payload.email,applicant.email);
 const inbox=await request('admin-inbox','admin');
 assert.equal((await inbox.json()).requests.find(r=>r.id===id).business_name,applicant.business_name);
});

test('Stripe reconciliation verifies signatures and does not override manual storefront status', async () => {
 const {reconcileListingBilling,isPubliclyVisible,applyStatus}=await import('../netlify/functions/market-directory.mjs');
 let host={business_name:'One Studio',status:'Active',stripe_listing_subscription_id:'sub_only_one',stripe_listing_subscription_status:'active'};
 const event={type:'customer.subscription.updated',livemode:false,data:{object:{id:'sub_only_one',status:'active'}}};
 let subscriptionStatus='unpaid';
 const {default:Stripe}=await import('stripe');
 const stripe=new Stripe('sk_test_fixture_never_sent');
 stripe.subscriptions.retrieve=async id=>({id,livemode:false,status:subscriptionStatus});
 const secret='whsec_isolated_fixture';
 const call=(body=event, valid=true)=>{
   const payload=JSON.stringify(body);
   const sig=stripe.webhooks.generateTestHeaderString({payload,secret:valid?secret:'wrong-secret'});
   return reconcileListingBilling(new Request('https://app.audit.test/api/market-directory/stripe-listing-webhook',
     {method:'POST',headers:{'stripe-signature':sig},body:payload}),{stripe,secret,listHosts:async()=>[host],write:async record=>{host=applyStatus(host,record);}});
 };
 assert.equal((await call(event,false)).status,400);
 assert.equal(isPubliclyVisible(host),true);
 assert.equal((await call({...event,data:{object:{id:'sub_unrelated'}}})).status,200);
 assert.equal(isPubliclyVisible(host),true);
 assert.equal((await call()).status,200);
 assert.equal(host.stripe_listing_subscription_status,'unpaid');
 assert.equal(isPubliclyVisible(host),false);
 assert.equal(isPubliclyVisible({...host,is_sponsored_by_market_directory:true}),true);
 host={...host,status:'Frozen'};
 subscriptionStatus='active';
 assert.equal((await call()).status,200);
 assert.equal(host.stripe_listing_subscription_status,'active');
 assert.equal(isPubliclyVisible(host),false);
});

async function renewal(token) { return handler(new Request('https://app.audit.test/api/market-directory/session-renew', {method:'POST',headers:{Authorization:`Bearer ${token}`}})); }
async function expiredToken(role, claims, elapsed=1000) {
 const original=Date.now; Date.now=()=>original()-12*60*60*1000-elapsed;
 try { return await createRoleToken(role,claims); } finally { Date.now=original; }
}
test('expired access token renews only through account-revalidating endpoint',async()=>{
 seed();const old=await expiredToken('store-host',{email:'owner@example.com',storefront_name:'One Studio'});
 const {readToken}=await import('../netlify/functions/_shared/auth.mjs');assert.equal(await readToken(old),null);
 const response=await renewal(old);assert.equal(response.status,200);const next=await readToken((await response.json()).token);assert.equal(next.role,'store-host');assert.equal(next.storefront_name,'One Studio');
});
test('renewal rejects changed ownership, removed consumers, invalid signatures and excessive expiry',async()=>{
 seed();for(const token of [await expiredToken('store-host',{email:'former@example.com',storefront_name:'One Studio'}),await expiredToken('consumer',{email:'deleted@example.com'}),'forged.signature',await expiredToken('admin',{email:'gilbert.aguirre.office@gmail.com'},31*24*60*60*1000)])assert.equal((await renewal(token)).status,401);
});
test('renewal preserves review scope and cannot promote a token to administrator',async()=>{
 seed();assert.equal((await renewal(await createRoleToken('admin',{email:'owner@example.com'}))).status,401);
 assert.equal((await renewal(await createRoleToken('app-review-admin',{email:'unconfigured@example.com',review_only:true}))).status,401);
 const r=await renewal(await createRoleToken('store-host',{email:'owner@example.com',storefront_name:'One Studio',extra:'discarded'}));assert.equal(r.status,200);
 const {readToken}=await import('../netlify/functions/_shared/auth.mjs');assert.equal((await readToken((await r.json()).token)).extra,undefined);
});
test('consumer and administrator sessions renew with the same role',async()=>{
 seed(); rows.set('consumer-fixture',{id:'consumer-fixture',endpoint:'consumer-signup',payload:{email:'customer@example.com',password_hash:'fixture-hash'}});
 const {readToken}=await import('../netlify/functions/_shared/auth.mjs');
 for(const [role,email] of [['consumer','customer@example.com'],['admin','gilbert.aguirre.office@gmail.com']]) {
  const r=await renewal(await expiredToken(role,{email}));assert.equal(r.status,200);const token=await readToken((await r.json()).token);assert.equal(token.role,role);assert.equal(token.email,email);
 }
});
test('configured review sessions renew without gaining mutation access',async()=>{
 seed();const original=Netlify.env.get;
 const config={MARKET_DIRECTORY_REVIEW_ADMIN_EMAIL:'review-admin@example.com',MARKET_DIRECTORY_REVIEW_ADMIN_PASSWORD:'fixture-only',MARKET_DIRECTORY_REVIEW_OWNER_EMAIL:'review-owner@example.com',MARKET_DIRECTORY_REVIEW_OWNER_CODE:'123456',MARKET_DIRECTORY_REVIEW_OWNER_STOREFRONT:'One Studio'};
 Netlify.env.get=k=>config[k]??original(k);
 try {
  const {readToken}=await import('../netlify/functions/_shared/auth.mjs');
  for(const [role,email] of [['app-review-admin','review-admin@example.com'],['store-host','review-owner@example.com']]) {
   const r=await renewal(await expiredToken(role,{email,review_only:true,storefront_name:'One Studio'}));assert.equal(r.status,200);const next=(await r.json()).token;assert.equal((await readToken(next)).review_only,true);
   const write=await handler(new Request('https://app.audit.test/api/market-directory/storefront-product',{method:'POST',headers:{Authorization:`Bearer ${next}`,'Content-Type':'application/json'},body:JSON.stringify(product)}));assert.equal(write.status,403);
  }
 } finally {Netlify.env.get=original;}
});
test('consumer Ben routes use current account identity and remain separate from admin Ben',async()=>{
 seed();rows.set('consumer-fixture',{id:'consumer-fixture',endpoint:'consumer-signup',payload:{email:'customer@example.com',password_hash:'fixture-hash'}});
 for(const role of ['', 'admin','store-host'])assert.equal((await request('ben-support',role,{message:'Favorites',topic:'favorites'})).status,401);
 assert.equal((await request('ben-support','consumer',{message:'Favorites',topic:'favorites'},{email:'deleted@example.com'})).status,401);
 const r=await request('ben-support','consumer',{message:'Favorites',topic:'favorites'},{email:'customer@example.com'});assert.equal(r.status,200);assert.equal((await r.json()).answers[0].id,'favorites');
 const token=await createRoleToken('consumer',{email:'customer@example.com'});
 const post=body=>handler(new Request('https://app.audit.test/api/market-directory/ben-support-ticket',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify(body)}));
 assert.equal((await post({confirmed:true,request_id:'12345678-1234-1234-1234-123456789abc',message:'Please review a missing favorite',email:'victim@example.com'})).status,200);
 const ticket=[...rows.values()].find(r=>r.source==='ben-consumer-support');assert.equal(ticket.payload.email,'customer@example.com');assert.equal(ticket.status,'pending');
 const own=await request('ben-support-tickets','consumer',undefined,{email:'customer@example.com'});assert.equal((await own.json()).tickets.length,1);
 assert.equal((await request('ben-inbox','consumer',undefined,{email:'customer@example.com'})).status,401);
});

test('consumer Ben authenticates current canonical accounts without reading product history',async()=>{
 seed();rows.set('market_consumer_signup_fixture',{id:'market_consumer_signup_fixture',endpoint:'consumer-signup',payload:{email:'customer@example.com',password_hash:'fixture-only'}});
 rows.set('market_storefront_product_heavy',{endpoint:'storefront-product',payload:{product_id:'heavy',storefront_name:'One Studio'}});
 const original=globalThis.fetch;globalThis.fetch=async(input,options)=>{if(new URL(input).pathname.endsWith('/market_storefront_product_heavy'))throw Error('Unrelated image history must not be read');return original(input,options);};
 try {const response=await request('ben-support','consumer',{message:'Favorites',topic:'favorites'},{email:'customer@example.com'});assert.equal(response.status,200);}finally{globalThis.fetch=original;}
});


const galleryPhoto = {
 business_name: 'One Studio', action: 'add', id: 'gallery-photo-001', caption: 'A studio preview',
 image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1sAAAAASUVORK5CYII='
};
test('gallery writes require current owner identity and reject other storefronts and consumers', async () => {
 seed();
 for (const role of ['', 'consumer']) assert.equal((await request('storefront-gallery', role, galleryPhoto)).status, 401);
 assert.equal((await request('storefront-gallery', 'store-host', {...galleryPhoto,business_name:'Other Studio'})).status, 403);
 assert.equal((await request('storefront-gallery', 'store-host', galleryPhoto, {email:'former@example.com'})).status, 403);
 assert.equal(rows.size, 2);
});
test('gallery saves publish their photo and caption without accepting account or billing changes', async () => {
 seed();
 const r=await request('storefront-gallery','store-host',{...galleryPhoto,email:'attacker@example.com',status:'Frozen',can_manage_products:false});
 assert.equal(r.status,200);
 const photos=(await r.json()).gallery_photos;
 assert.equal(photos.length,1);
 assert.equal(photos[0].caption,galleryPhoto.caption);
 assert.match(photos[0].image,/\/product-media\?asset=gallery-/);
 const host=(await (await request('store-hosts','store-host')).json()).store_hosts[0];
 assert.equal(host.email,'owner@example.com'); assert.equal(host.status,'Active'); assert.equal(host.can_manage_products,true);
 const publicHost=(await (await request('store-hosts','')).json()).store_hosts.find(h=>h.business_name==='One Studio');
 assert.deepEqual(publicHost.gallery_photos,photos);
});
test('gallery upload retries do not duplicate photos or overwrite a newer caption',async()=>{
 seed();
 await request('storefront-gallery','store-host',galleryPhoto);
 await request('storefront-gallery','store-host',{...galleryPhoto,action:'caption',caption:'Updated caption'});
 const retried=await request('storefront-gallery','store-host',galleryPhoto);
 assert.equal(retried.status,200);
 const photos=(await retried.json()).gallery_photos;
 assert.equal(photos.length,1); assert.equal(photos[0].caption,'Updated caption');
});
test('gallery delete is idempotent and stale retries cannot resurrect a deleted photo',async()=>{
 seed();
 await request('storefront-gallery','store-host',galleryPhoto);
 for(let i=0;i<2;i++) assert.equal((await request('storefront-gallery','store-host',{...galleryPhoto,action:'delete'})).status,200);
 assert.equal((await request('storefront-gallery','store-host',galleryPhoto)).status,409);
 assert.equal((await request('storefront-gallery','store-host',{...galleryPhoto,action:'caption'})).status,409);
 const host=(await (await request('store-hosts','store-host')).json()).store_hosts[0];
 assert.deepEqual(host.gallery_photos,[]);
});
test('gallery updates survive unrelated admin storefront saves',async()=>{
 seed();
 await request('storefront-gallery','store-host',galleryPhoto);
 await request('storefront-status','admin',{business_name:'One Studio',business_summary:'New description'});
 const host=(await (await request('store-hosts','store-host')).json()).store_hosts[0];
 assert.equal(host.gallery_photos.length,1);assert.equal(host.business_summary,'New description');
});
test('gallery changes merge independent photos and keep stable order',async()=>{
 seed();
 await Promise.all([
 request('storefront-gallery','store-host',galleryPhoto),
 request('storefront-gallery','store-host',{...galleryPhoto,id:'gallery-photo-002',caption:'Second photo'})
 ]);
 const host=(await (await request('store-hosts','store-host')).json()).store_hosts[0];
 assert.equal(host.gallery_photos.length,2);
 assert.equal(new Set(host.gallery_photos.map(p=>p.id)).size,2);
});
test('gallery rejects invalid images, overlong captions, frozen owners, and review-only sessions',async()=>{
 seed();
 assert.equal((await request('storefront-gallery','store-host',{...galleryPhoto,image:'data:image/png;base64,YQ=='})).status,400);
 assert.equal((await request('storefront-gallery','store-host',{...galleryPhoto,caption:'x'.repeat(501)})).status,400);
 assert.equal((await request('storefront-gallery','store-host',galleryPhoto,{review_only:true})).status,403);
 assert.equal((await request('storefront-gallery','app-review-admin',galleryPhoto,{review_only:true})).status,403);
 await request('storefront-status','admin',{business_name:'One Studio',status:'Frozen'});
 assert.equal((await request('storefront-gallery','store-host',galleryPhoto)).status,403);
});


test('customer lifecycle: signup, duplicate handling, wrong and correct sign-in, profile, favorites, review, sign-out access, deletion revokes token',async()=>{
 seed();
 const post = (endpoint,payload,token='') => handler(new Request(`https://app.audit.test/api/market-directory/${endpoint}`,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},body:JSON.stringify(payload)}));
 const get = (endpoint,token='') => handler(new Request(`https://app.audit.test/api/market-directory/${endpoint}`,{headers:token?{Authorization:`Bearer ${token}`}:{}}));
 const customer={email:'journey@example.com',password:'JourneyPass!123',first_name:'Test',last_name:'Customer',phone:'5035550100'};
 assert.equal((await post('consumer-signup',customer)).status,200);
 assert.equal((await post('consumer-signup',customer)).status,409);
 assert.equal((await post('consumer-session',{...customer,password:'wrong'})).status,401);
 const signIn=await post('consumer-session',customer);assert.equal(signIn.status,200);
 const {consumer_token:token,consumer_refresh_token:refresh}=await signIn.json();assert.ok(token);
 const profile=await get('consumer-profile',token);assert.equal(profile.status,200);assert.equal((await profile.json()).profile.first_name,'Test');
 assert.equal((await post('consumer-profile',{first_name:'Updated',last_name:'Customer',phone:''},token)).status,200);
 assert.equal((await post('storefront-upvote',{consumer_email:customer.email,storefront_name:'One Studio',upvoted:true},token)).status,200);
 const favorites=await get('consumer-favorites?consumer_email=journey%40example.com',token);assert.equal(favorites.status,200);assert.ok(JSON.stringify(await favorites.json()).includes('One Studio'));
 assert.equal((await post('storefront-review',{consumer_email:customer.email,storefront_name:'One Studio',rating:5,body:'A helpful local business.',reviewer_name:'Test Customer'},token)).status,200);
 const reviews=await get('storefront-reviews?storefront_name=One%20Studio');assert.equal(reviews.status,200);assert.ok(JSON.stringify(await reviews.json()).includes('A helpful local business.'));
 assert.equal((await get('consumer-profile')).status,401);
 assert.equal((await post('support-request',{name:'Test Customer',email:customer.email,topic:'Privacy test',message:'A synthetic support request.'},token)).status,200);
 assert.ok([...growthRows.keys()].some(key=>key.startsWith('account/consumer/')));
 assert.ok([...rows.values()].some(row=>row.payload?.requester_email===customer.email));
 assert.equal((await post('consumer-delete-account',{email:customer.email},token)).status,200);
 assert.equal((await get('consumer-profile',token)).status,401);
 assert.equal((await post('consumer-refresh',{consumer_refresh_token:refresh})).status,401);
 assert.ok(![...growthRows.keys()].some(key=>key.startsWith('account/consumer/') || key.includes('/consumer/')));
 assert.ok(![...rows.values()].some(row=>row.payload?.requester_email===customer.email));
 assert.ok(![...rows.values()].some(row=>row.payload?.consumer_email===customer.email));
 assert.equal((await post('consumer-session',customer)).status,401);
 assert.equal((await post('session-renew',{},token)).status,401);
});

test('password-reset credential rotation revokes old consumer writes, deletion, and renewal',async()=>{
 seed();rows.set('market_consumer_signup_fixture',{id:'market_consumer_signup_fixture',endpoint:'consumer-signup',payload:{email:'customer@example.com',password_hash:'fixture-hash',credential_version:'new-version'}});
 const old=await createRoleToken('consumer',{email:'customer@example.com'});
 for(const endpoint of ['consumer-profile','storefront-upvote','consumer-delete-account','session-renew']){
  const r=await handler(new Request(`https://app.audit.test/api/market-directory/${endpoint}`,{method:'POST',headers:{Authorization:`Bearer ${old}`,'Content-Type':'application/json'},body:JSON.stringify({email:'customer@example.com',consumer_email:'customer@example.com',storefront_name:'One Studio',first_name:'A',last_name:'B'})}));assert.equal(r.status,401,endpoint);
 }
});


test('recovery endpoint uses the storage wrapper without exposing unknown account status',async()=>{
 seed();
 for(let index=0;index<2;index++) {
  const r=await request('consumer-recovery-request','',{email:'absent@example.com'});
  assert.equal(r.status,200);assert.equal((await r.json()).ok,true);
 }
});

test('customer signup rejects malformed identity fields before creating an account',async()=>{
 seed();
 for(const payload of [{email:'bad',first_name:'A',last_name:'B'}, {email:'new@example.com',first_name:'',last_name:'B'}, {email:'new@example.com',first_name:'A',last_name:'B',phone:'not a phone'}]) {
  assert.equal((await request('consumer-signup','',{...payload,password:'StrongPass!123'})).status,400);
 }
 assert.equal(rows.size,2);
});


test('frozen owner analytics retain history privately while public analytics exclude it',async()=>{
 seed();rows.get(one).payload.status='Frozen';rows.get(one).payload.can_view_analytics=true;
 rows.set('market_storefront_open_1700000000004_event',{id:'event',endpoint:'storefront-open',createdAt:'2023-11-14T22:13:24Z',payload:{storefront_name:'One Studio'}});
 const privateRead=await request('storefront-analytics','store-host');
 const own=(await privateRead.json()).storefront_analytics;
 assert.equal(own.length,1);assert.equal(own[0].storefront_name,'One Studio');assert.equal(own[0].open_count,1);
 const publicRead=await request('storefront-analytics','');
 assert.ok(!(await publicRead.json()).storefront_analytics.some(row=>row.storefront_name==='One Studio'));
 rows.get(one).payload.can_view_analytics=false;cacheRows.clear();
 assert.equal((await (await request('storefront-analytics','store-host')).json()).storefront_analytics.length,0);
});


test('support history binds to authenticated identity and includes administrator outcomes without exposing other requests',async()=>{
 seed();rows.set('market_consumer_signup_fixture',{id:'market_consumer_signup_fixture',endpoint:'consumer-signup',payload:{email:'customer@example.com',password_hash:'fixture-hash'}});
 const payload={name:'Customer',email:'reply@example.com',topic:'Help',message:'Please help with my saved business.',requester_email:'victim@example.com',requester_role:'admin'};
 const submitted=await request('support-request','consumer',payload,{email:'customer@example.com'});assert.equal(submitted.status,200);
 const {id}=await submitted.json();assert.equal(rows.get(id).payload.requester_email,'customer@example.com');
 assert.equal((await request('admin-request-status','admin',{id,status:'resolved',outcome:'Your saved business is available again.'})).status,200);
 const history=await request('support-requests','consumer',undefined,{email:'customer@example.com'});const tickets=(await history.json()).requests;
 assert.equal(tickets.length,1);assert.equal(tickets[0].status,'resolved');assert.equal(tickets[0].outcome,'Your saved business is available again.');
 assert.equal((await request('support-requests','')).status,401);
 assert.equal((await (await request('support-requests','store-host')).json()).requests.length,0);
 const guest=await request('support-request','',{...payload,email:'customer@example.com'});assert.equal(guest.status,200);
 const guestRecord=rows.get((await guest.json()).id);assert.equal(guestRecord.payload.requester_email,undefined);
 const own=await request('support-requests','consumer',undefined,{email:'customer@example.com'});assert.equal((await own.json()).requests.length,1);
});


test('URL catalog reduces inline payloads and image route rejects hidden stores, private fields and stale versions',async()=>{
 seed();rows.get(one).payload.cover_image_data_url='data:image/png;base64,aGVsbG8=';
 const catalog=await request('store-hosts?media_urls=1','');const host=(await catalog.json()).store_hosts.find(host=>host.business_name==='One Studio');
 assert.ok(host.cover_image_data_url.startsWith('https://app.audit.test/api/market-directory/storefront-media?'));
 const image=await handler(new Request(host.cover_image_data_url));assert.equal(image.status,200);assert.equal(image.headers.get('Content-Type'),'image/png');assert.equal(await image.text(),'hello');
 const cached=await handler(new Request(host.cover_image_data_url,{headers:{'If-None-Match':image.headers.get('ETag')}}));assert.equal(cached.status,304);
 const stale=new URL(host.cover_image_data_url);stale.searchParams.set('version','old');assert.equal((await handler(new Request(stale))).status,404);
 const privateField=new URL(host.cover_image_data_url);privateField.searchParams.set('field','authorization_signature_data_url');assert.equal((await handler(new Request(privateField))).status,404);
 rows.get(one).payload.status='Frozen';cacheRows.clear();assert.equal((await handler(new Request(host.cover_image_data_url))).status,404);
});

test('saved branding resolves at one stable public URL and remains private when the storefront freezes', async () => {
  seed();
  const payload = rows.get(one).payload;
  const cover = 'data:image/png;base64,aGVsbG8=';
  const logo = 'data:image/png;base64,d29ybGQ=';
  payload.cover_image_data_url = cover;
  payload.logo_image_data_url = logo;
  const catalog = async role => (await (await request('store-hosts?media_urls=1',role)).json())
    .store_hosts.find(host => host.business_name === 'One Studio');
  const guest = await catalog('');
  const newer = 'market_storefront_status_1700000000002_brand_urls';
  rows.set(newer,{id:newer,endpoint:'storefront-status',createdAt:'2023-11-14T22:13:20.002Z',payload:{
    business_name:'One Studio',cover_image_data_url:guest.cover_image_data_url,logo_image_data_url:guest.logo_image_data_url,
    storefront_content:{galleryEnabled:false}
  }});
  cacheRows.clear();
  for (const role of ['', 'consumer', 'admin', 'store-host', 'admin']) {
    const host = await catalog(role);
    assert.equal(host.cover_image_data_url,guest.cover_image_data_url);
    assert.equal(host.logo_image_data_url,guest.logo_image_data_url);
  }
  assert.equal(await (await handler(new Request(guest.cover_image_data_url))).text(),'hello');
  assert.equal(await (await handler(new Request(guest.logo_image_data_url))).text(),'world');

  rows.get(newer).payload.status = 'Frozen';
  cacheRows.clear();
  assert.equal((await handler(new Request(guest.cover_image_data_url))).status,404);
  const privateHost = await catalog('store-host');
  assert.ok(new URL(privateHost.cover_image_data_url).searchParams.has('access'));
  assert.equal(await (await handler(new Request(privateHost.cover_image_data_url))).text(),'hello');
  const wrongStore = new URL(privateHost.cover_image_data_url);
  wrongStore.searchParams.set('storefront','Other Studio');
  assert.equal((await handler(new Request(wrongStore))).status,404);
});

test('owner publishing history backfills earlier cities, paginates, and excludes other owners', async () => {
  seed();
  Object.assign(rows.get(one).payload,{city:'Portland',state:'OR'});
  const legacyCity = '1'.repeat(24);
  const now = Date.now();
  const add = (business, n, story = false, removed = false) => {
    const t = now - (story ? 172800000 : n * 1000);
    const id = `community-local/${legacyCity}/community_${story ? 'story' : 'post'}_${t}_${crypto.randomUUID()}`;
    rows.set(id,{id,business,city:'Vancouver',state:'WA',message:'Earlier post ' + n,created:new Date(t).toISOString(),...(removed ? {status:'removed'} : {})});
  };
  for (let i = 1; i <= 19; i++) add('One Studio',i);
  add('One Studio',20,true);
  add('Other Studio',21);
  add('One Studio',22,false,true);
  const history = async (query = '?limit=15') => (await request('community-mine' + query,'store-host')).json();
  assert.equal((await request('community-mine','')).status,401);
  assert.deepEqual((await (await request('community-mine?limit=3','store-host',undefined,{review_only:true})).json()).posts,[]);
  const dash = await history('?limit=3');
  assert.equal(dash.posts.length,3);
  assert.equal(dash.posts[0].message,'Earlier post 1');
  assert.ok(dash.posts.every(post => post.city === 'Vancouver'));
  const first = await history();
  assert.equal(first.posts.length,15);
  const second = await history('?limit=15&before=' + encodeURIComponent(first.next));
  const posts = first.posts.concat(second.posts);
  assert.equal(posts.length,20);
  assert.equal(new Set(posts.map(post => post.id)).size,20);
  assert.equal(posts.at(-1).expired,true);
  assert.equal(posts.at(-1).editable,false);
  assert.ok(posts.every(post => post.business === 'One Studio' && post.message !== 'Earlier post 22'));
  assert.ok([...rows.keys()].some(key => key.endsWith('/indexed-v1')));
  const publicFeed = await (await request('community-feed?city=Portland&state=OR','')).json();
  assert.equal(publicFeed.posts.length,0);
  assert.equal(publicFeed.stories.length,0);
});


test('administrator archive survives reload, is private, and restores as frozen without publishing',async()=>{
 seed();rows.get(one).payload.status='Scheduled for Deletion';
 const id='12345678-1234-1234-1234-123456789abc';
 assert.equal((await request('storefront-archive','consumer',{id,business_name:'One Studio'})).status,401);
 assert.equal((await request('storefront-archive','admin',{id,business_name:'One Studio'})).status,200);
 assert.equal((await request('storefront-archives','')).status,401);
 const archived=(await (await request('storefront-archives','admin')).json()).archives;
 assert.equal(archived.length,1);assert.equal(archived[0].deletionCause,'Archived by an administrator');
 assert.equal((await (await request('store-hosts','admin')).json()).store_hosts.some(host=>host.business_name==='One Studio'),false);
 assert.equal((await request('storefront-restore','admin',{id})).status,200);
 const restored=(await (await request('store-hosts','admin')).json()).store_hosts.find(host=>host.business_name==='One Studio');assert.equal(restored.status,'Frozen');
 assert.equal((await (await request('store-hosts','')).json()).store_hosts.some(host=>host.business_name==='One Studio'),false);
 assert.equal((await (await request('storefront-archives','admin')).json()).archives.length,0);
});


test('reviews enforce rating limits, canonical private identity projection and truthful allowed feedback badges',async()=>{
 seed();rows.set('market_consumer_signup_fixture',{id:'market_consumer_signup_fixture',endpoint:'consumer-signup',payload:{email:'customer@example.com',first_name:'Test',last_name:'Customer',password_hash:'fixture-hash'}});
 const payload={consumer_email:'customer@example.com',storefront_name:'One Studio',body:'A helpful business.',rating:5,reviewer_name:'Fake Administrator',purchased:true,badges:['Verified buyer','Polite','Polite']};
 for(const rating of [0,6,2.5])assert.equal((await request('storefront-review','consumer',{...payload,rating},{email:payload.consumer_email})).status,400);
 assert.equal((await request('storefront-review','consumer',{...payload,body:' '},{email:payload.consumer_email})).status,400);
 const response=await request('storefront-review','consumer',payload,{email:payload.consumer_email});assert.equal(response.status,200);
 const saved=rows.get((await response.json()).id).payload;assert.equal(saved.reviewer_name,'Test C.');assert.deepEqual(saved.badges,['Polite']);
});


test('metadata-only product update keeps cover and gallery while an explicit clear removes both through the real handler',async()=>{
 seed();rows.set('market_storefront_product_1700000000005_photo',{id:'photo-row',endpoint:'storefront-product',createdAt:'2023-11-14T22:13:25Z',payload:{...product,updated_at:'2023-11-14T22:13:25Z',product_image_url:'https://example.com/cover.jpg',product_image_asset_key:'old-cover',product_photo_urls:['https://example.com/cover.jpg','https://example.com/detail.jpg']}});
 let response=await request('storefront-product','store-host',{...product,product_title:'Edited description only'});assert.equal(response.status,200);
 let saved=rows.get((await response.json()).id).payload;assert.equal(saved.product_image_url,'https://example.com/cover.jpg');assert.deepEqual(saved.product_photo_urls,['https://example.com/cover.jpg','https://example.com/detail.jpg']);
 response=await request('storefront-product','store-host',{...product,product_image_url:'',product_photo_urls:[]});assert.equal(response.status,200);
 saved=rows.get((await response.json()).id).payload;assert.equal(saved.product_image_url,'');assert.deepEqual(saved.product_photo_urls,[]);assert.equal(saved.product_image_asset_key,undefined);
});

test('real customer login issues a revocable device session and sign out denies refresh and old access',async()=>{
 seed();const customer={email:'device-journey@example.com',first_name:'Device',last_name:'Customer',password:'DevicePass!123'};
 assert.equal((await request('consumer-signup','',customer)).status,200);
 const signIn=await request('consumer-session','',customer);assert.equal(signIn.status,200);const session=await signIn.json();assert.ok(session.consumer_refresh_token);
 const post=(path,payload,token='')=>handler(new Request(`https://app.audit.test/api/market-directory/${path}`,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},body:JSON.stringify(payload)}));
 assert.equal((await post('consumer-refresh',{consumer_refresh_token:session.consumer_refresh_token})).status,200);
 assert.equal((await post('consumer-logout',{consumer_refresh_token:session.consumer_refresh_token})).status,200);
 assert.equal((await post('consumer-refresh',{consumer_refresh_token:session.consumer_refresh_token})).status,401);
 assert.equal((await post('consumer-profile',{first_name:'Revoked',last_name:'Device'},session.consumer_token)).status,401);
 assert.equal((await post('session-renew',{},session.consumer_token)).status,401);
});


test('online-only public listings withhold the complete private street address including ZIP, while scoped owners retain their own details',async()=>{
 seed();Object.assign(rows.get(one).payload,{has_physical_location:false,street_address:'123 Private Home Lane',address_line_2:'Unit 7',postal_code:'98661',city:'Vancouver',state:'WA'});
 const publicHosts=(await (await request('store-hosts','')).json()).store_hosts;
 const visible=publicHosts.find(h=>h.business_name==='One Studio');
 assert.equal(visible.street_address,'');assert.equal(visible.address_line_2,'');assert.equal(visible.postal_code,'');assert.equal(visible.city,'Vancouver');assert.equal(visible.state,'WA');
 const own=(await (await request('store-hosts','store-host')).json()).store_hosts;
 assert.equal(own.length,1);assert.equal(own[0].postal_code,'98661');assert.equal(own[0].street_address,'123 Private Home Lane');
});

test('App Review administrator reads only public storefronts without private identity, signatures, billing or hidden listings',async()=>{
 seed();
 Object.assign(rows.get(one).payload,{has_physical_location:false,street_address:'Private home address',postal_code:'98765',authorization_signature_data_url:'private-signature-canary',subscription_id:'private-billing-canary'});
 rows.get(two).payload.status='Frozen';
 const response=await request('store-hosts','app-review-admin',undefined,{review_only:true});
 assert.equal(response.status,200);assert.equal(response.headers.get('Cache-Control'),'no-store');
 const result=await response.json();assert.equal(result.store_hosts.length,1);
 const encoded=JSON.stringify(result);
 for(const secret of ['owner@example.com','Private administrator note','Private home address','98765','private-signature-canary','private-billing-canary','Other Studio']) assert.ok(!encoded.includes(secret),secret);
 const full=(await (await request('store-hosts','admin')).json()).store_hosts;
 assert.equal(full.length,2);assert.equal(full.find(h=>h.business_name==='One Studio').email,'owner@example.com');
});

test('App Review roles cannot read live tickets, customer contacts, orders, archives, agreements or AI drafts',async()=>{
 seed();
 for(const [endpoint,key] of Object.entries({'admin-inbox':'requests','consumer-contacts':'consumer_contacts','merchant-contacts':'merchant_contacts','storefront-orders':'storefront_orders','storefront-archives':'archives','store-host-agreements':'agreements','storefront-products-review':'storefront_products','support-requests':'requests'})) {
  for(const role of ['app-review-admin','store-host']) {
   const response=await request(endpoint,role,undefined,{review_only:true});assert.equal(response.status,200,endpoint);
   assert.deepEqual((await response.json())[key],[],endpoint);
  }
 }
 for(const endpoint of ['ben-inbox','ben-outreach-admin','daily-watch']) assert.equal((await request(endpoint,'app-review-admin',undefined,{review_only:true})).status,403,endpoint);
});

test('App Review owner display excludes hidden addresses, billing and legal material and has no editing permissions',async()=>{
 seed();Object.assign(rows.get(one).payload,{has_physical_location:false,street_address:'Private home address',postal_code:'98765',authorization_signature_data_url:'private-signature-canary',subscription_id:'private-billing-canary'});
 const response=await request('store-hosts','store-host',undefined,{review_only:true,email:'review@example.com'});
 const hosts=(await response.json()).store_hosts;assert.equal(hosts.length,1);
 const host=hosts[0];assert.equal(host.email,'review@example.com');assert.equal(host.owner_name,'Review Owner');
 assert.equal(host.can_manage_products,false);assert.equal(host.can_request_edits,false);assert.equal(host.can_view_customer_contacts,false);
 for(const secret of ['owner@example.com','Private administrator note','Private home address','98765','private-signature-canary','private-billing-canary']) assert.ok(!JSON.stringify(host).includes(secret),secret);
});

test('App Review cannot obtain unpublished products through either catalog or owned-catalog routes',async()=>{
 seed();
 for(const [suffix,status] of [['visible','listed'],['private-draft','pending_review']]) {
  const id='market_storefront_product_review_'+suffix;
  rows.set(id,{id,endpoint:'storefront-product',createdAt:new Date().toISOString(),payload:{storefront_name:'One Studio',product_id:suffix,product_title:suffix,product_description:'Test offering',status}});
 }
 for(const endpoint of ['storefront-products','storefront-products-owned']) {
  const response=await request(endpoint,'app-review-admin',undefined,{review_only:true});assert.equal(response.status,200);
  const body=await response.json();assert.ok(!JSON.stringify(body).includes('private-draft'));
 }
});


test('managed Plus saves survive 2 to 3 to 4 onboarding reopen reads with sponsorship rollout disabled', async () => {
 seed(); for (const row of rows.values()) Object.assign(row.payload,{status:'Frozen',onboarding_stage:'quality_control'});
 const drafts=async()=> (await (await request('store-hosts','admin')).json()).store_hosts.filter(h=>h.onboarding_stage==='quality_control');
 assert.equal((await drafts()).length,2);
 const profile=n=>({business_name:'Private Intake '+n,owner_name:'Contact '+n,email:'intake'+n+'@example.test',city:'Vancouver',state:'WA',category_name:'Cleaning Services',status:'Frozen',onboarding_action:'start'});
 for(const n of [3,4]) {
  const response=await request('admin-sponsored-enrollment','admin',profile(n)); assert.equal(response.status,200,await response.clone().text());
  assert.equal((await drafts()).length,n); assert.equal((await drafts()).length,n);
 }
 assert.equal((await request('admin-sponsored-enrollment','admin',profile(4))).status,200);
 assert.equal((await drafts()).length,4,'Repeated submit must not duplicate the merchant');
 assert.equal((await (await request('store-hosts','')).json()).store_hosts.length,0);
 assert.equal([...rows.values()].filter(r=>r.endpoint==='storefront-enrollment-email').length,0);
});

test('move existing Frozen or published storefront to onboarding preserves stable ID and content and clears preview approval',async()=>{
 for(const status of ['Frozen','Active','Late Member']) {
  seed();Object.assign(rows.get(one).payload,{owner_name:'Owner One',status,onboarding_stage:status==='Active'?'published':undefined,onboarding_qc_at:'2026-11-20T12:00Z',onboarding_owner_permission_at:'2026-11-21T12:00Z',business_summary:'Preserve the original description'});
  const hosts=async()=> (await (await request('store-hosts','admin')).json()).store_hosts;
  const before=(await hosts()).find(h=>h.business_name==='One Studio');
  const response=await request('storefront-status','admin',{business_name:'One Studio',onboarding_action:'restart'});
  assert.equal(response.status,200,await response.clone().text());
  const after=(await hosts()).find(h=>h.business_name==='One Studio');
  assert.equal(after.directory_id,before.directory_id);assert.equal(after.status,'Frozen');assert.equal(after.onboarding_stage,'quality_control');
  assert.equal(after.business_summary,before.business_summary);assert.equal(after.email,before.email);
  assert.equal(after.onboarding_owner_permission_at,'');assert.equal(after.onboarding_qc_at,'');
  assert.equal((await hosts()).filter(h=>h.business_name==='One Studio').length,1);
  assert.equal([...rows.values()].filter(r=>r.endpoint==='storefront-enrollment-email').length,0);
 }
});

test('backtracking cannot be done by owner, review or anonymous clients or undo scheduled deletion',async()=>{
 seed();for(const role of ['store-host','consumer',''])assert.notEqual((await request('storefront-status',role,{business_name:'One Studio',onboarding_action:'restart'})).status,200);
 assert.notEqual((await request('storefront-status','admin',{business_name:'One Studio',onboarding_action:'restart'},{review_only:true})).status,200);
 rows.get(one).payload.status='Scheduled for Deletion';cacheRows.clear();
 assert.equal((await request('storefront-status','admin',{business_name:'One Studio',onboarding_action:'restart'})).status,409);
});
