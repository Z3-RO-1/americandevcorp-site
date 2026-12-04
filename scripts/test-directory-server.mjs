// Local-only integration harness. No production credentials, mail, billing, or outbound fetches.
import http from 'node:http';
import {createHash} from 'node:crypto';
const etag = value => '"' + createHash('sha256').update(JSON.stringify(value)).digest('hex') + '"';
const port = Number(process.env.DIRECTORY_TEST_PORT || 8779);
const stores = new Map();
const emails = [];
const requests = [];
const failures = new Map();
const rows = name => { if (!stores.has(name)) stores.set(name,new Map()); return stores.get(name); };
globalThis.netlifyBlobsContext=Buffer.from(JSON.stringify({siteID:'native-journey-fixture',token:'fixture-only',edgeURL:'https://blobs.native.test',uncachedEdgeURL:'https://blobs.native.test'})).toString('base64');
const localConfiguration={ADMIN_SESSION_SECRET:'native-local-fixture-signing-secret',ADMIN_PASSWORD:'WalkthroughOnly!123',RESEND_API_KEY:'offline-test-mail-adapter',FROM_EMAIL:'Directory QA <qa@example.invalid>'};
if (process.env.DIRECTORY_TEST_SUBSCRIPTION === "1") localConfiguration.MARKET_OWNER_SUBSCRIPTIONS_ENABLED = "1";
if (process.env.DIRECTORY_TEST_SPONSORSHIP === "1") localConfiguration.MARKET_DIRECTORY_SPONSORSHIP_ENABLED = "1";
if (process.env.DIRECTORY_TEST_SPONSORSHIP_PILOT_EMAIL) {
 localConfiguration.MARKET_DIRECTORY_SPONSORSHIP_PILOT_EMAIL = process.env.DIRECTORY_TEST_SPONSORSHIP_PILOT_EMAIL;
}
globalThis.Netlify={env:{get:name=>localConfiguration[name]}};
globalThis.fetch=async(input,init={})=>{
 const url=new URL(input);
 if(url.hostname==='api.resend.com'&&url.pathname==='/emails'){const mail=JSON.parse(init.body);emails.push({...mail,id:'offline-mail-'+emails.length});return Response.json({id:'offline-mail-'+emails.length});}
 if(url.hostname!=='blobs.native.test') throw new Error('Outbound network blocked in native integration harness.');
 const parts=url.pathname.split('/').filter(Boolean).map(decodeURIComponent), store=rows(parts[1]), key=parts.slice(2).join('/');
 const method=(init.method||'get').toLowerCase();
 if(!key) return Response.json({blobs:[...store.keys()].filter(k=>k.startsWith(url.searchParams.get('prefix')||'')).map(key=>({key})),directories:[]});
 if(method==='put') {
  const headers=new Headers(init.headers);
  if(headers.get('if-none-match')==='*' && store.has(key)) return new Response(null,{status:412});
  if(headers.has('if-match') && (!store.has(key) || headers.get('if-match')!==etag(store.get(key)))) return new Response(null,{status:412});
  const body=typeof init.body==='string'?JSON.parse(init.body):init.body;
  store.set(key,body);return Response.json({},{headers:{ETag:etag(body)}});
 }
 if(method==='delete'){store.delete(key);return Response.json({});}
 if(!store.has(key)) return new Response(null,{status:404});
 const saved=store.get(key);
 return saved instanceof ArrayBuffer || ArrayBuffer.isView(saved) ? new Response(saved) : Response.json(saved,{headers:{ETag:etag(saved)}});
};
function reset(){
 stores.clear();emails.length=0;requests.length=0;failures.clear();
 rows('site:market-directory-beta-intake').set('market_storefront_status_1700000000000_fixture',{
  id:'market_storefront_status_1700000000000_fixture',endpoint:'storefront-status',createdAt:'2023-11-14T22:13:20Z',payload:{business_name:'Journey Test Studio',email:'fixture-owner@example.com',owner_name:'Fixture Owner',status:'Active',is_public_listing:true,category_name:'Local Services',city:'Vancouver',state:'WA',county_name:'Clark',business_summary:'An isolated business for customer journey tests.',can_request_edits:true,can_view_analytics:true,agreement_accepted:true,setup_package_purchased:true,is_live_subscription_active:true,has_physical_location:false,hours_display_mode:'online',can_manage_products:true}
 });
 const intake=rows('site:market-directory-beta-intake');
 if (localConfiguration.MARKET_OWNER_SUBSCRIPTIONS_ENABLED) {
  const id = 'market_storefront_status_1700000000500_membership';
  intake.set(id,{id,endpoint:'storefront-status',source:'apple-owner-enrollment',createdAt:'2023-11-14T22:14:00Z',payload:{
    business_name:'Sample Studio',email:'membership-owner@example.invalid',owner_name:'Sample Owner',
    status:'Active',category_name:'Local Services',city:'Portland',state:'OR',can_request_edits:true,
    owner_subscription_account_token:'28889523-0C21-4DA5-818F-39A6C221E4F9',is_sponsored_by_market_directory:false
  }});
 }
 const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X6x8AAAAASUVORK5CYII=';
 const host=intake.get('market_storefront_status_1700000000000_fixture');
 host.payload.hours='Online shopping — no set opening hours';
 host.payload.storefront_content={productsEnabled:true,galleryEnabled:true,aboutEnabled:true,reviewsEnabled:true};
 for (const [index,caption] of ['First reference photo','Second reference photo'].entries()) {
  const id=`market_storefront_status_${1700000000100+index}_gallery`;
  intake.set(id,{id,endpoint:'storefront-status',createdAt:new Date(1700000000100+index).toISOString(),payload:{business_name:'Journey Test Studio',gallery_photo_change:{action:'add',id:`qa-photo-${index+1}`,image,caption}}});
 }
 const extraContent={productsEnabled:false,overviewEnabled:true,portfolioEnabled:true,servicesEnabled:true,aboutEnabled:true,reviewsEnabled:true,galleryEnabled:true,headline:'Thoughtful work for your space.',introduction:'A local test business for the full walkthrough.',overviewImage:image,services:[],steps:[{id:'discover',title:'Discover',body:'Share your ideas.'}],projects:[{id:'project',title:'Reference project',summary:'A sample project for gallery navigation.',location:'Vancouver, WA',images:[{id:'project-photo',image,caption:'Project detail'}]}],serviceCatalog:[{id:'consultation',title:'Design consultation',body:'Discuss the next steps for your space.',category:'Design',image:'',spanishTitle:'Consulta de diseño',spanishBody:'',spanishCategory:'Diseño',highlighted:true,pricing:{kind:'fixed',amount:'75',maximum:'',currency:'USD'},durationMinutes:60,variants:[]}]};
 for(const [suffix,name,email,status] of [['services','Walkthrough Services Studio','services-owner@example.invalid','Active'],['frozen','Walkthrough Frozen Studio','frozen-owner@example.invalid','Frozen']]) {
  intake.set('market_storefront_status_1700000000300_'+suffix,{id:'host-'+suffix,endpoint:'storefront-status',createdAt:'2023-11-14T22:15:00Z',payload:{business_name:name,email,owner_name:'QA Owner',status,category_name:'Interior Design',city:'Vancouver',state:'WA',county_name:'Clark',business_summary:'An isolated business for end-to-end owner and Admin testing.',about_story:'A local team focused on clear communication.',has_physical_location:false,hours:'By appointment',hours_display_mode:'appointment',phone:'503-555-0100',website:'https://example.invalid',can_manage_products:true,can_request_edits:true,can_view_analytics:true,agreement_accepted:true,setup_package_purchased:true,is_live_subscription_active:true,cover_image_data_url:image,profile_image_data_url:image,storefront_content:structuredClone(extraContent)}});
 }
 for(let number=1;number<=13;number++){
  const id=`market_storefront_product_${1700000000000+number}_fixture`;
  intake.set(id,{id,endpoint:'storefront-product',createdAt:new Date(1700000000000+number).toISOString(),payload:{product_id:`qa-product-${number}`,storefront_name:'Journey Test Studio',product_title:`${number}. QA Offering`,product_description:'An isolated product for navigation and pagination tests.',price:'$10',storefront_category:number<=7?'Main Course':'Breads',status:'listed'}});
 }

}
reset();
const {default:handler}=await import('../netlify/functions/market-directory.mjs');
http.createServer(async(req,res)=>{
 try{
  if(req.url==='/__reset' && req.method==='POST'){reset();res.writeHead(200,{'Content-Type':'application/json'});res.end('{"ok":true}');return;}
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  const endpoint=new URL(req.url,'http://127.0.0.1').pathname.split('/').at(-1);
  if(req.url==='/__health'){res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({ok:true,realBackendHandler:true,isolatedStorage:true,outboundNetworkBlocked:true}));return;}
  if(req.url==='/__state'){res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({fixtureOnly:true,emails,requests,records:[...rows('site:market-directory-beta-intake').values()]}));return;}
  if(req.url==='/__fail-next'&&req.method==='POST'){const control=JSON.parse(Buffer.concat(chunks));failures.set(control.endpoint,control.status||503);res.writeHead(200,{'Content-Type':'application/json'});res.end('{"ok":true}');return;}
  const event={endpoint,method:req.method};
  if(endpoint==='admin-session'){
   const p=JSON.parse(Buffer.concat(chunks));
   event.fixtureIdentityMatches=p.email==='gilbert.aguirre.office@gmail.com';
   event.fixturePasswordMatches=p.password===localConfiguration.ADMIN_PASSWORD;
   event.emailLength=String(p.email||'').length;
  }
  requests.push(event);
  if(failures.has(endpoint)){const status=failures.get(endpoint);failures.delete(endpoint);res.writeHead(status,{'Content-Type':'application/json'});res.end('{"ok":false,"error":"Simulated connection interruption. Try again."}');return;}
  const request=new Request(`http://127.0.0.1:${port}${req.url}`,{method:req.method,headers:req.headers,...(!['GET','HEAD'].includes(req.method)?{body:Buffer.concat(chunks)}:{})});
  const response=await handler(request);res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
 }catch(error){console.error(error.message);res.writeHead(500,{'Content-Type':'application/json'});res.end('{"error":"Local integration harness failed"}');}
}).listen(port,'127.0.0.1',()=>console.log(`Isolated directory API listening on 127.0.0.1:${port}`));
