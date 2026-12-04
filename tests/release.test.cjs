'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),cp=require('node:child_process');
const {compare,plan,bundle,prepare,assetNames,publish}=require('../scripts/release.cjs');
const commit='a'.repeat(40),other='b'.repeat(40),version='0.4.1';
const draft={draft:true,tag_name:'v0.4.1',target_commitish:commit};
const releaseDate='2026-12-03T08:30:00.000Z';
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'motion release metadata-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 for(const name of assetNames)fs.writeFileSync(path.join(dir,name),'fixture');
 const bytes=Buffer.from([77,90,0,255,1,128,64,13,10]),hash=crypto.createHash('sha256').update(bytes).digest('hex');
 fs.writeFileSync(path.join(dir,'Motion-Studio-Setup.exe'),bytes);
 fs.writeFileSync(path.join(dir,'version.json'),JSON.stringify({version,commit,sha256:hash}));
 fs.writeFileSync(path.join(dir,'SHA256.txt'),`${hash}  Motion-Studio-Setup.exe\n`);
 const metadata=prepare(dir,version,commit,releaseDate);
 return {dir,bytes,hash,metadata,file:path.join(dir,'latest.yml')};
}

test('publication requires the public repository explicitly authorized by the owner',()=>{
 assert.throws(()=>publish({env:{GH_REPO:'pascalquilici2b-collab/motion-studio',VERSION:version,TARGET_COMMIT:commit},readApi:()=>({private:true})}),/dépôt public autorisé/);
});
test('draft retries require matching commit and tag before asset replacement',()=>{
 assert.deepEqual(plan({version,commit,release:draft,tagCommit:commit,publishedTags:['v0.4.0']}),{skip:false,latest:true});
 assert.throws(()=>plan({version,commit,release:{...draft,target_commitish:other}}),/brouillon/);
 assert.throws(()=>plan({version,commit,release:draft,tagCommit:other}),/tag/);
 assert.throws(()=>plan({version,commit,release:null,tagCommit:other}),/tag/);
});
for(const resume of [false,true])for(const corruptUpdate of [false,true])test(`GitHub draft ${resume?'retry':'creation'} ${corruptUpdate?'rejects uploaded metadata corruption':'verifies assets before publication'}`,()=>{
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'motion-release-flow-')),dir=path.join(base,'release-files');
 fs.mkdirSync(dir);
 try{
  for(const name of assetNames)fs.writeFileSync(path.join(dir,name),'fixture');
  const hash=crypto.createHash('sha256').update('fixture').digest('hex');
  fs.writeFileSync(path.join(dir,'version.json'),JSON.stringify({version,commit,sha256:hash}));
  fs.writeFileSync(path.join(dir,'SHA256.txt'),`${hash}  Motion-Studio-Setup.exe\n`);
  prepare(dir,version,commit,releaseDate);
  let release=resume?{...draft,id:123,assets:[]}:null,tagExists=false,idReads=0;
  const commands=[];
  const readApi=endpoint=>{
   const route=endpoint.replace('repos/pascalquilici2b-collab/motion-studio','');
   if(route==='')return {private:false};
   if(route===`/releases/tags/v${version}`)return release&&!release.draft?release:null;
   // Regression: the list endpoint can lag behind draft creation.
   if(route==='/releases?per_page=100')return [release&&!release.draft?[release]:[]];
   if(route==='graphql')return {data:{repository:{release:release?{databaseId:123}:null}}};
   if(route==='/releases/123'){idReads++;return release;}
   if(route===`/git/ref/tags/v${version}`)return tagExists?{object:{type:'commit',sha:commit}}:null;
   if(route==='/releases/latest')return release;
   throw Error('Unexpected API request: '+route);
  };
  const call=args=>{
   commands.push(args[1]);
   if(args[1]==='create')release={...draft,id:123,assets:[]};
   else if(args[1]==='upload'){
    assert.ok(args.includes(path.join(dir,'latest.yml')));
    release.assets=assetNames.map(name=>({name,state:'uploaded',digest:'sha256:'+crypto.createHash('sha256').update(fs.readFileSync(path.join(dir,name))).digest('hex')}));
    if(corruptUpdate)release.assets.find(a=>a.name==='latest.yml').digest='sha256:'+'0'.repeat(64);
   }
   else if(args[1]==='edit'){assert.ok(args.includes('--latest=true'));release.draft=false;tagExists=true;release.html_url='https://github.com/pascalquilici2b-collab/motion-studio/releases/tag/v'+version;}
   else throw Error('Unexpected command');
   return '';
  };
  const args={readApi,call,env:{GH_REPO:'pascalquilici2b-collab/motion-studio',VERSION:version,TARGET_COMMIT:commit},dir,log:()=>{}};
  if(corruptUpdate){
   assert.throws(()=>publish(args),/Empreinte GitHub différente de latest.yml/);
   assert.equal(release.draft,true);assert.ok(!commands.includes('edit'));return;
  }
  publish(args);
  assert.deepEqual(commands,resume?['upload','edit']:['create','upload','edit']);
  assert.ok(idReads>=2,'Drafts read by ID, never mistaken for absent');
  commands.length=0;publish(args);assert.deepEqual(commands,[],'Published assets never replaced');
 }finally{fs.rmSync(base,{recursive:true,force:true});}
});
test('published releases are immutable and old retries cannot demote latest',()=>{
 assert.deepEqual(plan({version,commit,release:{...draft,draft:false,target_commitish:other}}),{skip:true,latest:false});
 assert.equal(plan({version,commit,release:draft,publishedTags:['v0.4.2','v0.3.0']}).latest,false);
 assert.equal(plan({version:'0.10.0',commit,publishedTags:['v0.9.9']}).latest,true);
 assert.throws(()=>plan({version,commit,publishedTags:['unrecognized']}),/non reconnue/);
 assert.equal(compare('1.0.0','0.99.99'),1);
});
test('publication only accepts the reviewed bundle, exact build commit and EXE hash',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'motion-release-'));
 try{
  for(const name of assetNames)fs.writeFileSync(path.join(dir,name),'fixture');
  const hash=crypto.createHash('sha256').update('fixture').digest('hex');
  fs.writeFileSync(path.join(dir,'version.json'),JSON.stringify({version,commit,sha256:hash}));
  fs.writeFileSync(path.join(dir,'SHA256.txt'),`${hash}  Motion-Studio-Setup.exe\n`);
  prepare(dir,version,commit,releaseDate);
  assert.equal(bundle(dir,version,commit).hash,hash);
  assert.throws(()=>bundle(dir,version,other),/ne correspondent pas/);
  fs.writeFileSync(path.join(dir,'private.txt'),'should not ship');
  assert.throws(()=>bundle(dir,version,commit),/Liste/);
  fs.unlinkSync(path.join(dir,'private.txt'));
  fs.appendFileSync(path.join(dir,'Motion-Studio-Setup.exe'),'changed');
  assert.throws(()=>bundle(dir,version,commit),/ne correspondent pas/);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('prepare hashes the exact alias EXE, preserves SHA256/version.json and produces deterministic JSON YAML',t=>{
 const f=fixture(t),before=fs.readFileSync(f.file),sha256File=fs.readFileSync(path.join(f.dir,'SHA256.txt')),versionFile=fs.readFileSync(path.join(f.dir,'version.json'));
 const sha512=crypto.createHash('sha512').update(f.bytes).digest('base64');
 assert.deepEqual(f.metadata,{version,files:[{url:'Motion-Studio-Setup.exe',sha512,size:f.bytes.length}],path:'Motion-Studio-Setup.exe',sha512,releaseDate});
 assert.deepEqual(JSON.parse(before),f.metadata);assert.equal(before.at(-1),10);
 fs.utimesSync(path.join(f.dir,'Motion-Studio-Setup.exe'),new Date('2030-01-01'),new Date('2030-01-01'));
 prepare(f.dir,version,commit,'2026-12-03T09:30:00+01:00');
 assert.deepEqual(fs.readFileSync(f.file),before,'neither the current clock nor copied-file mtime changes metadata');
 assert.deepEqual(fs.readFileSync(path.join(f.dir,'SHA256.txt')),sha256File);assert.deepEqual(fs.readFileSync(path.join(f.dir,'version.json')),versionFile);
 const verified=bundle(f.dir,version,commit);assert.equal(verified.hash,f.hash);assert.equal(verified.updateHash,crypto.createHash('sha256').update(before).digest('hex'));assert.ok(verified.names.includes('latest.yml'));assert.ok(!verified.names.some(n=>n.endsWith('.blockmap')));
});

const badMetadata=[
 ['another version',m=>{m.version='0.4.2';}],
 ['prerelease',m=>{m.version+='-rc.1';}],
 ['absolute URL',m=>{m.files[0].url='https://example.test/Motion-Studio-Setup.exe';}],
 ['root URL',m=>{m.files[0].url='/Motion-Studio-Setup.exe';}],
 ['parent URL',m=>{m.files[0].url='../Motion-Studio-Setup.exe';}],
 ['relative variant',m=>{m.files[0].url='./Motion-Studio-Setup.exe';}],
 ['versioned URL',m=>{m.files[0].url='Motion-Studio-0.4.1-Setup.exe';}],
 ['query URL',m=>{m.files[0].url+='?download=1';}],
 ['legacy path',m=>{m.path='../Motion-Studio-Setup.exe';}],
 ['wrong size',m=>{m.files[0].size++;}],
 ['string size',m=>{m.files[0].size=String(m.files[0].size);}],
 ['zero size',m=>{m.files[0].size=0;}],
 ['file digest',m=>{m.files[0].sha512=Buffer.alloc(64).toString('base64');}],
 ['legacy digest',m=>{m.sha512=Buffer.alloc(64).toString('base64');}],
 ['both digests',m=>{m.sha512=m.files[0].sha512=Buffer.alloc(64).toString('base64');}],
 ['hex digest',m=>{m.sha512=m.files[0].sha512=Buffer.alloc(64).toString('hex');}],
 ['no files',m=>{m.files=[];}],
 ['multiple files',m=>{m.files.push({...m.files[0]});}],
 ['null file',m=>{m.files=[null];}],
 ['missing files',m=>{delete m.files;}],
 ['missing date',m=>{delete m.releaseDate;}],
 ['invalid date',m=>{m.releaseDate='not-a-date';}],
 ['impossible date',m=>{m.releaseDate='2026-02-31T08:30:00.000Z';}],
 ['noncanonical date',m=>{m.releaseDate='2026-12-03T09:30:00+01:00';}],
 ['staged rollout',m=>{m.stagingPercentage=50;}],
 ['blockmap data',m=>{m.files[0].blockMapSize=12;}],
 ['package URL',m=>{m.packages={x64:{path:'other.exe'}};}]
];
for(const [name,change] of badMetadata)test(`bundle rejects latest.yml ${name}`,t=>{
 const f=fixture(t);change(f.metadata);fs.writeFileSync(f.file,JSON.stringify(f.metadata,null,2)+'\n');assert.throws(()=>bundle(f.dir,version,commit),/latest.yml/);
});
test('bundle rejects missing, malformed or non-object metadata',t=>{
 const f=fixture(t);
 for(const source of ['{','null','[]','version: 0.4.1\n']){fs.writeFileSync(f.file,source);assert.throws(()=>bundle(f.dir,version,commit),/latest.yml/);}
 fs.unlinkSync(f.file);assert.throws(()=>bundle(f.dir,version,commit),/Liste/);
});
test('SHA512 gate rejects a changed EXE even when legacy SHA256 and version.json have been refreshed',t=>{
 const f=fixture(t),changed=Buffer.concat([f.bytes,Buffer.from('new build')]),hash=crypto.createHash('sha256').update(changed).digest('hex');
 fs.writeFileSync(path.join(f.dir,'Motion-Studio-Setup.exe'),changed);
 fs.writeFileSync(path.join(f.dir,'version.json'),JSON.stringify({version,commit,sha256:hash}));fs.writeFileSync(path.join(f.dir,'SHA256.txt'),`${hash}  Motion-Studio-Setup.exe\n`);
 assert.throws(()=>bundle(f.dir,version,commit),/latest.yml différent/);
});
test('prepare rejects invalid identity/date or stale SHA256 without replacing existing metadata',t=>{
 const f=fixture(t),before=fs.readFileSync(f.file);
 for(const args of [[version,other,releaseDate],[version+'-rc.1',commit,releaseDate],[version,commit,''],[version,commit,'not-a-date']])assert.throws(()=>prepare(f.dir,...args));
 fs.writeFileSync(path.join(f.dir,'SHA256.txt'),'0'.repeat(64)+'  Motion-Studio-Setup.exe\n');assert.throws(()=>prepare(f.dir,version,commit,releaseDate),/Empreinte/);
 assert.deepEqual(fs.readFileSync(f.file),before);
});
test('prepare CLI runs with Node built-ins only and fails closed on unknown commands',t=>{
 const f=fixture(t),script=path.resolve(__dirname,'../scripts/release.cjs');fs.unlinkSync(f.file);
 const run=args=>cp.spawnSync(process.execPath,[script,...args],{cwd:f.dir,encoding:'utf8',windowsHide:true,timeout:10000});
 const prepared=run(['prepare',f.dir,version,commit,releaseDate]);assert.equal(prepared.status,0,prepared.stderr);assert.deepEqual(JSON.parse(fs.readFileSync(f.file,'utf8')),f.metadata);
 for(const args of [['prepare'],['prepare',f.dir,version,commit,'invalid'],['unknown']]){const bad=run(args);assert.notEqual(bad.status,0);assert.ok(bad.stderr.trim());}
});
test('workflow prepares metadata after the alias and runs updates E2E last; publish job needs no npm install',()=>{
 const workflow=fs.readFileSync(path.resolve(__dirname,'../.github/workflows/release.yml'),'utf8');
 const copy=workflow.indexOf('Copy-Item "dist/Motion-Studio-$version-Setup.exe" release-files/Motion-Studio-Setup.exe'),prepareIndex=workflow.indexOf('node scripts/release.cjs prepare release-files');
 assert.ok(copy>=0&&prepareIndex>copy);assert.ok(prepareIndex>workflow.indexOf('Set-Content release-files/version.json'));assert.ok(prepareIndex>workflow.indexOf('git show -s --format=%cI $env:GITHUB_SHA'));
 const e2es=[...workflow.matchAll(/node (tests\/[\w-]+\.e2e\.cjs)/g)].map(m=>m[1]);assert.equal(e2es.at(-1),'tests/updates.e2e.cjs');assert.ok(e2es.includes('tests/production-size.e2e.cjs'));assert.ok(e2es.includes('tests/storyboard.e2e.cjs'));
 assert.match(workflow.slice(prepareIndex),/^node scripts\/release\.cjs prepare[^\r\n]+\r?\n\s+if \(\$LASTEXITCODE -ne 0\)/);
 const publishJob=workflow.split('\n  publish:')[1];assert.ok(publishJob);assert.match(publishJob,/actions\/setup-node@/);assert.doesNotMatch(publishJob,/npm\s+(?:ci|install)/);assert.match(publishJob,/run: node scripts\/release\.cjs/);
});
