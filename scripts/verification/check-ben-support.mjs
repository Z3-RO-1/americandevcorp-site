import {readFile,writeFile} from 'node:fs/promises';
import {classifySupport,supportRoutingGuard} from '../../netlify/functions/_shared/ben-support.mjs';
import {scenarios} from './ben-support-scenarios.mjs';
const destination=process.argv[2];
if(!destination)throw Error('Provide an output file for the fictional scenario results.');
let apiKey=process.env.OPENAI_API_KEY;
if(!apiKey){
 const file=await readFile('/Users/gillythekid/Desktop/Pandoras Box - Developer Sandbox/Applications/The Market Directory/.env.local','utf8');
 const line=file.split(/\r?\n/).find(line=>line.startsWith('OPENAI_API_KEY='));
 apiKey=line?.slice('OPENAI_API_KEY='.length).trim().replace(/^['"]|['"]$/g,'');
}
if(!apiKey)throw Error('Approved Ben key is unavailable.');
const selected=process.env.BEN_SUPPORT_CASE_FILTER ? scenarios.filter(([question])=>new RegExp(process.env.BEN_SUPPORT_CASE_FILTER,"i").test(question)) : scenarios;
const results=[];let index=0;
async function worker(){while(index<selected.length){const [question,expected,history=[]]=selected[index++];let topics,error;
 try{topics=supportRoutingGuard(question)||await classifySupport({apiKey,messages:[...history,question]});}catch(e){error=e.message;}
 results.push({question,expected,actual:topics||[],passed:!!topics&&topics.some(topic=>expected.includes(topic)),...(error?{error}:{})});
}}
await Promise.all([worker(),worker()]);apiKey=undefined;
await writeFile(destination,JSON.stringify({total:results.length,passed:results.filter(x=>x.passed).length,results},null,2)+'\n');
console.log(JSON.stringify({total:results.length,passed:results.filter(x=>x.passed).length,failures:results.filter(x=>!x.passed)},null,2));
process.exitCode=results.every(x=>x.passed)?0:1;
