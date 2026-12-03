import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {validateIndex,compareVersions} from './validate-index.mjs';
import {prepareCandidate,publish} from './update-index.mjs';
const current=JSON.parse(await readFile(new URL('../index.json',import.meta.url),'utf8'));
const copy=x=>JSON.parse(JSON.stringify(x));
const sha='a'.repeat(40), blob='b'.repeat(40), commit='c'.repeat(40);
const base={format:1,title:'Test',plugins:[]};
const enc=(x)=>({encoding:'base64',content:Buffer.from(JSON.stringify(x,null,2)+'\n').toString('base64'),sha:blob});
test('current index and mutation cases',()=>{assert.deepEqual(validateIndex(current),[]);for(const mutate of [x=>x.plugins[0].versions[0].source.commit='abc1234',x=>x.plugins[0].versions[0].source.commit='A'.repeat(40),x=>x.plugins[0].versions[0].version='1.01.0',x=>x.plugins.push(x.plugins[0]),x=>x.plugins[0].versions.push(x.plugins[0].versions[0]),x=>x.plugins[0].versions[0].publishTimestamp=Date.now(),x=>x.plugins[0].versions[0].source.url='https://github.com/a/b?x',x=>x.title={ms:'test'},x=>x.plugins[0].versions[0].engines={dsh:'workspace:*'}]){const c=copy(current);mutate(c);assert.ok(validateIndex(c).length)}});
test('semver precedence and preserving previous releases',()=>{assert.ok(compareVersions('1.0.0','1.0.0-rc.10')>0);assert.ok(compareVersions('1.0.0-rc.10','1.0.0-rc.2')>0);const p=current.plugins[0],v=p.versions[0];assert.equal(prepareCandidate(current,p,v).changed,false);assert.throws(()=>prepareCandidate(current,p,{...v,source:{...v.source,commit:sha}}),/already published/);assert.equal(prepareCandidate(current,p,{...v,version:'99.0.0'}).candidate.plugins[0].versions.length,p.versions.length+1)});
function mock({conflict=false,mismatch=false}={}){let puts=0,reads=0,published;return {get puts(){return puts},get reads(){return reads},request:async(path,options={})=>{if(path.includes('/commits/'))return {sha,commit:{committer:{date:'2026-12-03T00:00:00Z'}}};if(path.includes('package.json'))return enc({name:'@org/plugin',version:mismatch?'2.0.0':'1.0.0',dsh:{bundle:{patch:'./patch.yml'}}});if(options.method==='PUT'){puts++;const body=JSON.parse(options.body);assert.equal(body.sha,blob);if(conflict)throw new Error('409 conflict');published={content:body.content,encoding:'base64',sha:'d'.repeat(40)};return {commit:{sha:commit}}}reads++;return published??enc(base)}}}
const opts=m=>({org:'org',plugin:'plugin',tag:'v1.0.0',sha,request:m.request});
test('dry-run never writes; mismatch fails before write',async()=>{const m=mock();assert.equal((await publish({...opts(m),dryRun:true})).status,'DRY_RUN_VALIDATED');assert.equal(m.puts,0);const bad=mock({mismatch:true});await assert.rejects(publish(opts(bad)),/mismatch/);assert.equal(bad.puts,0)});
test('publication uses snapshot and readback; conflict does not retry',async()=>{const m=mock();assert.equal((await publish(opts(m))).status,'PUBLISHED_VERIFIED');assert.equal(m.puts,1);assert.equal(m.reads,3);const conflict=mock({conflict:true});await assert.rejects(publish(opts(conflict)),/409/);assert.equal(conflict.puts,1);assert.equal(conflict.reads,1)});
