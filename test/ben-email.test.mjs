import test from 'node:test';
import assert from 'node:assert/strict';
const env=new Map([['RESEND_API_KEY','fixture-only'],['FROM_EMAIL','Business Directory <noreply@example.com>']]);
globalThis.Netlify={env:{get:k=>env.get(k)}};
const {sendEmail}=await import('../netlify/functions/_shared/email.mjs');
let captured;globalThis.fetch=async(url,options)=>{captured={url,...options};return Response.json({id:'provider-test-id'});};
test('reply mailbox and stable idempotency key reach the email provider',async()=>{const r=await sendEmail({to:'owner@example.com',subject:'Check-in',text:'Thanks',replyTo:'gilbert.aguirre.office@gmail.com',idempotencyKey:'ben/event-1',headers:{'In-Reply-To':'<owner@example.com>'}});const body=JSON.parse(captured.body);assert.equal(body.reply_to,'gilbert.aguirre.office@gmail.com');assert.equal(captured.headers['Idempotency-Key'],'ben/event-1');assert.equal(body.headers['In-Reply-To'],'<owner@example.com>');assert.equal(r.id,'provider-test-id');});
test('existing email callers retain recipient, subject, text and attachments',async()=>{await sendEmail({to:'admin@example.com',subject:'Existing',text:'Existing body',attachments:[{filename:'doc.pdf',content:'base64'}]});const body=JSON.parse(captured.body);assert.deepEqual(body.to,['admin@example.com']);assert.equal(body.subject,'Existing');assert.equal(body.text,'Existing body');assert.equal(body.attachments[0].filename,'doc.pdf');assert.equal(body.reply_to,undefined);});
