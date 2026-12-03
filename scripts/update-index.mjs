// Local/manual publishing; no new CI workflow required. Existing env contract preserved.
import {pathToFileURL} from 'node:url';
// Shared validation implementation: standalone for legacy single-file download workflows.
// Format 1 GitHub/root-package profile, upstream parser blob 782d6e524f7721494c5ab5e99a0d96510d256406.
const verPattern="^(?:0|[1-9][0-9]*)\\.(?:0|[1-9][0-9]*)\\.(?:0|[1-9][0-9]*)(?:-(?:(?:0|[1-9][0-9]*)|\\d*[A-Za-z-][0-9A-Za-z-]*)(?:\\.(?:(?:0|[1-9][0-9]*)|\\d*[A-Za-z-][0-9A-Za-z-]*))*)?(?:\\+[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?$";
export function validateIndex(doc) {
  const errors=[], seen=new Set(), semver=new RegExp(verPattern);
  const check=(ok,path,msg)=>{if(!ok)errors.push(`${path}: ${msg}`);return ok};
  const object=(x)=>x!==null&&typeof x==="object"&&!Array.isArray(x);
  const str=(x)=>typeof x==="string"&&x.trim().length>0;
  const keys=(x,allowed,p)=>{for(const k of Object.keys(x))check(allowed.includes(k),`${p}.${k}`,"unsupported field in this GitHub-only publisher; review upstream schema before extending")};
  const localized=(x,p)=>{if(str(x))return;if(!check(object(x),p,"expected text or locale map"))return;check(str(x.en),p+".en","English text required");for(const [k,v] of Object.entries(x))check(/^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/.test(k)&&str(v),p+"."+k,"invalid locale or empty text")};
  const giturl=(x)=>typeof x==="string"&&/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(x)&&!x.split("/").slice(-2).some(s=>s==="."||s==="..");
  const homepage=(x)=>typeof x==="string"&&/^https?:\/\/[A-Za-z0-9.-]+(?::[0-9]+)?(?:[/?#][^\s]*)?$/.test(x);
  const range=(x)=>typeof x==="string"&&x.trim()===x&&x.length>0&&x.split(" ").every(t=>semver.test(t.replace(/^(?:>=|<=|>|<|=|\^|~)/,""))&&!t.includes("+"));
  if(!check(object(doc),"$","expected object"))return errors;
  keys(doc,["format","title","description","plugins"],"$");check(doc.format===1,"$.format","must be 1");localized(doc.title,"$.title");if("description" in doc)localized(doc.description,"$.description");
  if(!check(Array.isArray(doc.plugins),"$.plugins","expected array"))return errors;
  doc.plugins.forEach((p,i)=>{
    const at=`$.plugins[${i}]`;
    if(!check(object(p),at,"expected object"))return;
    keys(p,["name","title","description","author","homepage","repository","versions"],at);
    check(typeof p.name==="string"&&p.name.length<=214&&/^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/.test(p.name),at+".name","invalid npm name");
    check(!seen.has(p.name),at+".name","duplicate plugin");seen.add(p.name);
    for(const k of ["title","description"])if(k in p)localized(p[k],at+"."+k);
    if("author" in p)check(str(p.author),at+".author","nonempty author required");
    if("homepage" in p)check(homepage(p.homepage),at+".homepage","absolute HTTP(S) URL required");
    if("repository" in p&&check(object(p.repository),at+".repository","expected object")){keys(p.repository,["url"],at+".repository");check(giturl(p.repository.url),at+".repository.url","canonical GitHub URL required")}
    if(!check(Array.isArray(p.versions)&&p.versions.length>0,at+".versions","nonempty array required"))return;
    const versions=new Set();
    p.versions.forEach((v,k)=>{
      const q=`${at}.versions[${k}]`;if(!check(object(v),q,"expected object"))return;
      keys(v,["version","publishTimestamp","source","engines"],q);
      check(typeof v.version==="string"&&semver.test(v.version),q+".version","exact SemVer required");check(!versions.has(v.version),q+".version","duplicate version");versions.add(v.version);
      check(Number.isInteger(v.publishTimestamp)&&v.publishTimestamp>=0&&v.publishTimestamp<1e11,q+".publishTimestamp","integer Unix seconds required");
      if(check(object(v.source),q+".source","expected object")){keys(v.source,["type","url","commit"],q+".source");check(v.source.type==="git",q+".source.type","this publisher supports root GitHub git packages only");check(giturl(v.source.url),q+".source.url","canonical GitHub URL required");check(typeof v.source.commit==="string"&&/^[0-9a-f]{40}$/.test(v.source.commit),q+".source.commit","lowercase full 40-hex-digit SHA required")}
      if("engines" in v&&check(object(v.engines),q+".engines","expected object")){keys(v.engines,["dsh"],q+".engines");if("dsh" in v.engines)check(range(v.engines.dsh),q+".engines.dsh","unsupported range; use space-separated exact SemVer comparators or review upstream schema")}
    });
  });return errors;
}
export function assertValid(doc){const errors=validateIndex(doc);if(errors.length)throw new Error(errors.join("\n"));return doc}
export function decodeJSON(file){if(file?.encoding!=='base64'||typeof file.content!=='string'||!/^[A-Za-z0-9+/=\s]+$/.test(file.content))throw new Error('Expected GitHub base64 file');return JSON.parse(Buffer.from(file.content,'base64').toString('utf8'))}
export async function verifyVersion(p,v,request){
  const match=/^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(v.source.url);
  if(!match||! /^[0-9a-f]{40}$/.test(v.source.commit))throw new Error("Unsafe source");
  const base=`/repos/${match[1]}/${match[2].replace(/\.git$/,"")}`;
  const commit=await request(`${base}/commits/${v.source.commit}`);
  if(commit.sha!==v.source.commit)throw new Error("Resolved commit differs from pin");
  const manifest=await request(`${base}/contents/package.json?ref=${v.source.commit}`);
  const pkg=decodeJSON(manifest);
  if(pkg.name!==p.name||pkg.version!==v.version)throw new Error(`${p.name}@${v.version}: manifest identity/version mismatch`);
  if(!pkg.dsh?.bundle)throw new Error(`${p.name}: no DSH bundle declared`);
  if(v.engines?.dsh!==undefined&&v.engines.dsh!==pkg.engines?.dsh)throw new Error(`${p.name}: DSH engine range mismatch`);
  const timestamp=Math.floor(Date.parse(commit.commit?.committer?.date)/1000);
  if(!Number.isInteger(timestamp)||timestamp<0||timestamp>=1e11)throw new Error("Invalid commit time");
  return {pkg,timestamp};
}
export function compareVersions(a,b){
  const split=v=>{const [head,...rest]=v.split("+")[0].split("-");return [head.split(".").map(BigInt),rest.join("-").split(".").filter(Boolean)]};
  const [x,xp]=split(a),[y,yp]=split(b);
  for(let i=0;i<3;i++)if(x[i]!==y[i])return x[i]>y[i]?1:-1;
  if(!xp.length||!yp.length)return xp.length===yp.length?0:xp.length?-1:1;
  for(let i=0;i<Math.max(xp.length,yp.length);i++){if(xp[i]===undefined)return -1;if(yp[i]===undefined)return 1;if(xp[i]===yp[i])continue;const xn=/^\d+$/.test(xp[i]),yn=/^\d+$/.test(yp[i]);if(xn&&yn)return BigInt(xp[i])>BigInt(yp[i])?1:-1;if(xn!==yn)return xn?-1:1;return xp[i]>yp[i]?1:-1}return 0;
}
export function githubRequest(token){return async(path,options={})=>{if(!path.startsWith('/repos/')||path.includes('..')||path.includes('\\'))throw new Error('Unsafe API path');const r=await fetch('https://api.github.com'+path,{...options,redirect:'error',signal:AbortSignal.timeout(30000),headers:{Accept:'application/vnd.github+json','User-Agent':'dsh-index-validator','X-GitHub-Api-Version':'2022-11-28',...(token?{Authorization:'Bearer '+token}:{}),...(options.body?{'Content-Type':'application/json'}:{})}});if(!r.ok){const e=new Error('GitHub API '+r.status+' for '+path);e.status=r.status;throw e}return r.json()}}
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
