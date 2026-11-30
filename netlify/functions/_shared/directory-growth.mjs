import {createHash, createPrivateKey, sign} from 'node:crypto';
import {gunzipSync} from 'node:zlib';

export const directoryAppID = '6773544566';
const day = value => String(value).slice(0,10);
const digest = value => createHash('sha256').update(value).digest('hex');
const validDay = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
const firstTypes = new Set(['1','1F','1T']);
const repeatTypes = new Set(['3','3F']);

// A complete daily Sales SUMMARY export, not a screenshot or an editable total.
// Daily replacement makes retries and corrected Apple reports idempotent.
export function parseAppleSalesReport(content, expectedDate) {
  if (!validDay(expectedDate)) throw Error('Choose a valid report date (YYYY-MM-DD).');
  if (typeof content !== 'string' || Buffer.byteLength(content)>3_000_000) throw Error('Choose a daily Apple Sales Summary text report under 3 MB.');
  const lines=content.replace(/^\uFEFF/,'').split(/\r?\n/);
  const columns=lines.shift().split('\t');
  const required=['Apple Identifier','Product Type Identifier','Units','Begin Date','End Date'];
  if (required.some(key=>!columns.includes(key))) throw Error('This is not an Apple Sales Summary tab-separated report.');
  let first=0, repeat=0, matched=0;
  for (const line of lines) {
    if (!line.trim()) continue;
    const fields=line.split('\t');
    if (fields.length!==columns.length) throw Error('The report contains an incomplete row.');
    const row=Object.fromEntries(columns.map((key,i)=>[key,fields[i]]));
    // Reject weekly/monthly or mismatched dates, including rows for other apps.
    const appleDay=value=>{const m=/^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value); return m?`${m[3]}-${m[1]}-${m[2]}`:value;};
    if (appleDay(row['Begin Date'])!==expectedDate || appleDay(row['End Date'])!==expectedDate) throw Error('Import a complete DAILY report for the selected date.');
    if (row['Apple Identifier']!==directoryAppID) continue;
    matched++;
    if (!/^-?\d+$/.test(row.Units) || !Number.isSafeInteger(Number(row.Units))) throw Error('The report has invalid download units.');
    const units=Number(row.Units), type=row['Product Type Identifier'];
    if (firstTypes.has(type)) first+=units;
    if (repeatTypes.has(type)) repeat+=units;
  }
  // No matching app can legitimately be a zero-download day. Never infer lifetime totals.
  if(first<0 || repeat<0) throw Error('This report has negative net downloads; review it in App Store Connect.');
  return {date:expectedDate,first_time_downloads:first,redownloads:repeat,total_downloads:first+repeat,matched_rows:matched,source:'Apple Sales and Trends · daily summary',checksum:digest(content)};
}

export function createDirectoryGrowth({store,listRecords,now=()=>new Date().toISOString(),excludedEmails=()=>[]}) {
  async function initialize() {
    await store().setJSON('coverage',{started_at:now()},{onlyIfNew:true});
    return store().get('coverage',{type:'json'});
  }
  async function observe(identity) {
    const role=identity?.role, email=String(identity?.email||'').trim().toLowerCase();
    if (!['consumer','store-host'].includes(role) || identity.review_only || !email || excludedEmails().map(e=>String(e).toLowerCase()).includes(email)) return;
    await initialize();
    const at=now(), account=digest(`${role}:${email}`);
    // No raw email, device identifier, token, or password is stored in analytics.
    await store().setJSON(`account/${role}/${account}`,{role,first_sign_in_at:at},{onlyIfNew:true});
    await store().setJSON(`active/${day(at)}/${role}/${account}`,{role,date:day(at),account},{onlyIfNew:true});
  }
  async function importReport(content,date) {
    const report=parseAppleSalesReport(content,date);
    await store().setJSON(`apple/${date}`,{...report,imported_at:now()});
    return report;
  }
  async function summary() {
    const coverage=await initialize();
    const records=await listRecords(['account/','active/','apple/']);
    const today=day(now()), cutoff=day(new Date(Date.parse(now())-29*86400000).toISOString());
    const accounts=records.filter(r=>r.first_sign_in_at);
    const active=records.filter(r=>r.account && r.date>=cutoff && r.date<=today);
    const reports=records.filter(r=>r.source && validDay(r.date)).sort((a,b)=>a.date.localeCompare(b.date));
    const count=role=>({signed_in_accounts:accounts.filter(r=>r.role===role).length,active_accounts_30_days:new Set(active.filter(r=>r.role===role).map(r=>r.account)).size});
    const dates=reports.map(r=>r.date);
    const span=dates.length?Math.round((Date.parse(dates.at(-1))-Date.parse(dates[0]))/86400000)+1:0;
    return {generated_at:now(),tracking_started_at:coverage.started_at,historical_backfill:await store().get('historical-backfill',{type:'json'}),owners:count('store-host'),customers:count('consumer'),apple:{available:reports.length>0,first_time_downloads:reports.length?reports.reduce((n,r)=>n+r.first_time_downloads,0):null,redownloads:reports.length?reports.reduce((n,r)=>n+r.redownloads,0):null,total_downloads:reports.length?reports.reduce((n,r)=>n+r.total_downloads,0):null,report_days:reports.length,missing_days_in_range:span-reports.length,from:dates[0]||null,through:dates.at(-1)||null,last_imported_at:reports.map(r=>r.imported_at).sort().at(-1)||null,source:'Apple Sales and Trends · imported daily reports'},measurement_note:'Accounts are counted once per role after successful authentication or authenticated session renewal. Apple downloads are aggregate units for imported dates, exclude updates, and cannot be assigned to owners or customers. These are not lifetime totals unless all dates are imported. Verified historical sign-ins may be imported from existing server authentication records; earlier account history may be incomplete.'};
  }
  async function removeAccount(role,email) {
    const account=digest(`${role}:${String(email).trim().toLowerCase()}`);
    const rows=await listRecords(['active/']);
    for(const row of rows) if(row.account===account) await store().delete(row.key);
    await store().delete(`account/${role}/${account}`);
  }
  return {observe,summary,importReport,removeAccount};
}

export function appleReportsConfigured(env) {
  return ['ASC_REPORTS_ISSUER_ID','ASC_REPORTS_KEY_ID','ASC_REPORTS_PRIVATE_KEY','ASC_REPORTS_VENDOR_NUMBER'].every(key=>Boolean(env(key)));
}
export async function fetchAppleDailyReport(date,{env,fetcher=fetch,now=()=>Date.now()}) {
  if(!validDay(date)) throw Error('Invalid Apple report date.');
  if(!appleReportsConfigured(env)) throw Error('Apple reporting connection is not configured.');
  const header=Buffer.from(JSON.stringify({alg:'ES256',kid:env('ASC_REPORTS_KEY_ID'),typ:'JWT'})).toString('base64url');
  const issued=Math.floor(now()/1000);
  const claims=Buffer.from(JSON.stringify({iss:env('ASC_REPORTS_ISSUER_ID'),iat:issued,exp:issued+300,aud:'appstoreconnect-v1'})).toString('base64url');
  const payload=`${header}.${claims}`;
  const key=createPrivateKey(env('ASC_REPORTS_PRIVATE_KEY').replace(/\\n/g,'\n'));
  const jwt=`${payload}.${sign('sha256',Buffer.from(payload),{key,dsaEncoding:'ieee-p1363'}).toString('base64url')}`;
  const url=new URL('https://api.appstoreconnect.apple.com/v1/salesReports');
  for(const [name,value] of Object.entries({frequency:'DAILY',reportType:'SALES',reportSubType:'SUMMARY',reportDate:date,vendorNumber:env('ASC_REPORTS_VENDOR_NUMBER'),version:'1_0'})) url.searchParams.set(`filter[${name}]`,value);
  const response=await fetcher(url,{headers:{Authorization:`Bearer ${jwt}`,Accept:'application/a-gzip'},signal:AbortSignal.timeout(15000),redirect:'error'});
  if(!response.ok) throw Error(`Apple reporting returned ${response.status}. The report may not be available yet.`);
  const bytes=Buffer.from(await response.arrayBuffer());
  if(bytes.length>3_000_000) throw Error('Apple report is too large.');
  const text=bytes[0]===0x1f && bytes[1]===0x8b?gunzipSync(bytes,{maxOutputLength:3_000_000}).toString('utf8'):bytes.toString('utf8');
  parseAppleSalesReport(text,date);
  return text;
}
