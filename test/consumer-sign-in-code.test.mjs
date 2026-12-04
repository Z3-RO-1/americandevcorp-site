import assert from "node:assert/strict";
import test from "node:test";
import { createHmac } from "node:crypto";
import { createConsumerSignInCodes } from "../netlify/functions/_shared/consumer-sign-in-code.mjs";

function fixture() {
  const address="customer@example.invalid";
  const records=new Map();
  const mail=[];
  const limits=[];
  let issued=0,at=0,delivers=true,version="original",sequence=0,codeIndex=0;
  const storage={
    async getWithMetadata(key) {return records.get(key) ?? null;},
    async setJSON(key,data,options={}) {
      if (options.onlyIfMatch && records.get(key)?.etag!==options.onlyIfMatch) return {modified:false};
      records.set(key,{data,etag:String(++sequence)});
      return {modified:true};
    }
  };
  const service=createConsumerSignInCodes({
    store:()=>storage,
    accountForEmail:async email=>email===address ? {id:"test",payload:{email,credential_version:version}} : null,
    keyFor:async email=>email,
    digest:(email,id,code)=>createHmac("sha256","fixture-secret").update(`${email}:${id}:${code}`).digest("hex"),
    limit:async (...args)=>{limits.push(args);return null;},
    session:async ()=>{issued++;return Response.json({ok:true,consumer_token:"fixture-session"});},
    send:async message=>{mail.push(message);return {sent:delivers};},
    now:()=>at,
    generateCode:()=>["000721","491201","123456"][codeIndex++]
  });
  return {service,address,records,mail,limits,get issued(){return issued;}, advance:ms=>{at+=ms;},
    failMail:()=>{delivers=false;},changePassword:()=>{version="changed";}};
}

test("send acknowledges unmatched addresses without emailing them and preserves code zeros",async ()=>{
  const f=fixture();
  const unknown=await f.service.request({email:"unknown@example.invalid"},"127.0.0.1");
  const matched=await f.service.request({email:" CUSTOMER@example.invalid "},"127.0.0.1");
  assert.deepEqual(await unknown.json(),await matched.json());
  assert.equal(matched.headers.get("cache-control"),"no-store");
  assert.equal(f.mail.length,1);
  assert.match(f.mail[0].text,/000721/);
  assert.equal(f.mail[0].to,f.address);
  assert(!JSON.stringify([...f.records.values()]).includes("000721"));
  assert.deepEqual(f.limits.map(x=>x[0]),["consumer-code-request-network","consumer-code-request","consumer-code-request-network","consumer-code-request"]);
});

test("only the matching email can consume a code and concurrent verification is one-time",async ()=>{
  const f=fixture();
  await f.service.request({email:f.address});
  assert.equal((await f.service.verify({email:"other@example.invalid",code:"000721"})).status,401);
  assert.equal((await f.service.verify({email:f.address,code:"999999"})).status,401);
  const code={email:f.address,code:"000721"};
  const statuses=(await Promise.all([f.service.verify(code),f.service.verify(code)])).map(r=>r.status).sort();
  assert.deepEqual(statuses,[200,401]);
  assert.equal(f.issued,1);
});

test("resend supersedes prior codes, and expired or no-longer-deliverable codes cannot sign in",async ()=>{
  const f=fixture();
  await f.service.request({email:f.address});
  f.advance(61_000);
  await f.service.request({email:f.address});
  assert.equal((await f.service.verify({email:f.address,code:"000721"})).status,401);
  f.advance(15*60_000);
  assert.equal((await f.service.verify({email:f.address,code:"491201"})).status,401);
  f.failMail();
  await f.service.request({email:f.address});
  assert.equal((await f.service.verify({email:f.address,code:"123456"})).status,401);
  assert.equal(f.issued,0);
});

test("changing the account credential invalidates a pending code",async ()=>{
  const f=fixture();
  await f.service.request({email:f.address});
  f.changePassword();
  assert.equal((await f.service.verify({email:f.address,code:"000721"})).status,401);
});
