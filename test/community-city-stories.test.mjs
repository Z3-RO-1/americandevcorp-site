import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

test('stories require owner publication; board posts stay in the signed-in storefront city', async t => {
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const server = spawn(process.execPath, [fileURLToPath(new URL('../scripts/test-directory-server.mjs', import.meta.url))], {
    env: { ...process.env, DIRECTORY_TEST_PORT: String(port) }, stdio: ['ignore','pipe','inherit']
  });
  t.after(() => server.kill());
  await Promise.race([once(server.stdout, 'data'), once(server, 'exit').then(() => {throw Error('Fixture failed to start');})]);
  const root = 'http://127.0.0.1:' + port;
  async function api(path, body, token, status = 200) {
    const r = await fetch(root + '/api/market-directory/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type':'application/json', ...(token ? { Authorization:'Bearer ' + token } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    const result = await r.json();
    assert.equal(r.status, status, result.error);
    return result;
  }
  const feed = (city, state) => api('community-feed?' + new URLSearchParams({city,state}));
  const email = 'fixture-owner@example.com';
  await api('store-host-code-request', {email});
  const mail = (await (await fetch(root + '/__state')).json()).emails.at(-1);
  const code = mail.text.match(/sign-in code is (\d{6})/)[1];
  const token = (await api('store-host-code-verify', {email,code})).store_host_token;
  assert.deepEqual((await feed('Vancouver','WA')).stories, []);
  await api('community-post', {kind:'story',photoID:'qa-photo-1'}, null, 403);
  await api('community-post', {kind:'story',photoID:'not-my-photo'}, token, 400);
  await api('community-post', {message:'A local post',city:'Portland',state:'OR'}, token);
  assert.deepEqual((await feed('Vancouver','Washington')).stories, []);
  await api('community-post', {kind:'story',photoID:'qa-photo-1'}, token);
  const local = await feed('Vancouver','wa');
  assert.equal(local.posts.length, 1);
  assert.equal(local.stories.length, 1);
  assert.equal(local.stories[0].photoID, 'qa-photo-1');
  const storyID = local.stories[0].id;
  const postID = local.posts[0].id;
  const admin = await api('admin-session', {email:'gilbert.aguirre.office@gmail.com',password:'WalkthroughOnly!123'});
  await api('community-edit', {id:postID,message:'Local update edited'}, token);
  assert.equal((await feed('Vancouver','WA')).posts[0].message,'Local update edited');
  await api('community-report', {id:storyID,reason:'Please review this story'});
  await api('community-reports', null, token, 401);
  const inbox = await api('community-reports', null, admin.admin_token);
  assert.equal(inbox.openCount, 1);
  assert.equal(inbox.reports[0].id, storyID);
  const photoURL = new URL(inbox.reports[0].photoURL);
  assert.equal(photoURL.origin, root);
  assert.ok(photoURL.searchParams.get('access'));
  const photo = await fetch(photoURL);
  assert.equal(photo.status, 200);
  assert.match(photo.headers.get('content-type'), /^image\//);
  await api('community-remove', {id:storyID}, token);
  assert.equal((await feed('Vancouver','WA')).stories.length,0);
  assert.equal((await api('community-mine',null,token)).posts.length,1);
  for(let i=0;i<19;i++) await api('community-post', {message:'Post ' + i}, token);
  const page1=await feed('Vancouver','WA');
  assert.equal(page1.posts.length,15);
  assert.ok(page1.next);
  const page2=await api('community-feed?' + new URLSearchParams({city:'Vancouver',state:'WA',before:page1.next}));
  assert.equal(page2.posts.length,5);
  assert.equal(page2.next,null);
  assert.equal(new Set([...page1.posts,...page2.posts].map(post=>post.id)).size,20);
  for (const [city,state] of [['Mira Loma','CA'],['Portland','OR'],['Vancouver','OR']]) {
    const result = await feed(city,state);
    assert.equal(result.posts.length + result.stories.length, 0);
  }
  const corrected = 'fixture-owner-corrected@example.com';
  await api('storefront-status', {business_name:'Journey Test Studio',owner_name:'Corrected Fixture',email:corrected}, admin.admin_token);
  await api('community-mine', null, token, 401);
  const before = (await (await fetch(root + '/__state')).json()).emails.length;
  await api('store-host-code-verify', {email,code}, null, 401);
  await api('store-host-code-request', {email}, null, 429);
  assert.equal((await (await fetch(root + '/__state')).json()).emails.length, before);
  await api('store-host-code-request', {email:corrected});
  const updateMail = (await (await fetch(root + '/__state')).json()).emails.at(-1);
  assert.deepEqual([updateMail.to].flat(), [corrected]);
  const nextCode = updateMail.text.match(/sign-in code is (\d{6})/)[1];
  const signedIn = await api('store-host-code-verify', {email:corrected,code:nextCode});
  const owned = await api('store-hosts', null, signedIn.store_host_token);
  assert.equal(owned.store_hosts[0].business_name, 'Journey Test Studio');
  assert.equal(owned.store_hosts[0].email, corrected);
  assert.equal(owned.store_hosts[0].owner_name, 'Corrected Fixture');

  const business_name = 'Onboarding Test Studio';
  const adminAction = (fields, status = 200) => api('storefront-status', {business_name,...fields}, admin.admin_token, status);
  const stage = async () => (await api('store-hosts', null, admin.admin_token)).store_hosts.find(h => h.business_name === business_name);
  const isPublic = async () => (await api('store-hosts')).store_hosts.some(h => h.business_name === business_name);
  await adminAction({owner_name:'Draft Owner',email:'draft@example.com',status:'Frozen',onboarding_action:'start'});
  assert.equal((await stage()).onboarding_stage, 'quality_control');
  assert.equal(await isPublic(),false);
  await adminAction({status:'Active'},409);
  await adminAction({onboarding_action:'send_to_owner'},409);
  await adminAction({onboarding_action:'approve_qc'});
  await adminAction({onboarding_action:'publish'},409);
  await adminAction({onboarding_action:'send_to_owner'});
  const previewEmail = (await (await fetch(root + '/__state')).json()).emails.at(-1);
  assert.deepEqual([previewEmail.to].flat(), ['draft@example.com']);
  assert.match(previewEmail.text, /permission to publish/);
  assert.equal((await stage()).onboarding_stage, 'awaiting_owner');
  await adminAction({onboarding_action:'record_permission'});
  assert.ok((await stage()).onboarding_owner_permission_at);
  assert.equal(await isPublic(),false);
  await adminAction({onboarding_action:'publish'});
  assert.equal((await stage()).onboarding_stage,'published');
  assert.equal(await isPublic(),true);
});
