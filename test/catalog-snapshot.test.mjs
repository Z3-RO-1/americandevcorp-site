import test from 'node:test';
import assert from 'node:assert/strict';
import {createHostSnapshotCache} from '../netlify/functions/_shared/catalog-snapshot.mjs';
function harness(){const records=new Map();let calls=0,clock=10000;const cache=createHostSnapshotCache({store:{get:async k=>structuredClone(records.get(k)),setJSON:async(k,v)=>records.set(k,structuredClone(v))},now:()=>clock,maximumAge:100});const load=async()=>{calls++;return [{id:calls}];};return {cache,load,records,get calls(){return calls;},set clock(v){clock=v;}};}
test('valid snapshot avoids repeated full history reconstruction',async()=>{const h=harness();assert.deepEqual(await h.cache.read(h.load),[{id:1}]);assert.deepEqual(await h.cache.read(h.load),[{id:1}]);assert.equal(h.calls,1);});
test('source changes invalidate cached visibility and account details',async()=>{const h=harness();await h.cache.read(h.load);await h.cache.invalidate();assert.deepEqual(await h.cache.read(h.load),[{id:2}]);});
test('security-sensitive reads can bypass the derived cache',async()=>{const h=harness();await h.cache.read(h.load);assert.deepEqual(await h.cache.read(h.load,{fresh:true}),[{id:2}]);});
test('expired and future-dated snapshots are rebuilt',async()=>{const h=harness();await h.cache.read(h.load);h.clock=10101;await h.cache.read(h.load);assert.equal(h.calls,2);h.clock=10000;await h.cache.read(h.load);assert.equal(h.calls,3);});
test('a rebuild started before a write cannot become valid for the newer generation',async()=>{const h=harness();let release;const slow=h.cache.read(async()=>{await new Promise(resolve=>release=resolve);return [{id:'old'}];});while(!release)await Promise.resolve();await h.cache.invalidate();release();await slow;assert.deepEqual(await h.cache.read(h.load),[{id:1}]);});
test('storage cache errors do not prevent authoritative catalog reads',async()=>{let calls=0;const cache=createHostSnapshotCache({store:{get:async()=>{throw new Error('offline cache');}}});assert.deepEqual(await cache.read(async()=>{calls++;return [];}),[]);assert.equal(calls,1);});

test('product and host invalidation are independent in the shared snapshot store',async()=>{const rows=new Map();const store={get:async k=>rows.get(k),setJSON:async(k,v)=>rows.set(k,v)};const hosts=createHostSnapshotCache({store});const products=createHostSnapshotCache({store,snapshotKey:'products',generationKey:'products-generation'});let hostLoads=0,productLoads=0;const loadHosts=async()=>[{load:++hostLoads}],loadProducts=async()=>[{load:++productLoads}];await hosts.read(loadHosts);await products.read(loadProducts);await products.invalidate();await hosts.read(loadHosts);await products.read(loadProducts);assert.equal(hostLoads,1);assert.equal(productLoads,2);});

test('expired unchanged snapshot returns without waiting for reconciliation',async()=>{
 const h=harness();await h.cache.read(h.load);h.clock=10101;let finish,pending;
 const slow=()=>new Promise(resolve=>finish=resolve);
 assert.deepEqual(await h.cache.read(slow,{waitUntil:p=>pending=p}),[{id:1}]);
 assert.ok(pending);finish([{id:'refreshed'}]);await pending;
 assert.deepEqual(await h.cache.read(h.load),[{id:'refreshed'}]);
});
test('source invalidation blocks stale visibility even when background refresh is available',async()=>{
 const h=harness();await h.cache.read(h.load);await h.cache.invalidate();
 assert.deepEqual(await h.cache.read(h.load,{waitUntil:()=>assert.fail('must rebuild before responding')}),[{id:2}]);
});
test('failed background reconciliation retains the usable generation-matched snapshot',async()=>{
 const h=harness();await h.cache.read(h.load);h.clock=10101;let pending;
 assert.deepEqual(await h.cache.read(async()=>{throw Error('offline');},{waitUntil:p=>pending=p}),[{id:1}]);await pending;
 assert.deepEqual(h.records.get('hosts-v1').hosts,[{id:1}]);
});
