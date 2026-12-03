// Format 1, restricted to this repository's existing GitHub/root-package profile.
// Based on upstream deepseek-ai/deepseek-harness packages/util/plugin-market-index/src/index.ts
// (blob 782d6e524f7721494c5ab5e99a0d96510d256406). Not a substitute for DSH's full parser.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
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
async function main(){const args=process.argv.slice(2);if(args.some(x=>x.startsWith('--')&&x!=='--remote'))throw new Error('Usage: node scripts/validate-index.mjs [file] [--remote]');const files=args.filter(x=>!x.startsWith('--'));if(files.length>1)throw new Error('Provide only one file');const doc=assertValid(JSON.parse(await readFile(files[0]??new URL('../index.json',import.meta.url),'utf8')));let count=doc.plugins.reduce((n,p)=>n+p.versions.length,0);console.log('Structural PASS:',doc.plugins.length,'plugins,',count,'versions (supported GitHub profile)');if(args.includes('--remote')){const token=process.env.INDEX_TOKEN||process.env.GH_TOKEN||process.env.GITHUB_TOKEN;if(!token)throw new Error('Remote verification requires authorized GitHub token');let failures=[];const req=githubRequest(token);for(const p of doc.plugins)for(const v of p.versions){try{const result=await verifyVersion(p,v,req);if(v.publishTimestamp!==result.timestamp)throw new Error('publishTimestamp differs from commit time');console.log('Remote PASS:',p.name,v.version)}catch(e){failures.push(p.name+'@'+v.version+': '+e.message)}}if(failures.length)throw new Error(failures.join('\n'));console.log('Remote PASS:',count,'versions')}else console.log('Remote verification NOT RUN')}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error(e.message);process.exitCode=1});
