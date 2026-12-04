import { AsyncLocalStorage } from 'node:async_hooks';
const requestContext = new AsyncLocalStorage();
export const withCatalogContext = (context, work) => requestContext.run(context, work);
import { getStore } from '@netlify/blobs';
const snapshots=()=>getStore({name:'market-directory-host-snapshots',consistency:'strong'});
const schema='host-catalog-directory-business-id-v3';

// Only a derived index is cached; append-only source records remain authoritative.
export function createHostSnapshotCache({store,now=()=>Date.now(),maximumAge=3600000,generationKey='generation',snapshotKey='hosts-v1'}) {
  const inFlight=new Map();
  return {
    async read(load,{fresh=false,waitUntil=requestContext.getStore()?.waitUntil?.bind(requestContext.getStore())}={}) {
      if(fresh)return load();
      let generation,cached;
      try { [generation,cached]=await Promise.all([store.get(generationKey,{type:'json'}),store.get(snapshotKey,{type:'json'})]); }
      catch { return load(); }
      const version=generation?.id||'initial';
      const valid = cached?.schema===schema && cached.generation===version && Array.isArray(cached.hosts) && now()-cached.created_at>=0;
      if(valid && now()-cached.created_at<maximumAge)return cached.hosts;
      if(valid && waitUntil) {
        // Source generation is unchanged: serve immediately and reconcile in the background.
        if(!inFlight.has(version)) {
          const rebuild=(async()=>{
            const hosts=await load();
            await store.setJSON(snapshotKey,{schema,generation:version,created_at:now(),hosts});
            return hosts;
          })().catch(()=>{}).finally(()=>{if(inFlight.get(version)===rebuild)inFlight.delete(version);});
          inFlight.set(version,rebuild);
          waitUntil(rebuild);
        }
        return cached.hosts;
      }
      if(inFlight.has(version))return inFlight.get(version);
      const promise=(async()=>{
        const hosts=await load();
        try { await store.setJSON(snapshotKey,{schema,generation:version,created_at:now(),hosts}); }catch{/* A cache failure cannot block catalog reads. */}
        return hosts;
      })();
      inFlight.set(version,promise);
      try { return await promise; }finally{if(inFlight.get(version)===promise)inFlight.delete(version);}
    },
    async invalidate() {
      await store.setJSON(generationKey,{id:crypto.randomUUID()});
      // Generation comparison also protects against an older rebuild completing late.
    }
  };
}
const liveCache=createHostSnapshotCache({store:{get:(...a)=>snapshots().get(...a),setJSON:(...a)=>snapshots().setJSON(...a)}});
export const readHostSnapshot=(load,options)=>liveCache.read(load,options);
export const invalidateHostSnapshot=()=>liveCache.invalidate();

const productCache=createHostSnapshotCache({
  store:{get:(...a)=>snapshots().get(...a),setJSON:(...a)=>snapshots().setJSON(...a)},
  generationKey:'products-generation',snapshotKey:'products-v2'
});
export const readProductSnapshot=(load,options)=>productCache.read(load,options);
export const invalidateProductSnapshot=()=>productCache.invalidate();
