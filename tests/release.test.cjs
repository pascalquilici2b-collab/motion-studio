'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {compare,plan,bundle,assetNames,publish}=require('../scripts/release.cjs');
const commit='a'.repeat(40),other='b'.repeat(40),version='0.4.1';
const draft={draft:true,tag_name:'v0.4.1',target_commitish:commit};

test('publication requires the public repository explicitly authorized by the owner',()=>{
 assert.throws(()=>publish({env:{GH_REPO:'pascalquilici2b-collab/motion-studio',VERSION:version,TARGET_COMMIT:commit},readApi:()=>({private:true})}),/dépôt public autorisé/);
});
test('draft retries require matching commit and tag before asset replacement',()=>{
 assert.deepEqual(plan({version,commit,release:draft,tagCommit:commit,publishedTags:['v0.4.0']}),{skip:false,latest:true});
 assert.throws(()=>plan({version,commit,release:{...draft,target_commitish:other}}),/brouillon/);
 assert.throws(()=>plan({version,commit,release:draft,tagCommit:other}),/tag/);
 assert.throws(()=>plan({version,commit,release:null,tagCommit:other}),/tag/);
});
for(const resume of [false,true])test(`GitHub draft ${resume?'retry':'creation'} finds drafts by ID then verifies assets before publication`,()=>{
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'motion-release-flow-')),dir=path.join(base,'release-files');
 fs.mkdirSync(dir);
 try{
  for(const name of assetNames)fs.writeFileSync(path.join(dir,name),'fixture');
  const hash=crypto.createHash('sha256').update('fixture').digest('hex');
  fs.writeFileSync(path.join(dir,'version.json'),JSON.stringify({version,commit,sha256:hash}));
  fs.writeFileSync(path.join(dir,'SHA256.txt'),`${hash}  Motion-Studio-Setup.exe\n`);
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
   else if(args[1]==='upload')release.assets=assetNames.map(name=>({name,state:'uploaded',digest:`sha256:${hash}`}));
   else if(args[1]==='edit'){assert.ok(args.includes('--latest=true'));release.draft=false;tagExists=true;release.html_url='https://github.com/pascalquilici2b-collab/motion-studio/releases/tag/v'+version;}
   else throw Error('Unexpected command');
   return '';
  };
  const args={readApi,call,env:{GH_REPO:'pascalquilici2b-collab/motion-studio',VERSION:version,TARGET_COMMIT:commit},dir,log:()=>{}};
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
  assert.equal(bundle(dir,version,commit).hash,hash);
  assert.throws(()=>bundle(dir,version,other),/ne correspondent pas/);
  fs.writeFileSync(path.join(dir,'private.txt'),'should not ship');
  assert.throws(()=>bundle(dir,version,commit),/Liste/);
  fs.unlinkSync(path.join(dir,'private.txt'));
  fs.appendFileSync(path.join(dir,'Motion-Studio-Setup.exe'),'changed');
  assert.throws(()=>bundle(dir,version,commit),/ne correspondent pas/);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
