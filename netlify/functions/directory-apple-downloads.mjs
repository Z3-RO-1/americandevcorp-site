import {appleReportingEnvironment} from "./_shared/apple-reporting-configuration.mjs";
import {fetchAppleDailyReport,appleReportsConfigured} from './_shared/directory-growth.mjs';
import {directoryGrowth} from './market-directory.mjs';

// Refresh the previous seven UTC days so delayed/corrected reports are retried.
// Historical days use the authenticated import endpoint; no lifetime inference.
export default async () => {
  const env=await appleReportingEnvironment();
  if(!env || !appleReportsConfigured(env)) return;
  const failures=[];
  await Promise.all(Array.from({length:7},async(_,index)=>{
    const offset=index+1;
    const date=new Date(Date.now()-offset*86400000).toISOString().slice(0,10);
    try { await directoryGrowth.importReport(await fetchAppleDailyReport(date,{env}),date); }
    catch { failures.push(date); }
  }));
  if(failures.length) console.warn('Apple download reports unavailable for dates:',failures.join(','));
};
export const config={schedule:'0 15 * * *'};
