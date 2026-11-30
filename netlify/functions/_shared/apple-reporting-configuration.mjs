import {getStore} from '@netlify/blobs';

// The PEM stays in a private, encrypted site store. No route serves this store.
// This avoids exposing it to site builds or requiring paid environment scopes.
export async function appleReportingEnvironment({env=key=>Netlify.env.get(key),store=()=>getStore({name:'market-directory-reporting-secrets',consistency:'strong'})}={}) {
  if(!['ASC_REPORTS_ISSUER_ID','ASC_REPORTS_KEY_ID','ASC_REPORTS_VENDOR_NUMBER'].every(key=>Boolean(env(key))))return null;
  const key=await store().get('apple-private-key',{type:'text'});
  if(!key || !key.includes('-----BEGIN PRIVATE KEY-----'))return null;
  return name=>name==='ASC_REPORTS_PRIVATE_KEY'?key:env(name);
}
