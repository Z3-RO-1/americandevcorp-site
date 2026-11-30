import { createHash, timingSafeEqual } from 'node:crypto';
const hash = x => createHash('sha256').update(String(x)).digest('hex');
const text = (x,n=6000) => String(x ?? '').trim().slice(0,n);
export const replyMailbox = 'gilbert.aguirre.office@gmail.com';
export const defaultPolicy = { enabled:true,cadence_days:30,auto_routine_edits:false,approved_email_version:'',timezone:'America/Los_Angeles',first_send_after:'2026-11-03T17:00:00.000Z' };
const error = (message,status=400) => Object.assign(new Error(message),{status});
const json = (v,status=200) => Response.json(v,{status,headers:{'Cache-Control':'no-store'}});
const email = v => { const m=text(v,500).match(/^(?:[^<>]*<)?([a-zA-Z0-9.!#$%&'*+\/=^_`{|}~-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})>?$/);return m?m[1].toLowerCase():''; };
const safeEqual = (a,b) => { if(!a||!b)return false;const first=Buffer.from(a),second=Buffer.from(b);return first.length===second.length&&timingSafeEqual(first,second); };
const busy = new Set();
export function workerAuthorized(req,secret) { return safeEqual(text(req.headers.get('Authorization')).replace(/^Bearer /,''),String(secret||'')); }
function header(headers,name) { return text((headers||[]).find(h=>String(h.name).toLowerCase()===name.toLowerCase())?.value,2000); }
export function ownerAuthenticated(message,ownerEmail) {
  const from=email(header(message.headers,'From'));
  if(!from || from!==email(ownerEmail)) return false;
  const domain=from.split('@')[1];
  // Only Gmail's receiving authentication result counts, not a sender-supplied result.
  const auth=(message.headers||[]).filter(h=>String(h.name).toLowerCase()==='authentication-results').map(h=>String(h.value)).find(v=>/^mx\.google\.com\s*;/i.test(v));
  if(!auth) return false;
  return auth.split(';').some(part=>{ const m=part.match(/\bdmarc=pass\b[^;]*\bheader\.from=([^\s;]+)/i);return m&&m[1].toLowerCase()===domain; });
}
export function newReplyText(body) {
  return text(String(body||'').split(/\r?\n(?:On .{0,240}wrote:|From:|[-_]{3,}\s*(?:Original Message|Forwarded message))/i)[0].split(/\r?\n/).filter(l=>!/^\s*>/.test(l)).join('\n'),6000);
}
function systemMail(message) { return /^(?:auto-generated|auto-replied)/i.test(header(message.headers,'Auto-Submitted')) || /^(?:bulk|list|junk)$/i.test(header(message.headers,'Precedence')) || /mailer-daemon|postmaster/i.test(header(message.headers,'From')); }
export const replyCopy = {
  queued: 'Thank you for sending this over. I’ve added your request to Gilbert’s review queue. Your storefront is unchanged for now, and we’ll follow up once he has decided how to proceed.',
  thanks: 'Thank you for being part of The Business Directory. We appreciate your support! You can reply here whenever you need help.',
  unsubscribed: 'Your optional business check-ins have been stopped. You’ll still receive important account messages. Your storefront and account settings are unchanged.',
  live: 'Your storefront is currently live in the directory.',
  hidden: 'Your storefront is not currently public. I’ve asked Gilbert to check it and follow up with you.',
  owner_access: 'To check your owner account, open The Business Directory app, choose Owner, and use this email address.',
  access: 'Open The Business Directory app and search for {business_name}. To check your owner account, choose Owner and use this email address.'
};
export function checkinEmail(host,ref) {
  return {to:host.email,replyTo:replyMailbox,copy_version:emailCopyVersion,headers:{'Auto-Submitted':'auto-generated'},subject:`Thank you for being part of The Business Directory · ${text(host.business_name,140)} [BD-BEN:${ref}]`,text:[`Hi ${text(host.owner_name,100)||'there'},`,'',`Thank you for supporting The Business Directory. We’re glad to have ${text(host.business_name,200)} in our community.`,'','Your storefront is currently live. You can check it anytime by opening the app and searching for your business'+(host.city?` in ${text(host.city,100)}`:'')+'. To view your owner account, choose Owner and sign in with this email address.','','Need an update? Just reply here with what you’d like changed—your hours, contact details, storefront description, or About story. I’ll confirm we received your request and pass it to Gilbert for review before any changes are made.','','Thank you again for being part of the directory. We appreciate your support.','','Warmly,','Ben','AI assistant for The Business Directory · American Dev Corp','','Open the app: https://americandevcorp.com/business-directory','','Prefer fewer emails? Reply STOP CHECK-INS to stop these optional reminders. Important account messages will continue.'].join('\n')};
}
export function acknowledgmentEmail(host,subject,response,headers={}) {
  return {to:host.email,replyTo:replyMailbox,copy_version:emailCopyVersion,headers:{'Auto-Submitted':'auto-replied',...headers},subject:`Re: ${subject.replace(/^Re:\s*/i,'')}`,text:[`Hi ${text(host.owner_name,100)||'there'},`,'',response,'','Warmly,','Ben','AI assistant for The Business Directory · American Dev Corp'].join('\n')};
}
export const emailCopyVersion = hash(checkinEmail.toString()+acknowledgmentEmail.toString()+JSON.stringify(replyCopy));
export function sampleEmails(hosts=[]) {
  const live=hosts.length?hosts:[{key:'sample',business_name:'[Business Name]',owner_name:'[Owner Name]',email:'[registered business email]',city:'[City]'}];
  const drafts=live.map(h=>{const contactID=`contact_${hash(h.key+'|'+email(h.email)).slice(0,32)}`;return {id:'checkin_'+h.key,title:`30-day check-in · ${h.business_name}`,...checkinEmail(h,hash(contactID).slice(0,24))};});
  const owner={business_name:'[Business Name]',owner_name:'[Owner Name]',email:'[registered business email]'};
  for(const [id,title,response] of [['request','Request acknowledgment',replyCopy.queued],['thanks','Thank-you reply',replyCopy.thanks],['optout','Opt-out confirmation',replyCopy.unsubscribed],['live','Listing status reply',replyCopy.live+' '+replyCopy.access.replace('{business_name}',owner.business_name)],['hidden','Non-public listing reply',replyCopy.hidden+' '+replyCopy.owner_access]])drafts.push({id,title,...acknowledgmentEmail(owner,'[original email subject]',response)});
  return drafts;
}
export function createOutreach({store,listRecords,loadHosts,isLive,send,createTicket,ticketStatus,getEnv,authorizeAdmin,now=()=>new Date().toISOString()}) {
  const getPolicy=async()=>({...defaultPolicy,...await store.get('policy',{type:'json'})});
  const save=(v)=>store.setJSON(v.id,v);
  const queue=async(message,host,body,reason,id)=>{const ticket_id=await createTicket({id,host,body,reason,message_id:message.id});const r={ticket_id,id,type:'reply',business_key:host?.key||'',business_name:host?.business_name||'Unknown business',status:'needs_attention',reason,body,created_at:now(),message_id:message.id,from:email(header(message.headers,'From')),headers:message.headers,changes:[]};await save(r);return r;};
  async function outbox(mail,id) {
    const policy=await getPolicy();
    if(policy.approved_email_version!==emailCopyVersion || mail.copy_version!==emailCopyVersion)throw error('Email quality approval is required before sending. Review the exact copy in Ben’s check-in screen.',409);
    let o=await store.get(id,{type:'json'});
    if(o?.status==='sent')return o;
    if(o&&Date.parse(now())-Date.parse(o.created_at)>23*3600000){o.status='needs_attention';o.reason='Email delivery is uncertain beyond the safe retry window. Check the provider before resending.';await save(o);throw error(o.reason,409);}
    if(!o){o={id,type:'outbox',status:'sending',created_at:now(),mail};await save(o);}
    const sent=await send({...o.mail,idempotencyKey:`ben/${id}`});
    if(!sent?.sent)throw error('Email provider is not configured. No message was sent.',503);
    o.status='sent';o.sent_at=now();o.provider_id=sent.id||'';await save(o);return o;
  }
  async function status() {
    const [policy,records]=await Promise.all([getPolicy(),listRecords()]);
    for(const record of records.filter(r=>r.status==='needs_attention'&&r.ticket_id)){const state=await ticketStatus(record.ticket_id);if(['resolved','rejected'].includes(state))record.status='resolved';}
    const hosts=await loadHosts();
    const email_review={version:emailCopyVersion,approved:policy.approved_email_version===emailCopyVersion,drafts:sampleEmails(hosts.filter(isLive))};
    return {policy,email_review,worker_available:Boolean(getEnv('BEN_OUTREACH_WORKER_KEY')),processed_message_ids:records.filter(r=>r.type==='reply'&&(!r.ack||records.some(o=>o.id===`ack_${r.id}`&&o.status==='sent'))).map(r=>r.message_id),email_available:Boolean(getEnv('RESEND_API_KEY')),mailbox:replyMailbox,sent_count:records.filter(r=>r.type==='outbox'&&r.status==='sent').length,contacts:records.filter(r=>r.type==='contact').map(r=>({business_name:r.business_name,last_sent_at:r.last_sent_at||'',next_due_at:r.next_due_at||'',opted_out:r.opted_out===true})),requests:records.filter(r=>r.status==='needs_attention'||(r.type==='outbox'&&r.status==='sending'&&Date.parse(now())-Date.parse(r.created_at)>15*60000)).sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at))).map(r=>({id:r.id,ticket_id:r.ticket_id||'',business_name:r.business_name||r.mail?.to||'Delivery check',reason:r.reason||(r.type==='outbox'?'Email delivery needs checking before a retry.':''),body:r.body||'',created_at:r.created_at,changes:r.changes||[]}))};
  }
  async function tick(dryRun=false) {
    const policy=await getPolicy();if(!policy.enabled)return {enabled:false,sent:0};
    if(!dryRun&&policy.approved_email_version!==emailCopyVersion)return {enabled:false,sent:0,reason:'email_quality_approval_required'};
    if(!dryRun&&!getEnv('BEN_OUTREACH_WORKER_KEY'))return {enabled:false,sent:0,reason:'reply_monitor_not_connected'};
    if(!dryRun&&!getEnv('RESEND_API_KEY'))throw error('The email provider is not configured. Check-ins were not sent.',503);
    const time=new Date(now());const parts=new Intl.DateTimeFormat('en-US',{timeZone:policy.timezone,hour:'numeric',hourCycle:'h23',weekday:'short'}).formatToParts(time);const hour=Number(parts.find(p=>p.type==='hour').value);const weekday=parts.find(p=>p.type==='weekday').value;
    const inWindow=hour>=9&&hour<17&&!['Sat','Sun'].includes(weekday)&&time>=new Date(policy.first_send_after);
    const hosts=await loadHosts();const due=[];let sent=0;
    for(const h of hosts) {
      if(!isLive(h)||!email(h.email))continue;
      const id=`contact_${hash(h.key+'|'+email(h.email)).slice(0,32)}`;
      let contact=await store.get(id,{type:'json'});
      if(contact?.opted_out || (contact?.next_due_at&&time<new Date(contact.next_due_at)))continue;
      due.push(h.business_name);if(dryRun||!inWindow||sent>=5)continue;
      if(!contact){contact={id,type:'contact',business_key:h.key,business_name:h.business_name,email:email(h.email),ref:hash(id).slice(0,24),cycle:0,opted_out:false};await save(contact);}
      const outboxID=`checkin_${id}_${contact.cycle}`;
      const latest=(await loadHosts()).find(x=>x.key===h.key&&email(x.email)===contact.email);
      if(!latest||!isLive(latest))continue;
      const delivered=await outbox(checkinEmail(latest,contact.ref),outboxID);
      contact.last_sent_at=delivered.sent_at;contact.next_due_at=new Date(Date.parse(delivered.sent_at)+policy.cadence_days*86400000).toISOString();contact.cycle+=1;await save(contact);sent++;
    }
    return {enabled:true,in_window:inWindow,sent,due_count:due.length,due_businesses:dryRun?due:undefined,cadence_days:policy.cadence_days};
  }
  async function receive(message) {
    if(!/^[a-zA-Z0-9_-]{4,200}$/.test(message.id||''))throw error('A Gmail message ID is required.');
    if(!Array.isArray(message.headers)||message.headers.length>100||message.headers.some(h=>typeof h.name!=='string'||typeof h.value!=='string'||h.value.length>6000))throw error('Invalid Gmail headers.');
    const id=`reply_${hash(message.id)}`;
    const existing=await store.get(id,{type:'json'});if(existing){if(existing.ack)await outbox(existing.ack,`ack_${id}`);return {id,status:existing.status,duplicate:true};}
    const subject=header(message.headers,'Subject');const ref=subject.match(/\[BD-BEN:([a-f0-9]{24})\]/i)?.[1];
    if(!ref||systemMail(message))return {status:'ignored'};
    const contacts=(await listRecords()).filter(r=>r.type==='contact'&&r.ref===ref);
    if(contacts.length!==1)return {status:'ignored'};
    const contact=contacts[0];const host=(await loadHosts()).find(h=>h.key===contact.business_key&&email(h.email)===contact.email);
    const body=newReplyText(message.body);
    if(!host)return {status:'ignored'};
    if(!ownerAuthenticated(message,host.email)){const r=await queue(message,host,body,'Sender identity or Gmail DMARC verification needs review. No automatic response or edit was made.',id);return {id:r.id,status:r.status};}
    if(!body)return {status:'ignored'};
    let result={id,type:'reply',business_key:host.key,business_name:host.business_name,created_at:now(),message_id:message.id,from:contact.email,body,headers:message.headers,changes:[],status:'handled',reason:''};
    let response;
    if(/^(?:please\s+)?(?:stop (?:these )?check[- ]?ins|unsubscribe(?: me)?|stop emailing me)\b/i.test(body)) {
      contact.opted_out=true;await save(contact);response=replyCopy.unsubscribed;result.reason='Owner opted out of optional check-ins.';
    } else if(/^(?:thank(?:s| you)(?: ben)?|appreciate it|looks good|all good|no changes(?: needed)?)[.!\s]*$/i.test(body)) {
      response=replyCopy.thanks;result.reason='Appreciation acknowledged.';
    } else if(/^(?:is (?:my|our) (?:account|listing|storefront) (?:still )?live\??|how (?:can|do) (?:i|we) (?:check|view|see) (?:my|our|the) (?:listing|storefront|account)\??)$/i.test(body)) {
      response=isLive(host)?replyCopy.live+' '+replyCopy.access.replace('{business_name}',host.business_name):replyCopy.hidden+' '+replyCopy.owner_access;
      if(!isLive(host)){result.status='needs_attention';result.reason='Owner asked about a non-public listing.';}
    } else {
      result.status='needs_attention';
      result.reason='Owner request received. Ben needs Gilbert’s direction before making any storefront change.';
      response=replyCopy.queued;

    }
    if(result.status==='needs_attention')result.ticket_id=await createTicket({id,host,body,reason:result.reason,message_id:message.id});
    const messageID=header(message.headers,'Message-ID');
    const mailHeaders={'Auto-Submitted':'auto-replied'};
    if(/^<[^<>\s]{1,300}>$/.test(messageID)){mailHeaders['In-Reply-To']=messageID;mailHeaders.References=[...(header(message.headers,'References').match(/<[^<>\s]{1,300}>/g)||[]).slice(-5),messageID].join(' ');}
    result.ack=acknowledgmentEmail(host,subject,response,mailHeaders);
    await save(result);await outbox(result.ack,`ack_${id}`);
    return {id,status:result.status,reason:result.reason,changes:result.changes};
  }
  return {
    status,tick,receive,
    async handler(req,admin=false){
      if(admin){const unauthorized=await authorizeAdmin(req,req.method!=='GET');if(unauthorized)return unauthorized;}
      else if(!workerAuthorized(req,getEnv('BEN_OUTREACH_WORKER_KEY')))return json({error:'Unauthorized'},401);
      if(!['GET','POST'].includes(req.method))return json({error:'Method not allowed'},405);
      if(busy.has('outreach'))return json({error:'Ben is finishing another outreach operation.'},409);
      busy.add('outreach');
      try{
        if(req.method==='GET')return json({ok:true,...await status()});
        const input=await req.json();
        if(input.action==='test') { const result=await outbox({copy_version:emailCopyVersion,to:replyMailbox,replyTo:replyMailbox,subject:'Ben’s business check-ins are ready — delivery test',text:'Ben’s 30-day business check-in email connection is ready. This is a delivery test to Gilbert only. Business owners will receive appreciation emails only while their listings are public. Replies will be acknowledged and requests added to the existing Support ticket queue. No storefront change will be applied without Gilbert’s direction. No businesses were contacted by this test.\n\nBen\nAI assistant for The Business Directory · American Dev Corp'},`test_${now().slice(0,10)}`); return json({ok:true,sent:result.status==='sent'}); }
        if(input.action==='tick')return json({ok:true,...await tick(input.dry_run===true)});
        if(input.action==='reply')return json({ok:true,...await receive(input.message||{})});
        if(admin&&input.action==='approve_email_copy'){
          if(input.version!==emailCopyVersion)throw error('The email copy changed. Refresh the previews before approving.',409);
          const p=await getPolicy();p.approved_email_version=emailCopyVersion;p.email_approved_at=now();await store.setJSON('policy',p);return json({ok:true,...await status()});
        }
        if(admin&&input.action==='policy'){
          const p=await getPolicy();p.auto_routine_edits=false;if(typeof input.enabled==='boolean')p.enabled=input.enabled;if(input.cadence_days!==undefined){if(![30,60,90].includes(input.cadence_days))throw error('Choose 30, 60 or 90 days.');p.cadence_days=input.cadence_days;}
          await store.setJSON('policy',p);return json({ok:true,...await status()});
        }
        throw error('Unknown outreach action.');
      }catch(e){return json({error:e.status?e.message:'Ben could not complete this outreach operation. Check history before retrying.'},e.status||500);}finally{busy.delete('outreach');}
    }
  };
}
