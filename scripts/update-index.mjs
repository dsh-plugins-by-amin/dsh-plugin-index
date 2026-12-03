// Local/manual publishing; no new CI workflow required. Existing env contract preserved.
import {pathToFileURL} from 'node:url';
import {assertValid,decodeJSON,verifyVersion,compareVersions,githubRequest} from './validate-index.mjs';
export function prepareCandidate(current,entry,v) {
  assertValid(current);const candidate=JSON.parse(JSON.stringify(current));let p=candidate.plugins.find(p=>p.name===entry.name);
  if(!p){p={...entry,versions:[]};candidate.plugins.push(p)}
  const prior=p.versions.find(x=>x.version===v.version);
  if(prior){if(prior.source.commit!==v.source.commit||prior.source.url!==v.source.url)throw new Error("Version already published at a different source; bump version");return {candidate,changed:false}}
  p.versions.push(v);p.versions.sort((a,b)=>compareVersions(b.version,a.version));assertValid(candidate);return {candidate,changed:true};
}
export async function publish({org,plugin,tag,sha,request,dryRun=false}){
 if(!/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(org)||!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(plugin)||plugin.includes('..')||!/^[0-9a-f]{40}$/.test(sha))throw new Error('Invalid org/plugin or full lowercase SHA');
 const path='/repos/'+org+'/dsh-plugin-index/contents/index.json';
 const url='https://github.com/'+org+'/'+plugin,name='@'+org+'/'+plugin,version=tag.replace(/^v/,'');
 const entry={name,title:{en:plugin},description:{en:'DSH plugin '+plugin},author:org,homepage:url,repository:{url}};
 const v={version,publishTimestamp:0,source:{type:'git',url,commit:sha}};
 assertValid({format:1,title:'Candidate',plugins:[{...entry,versions:[v]}]});
 const verified=await verifyVersion(entry,v,request);
 v.publishTimestamp=verified.timestamp;if(verified.pkg.engines?.dsh!==undefined)v.engines={dsh:verified.pkg.engines.dsh};
 // Contents and SHA come from the SAME snapshot. No refetch of SHA before PUT.
 const snapshot=await request(path+'?ref=main');
 if(!/^[0-9a-f]{40}$/.test(snapshot.sha))throw new Error('Missing snapshot blob SHA');
 const current=assertValid(decodeJSON(snapshot));const {candidate,changed}=prepareCandidate(current,entry,v);
 if(!changed)return {status:'UNCHANGED',version};
 if(dryRun)return {status:'DRY_RUN_VALIDATED',version,candidate};
 const body=JSON.stringify(candidate,null,2)+'\n';
 const saved=await request(path,{method:'PUT',body:JSON.stringify({branch:'main',sha:snapshot.sha,message:'index: '+plugin+' '+version,content:Buffer.from(body).toString('base64')})});
 // A conflict fails without retry/force. Caller must reread and reconcile.
 const commit=saved.commit?.sha;if(!/^[0-9a-f]{40}$/.test(commit??''))throw new Error('Publication outcome uncertain: inspect main before retry');
 const published=await request(path+'?ref='+commit);
 if(Buffer.from(published.content,'base64').toString('utf8')!==body)throw new Error('Published candidate mismatch; investigate without automatic rollback');
 assertValid(decodeJSON(published));
 const latest=await request(path+'?ref=main');assertValid(decodeJSON(latest));
 const target=decodeJSON(latest).plugins.find(p=>p.name===name)?.versions.find(x=>x.version===version);
 if(target?.source?.commit!==sha||target?.source?.url!==url)throw new Error('Main changed after publication; inspect current index');
 return {status:'PUBLISHED_VERIFIED',commit,version,mainChanged:latest.sha!==published.sha};
}
async function main(){const {ORG,PLUGIN_REPO,TAG,SHA,INDEX_TOKEN}=process.env;if(!ORG||!PLUGIN_REPO||!TAG||!SHA||!INDEX_TOKEN)throw new Error('Required env: ORG PLUGIN_REPO TAG SHA INDEX_TOKEN');const args=process.argv.slice(2);if(args.some(x=>x!=='--dry-run'))throw new Error('Only --dry-run supported');const result=await publish({org:ORG,plugin:PLUGIN_REPO,tag:TAG,sha:SHA,request:githubRequest(INDEX_TOKEN),dryRun:args.includes('--dry-run')});console.log(JSON.stringify(result,null,2))}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error(e.message);process.exitCode=1});
