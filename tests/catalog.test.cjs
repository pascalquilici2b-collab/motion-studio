'use strict';

// No Electron, CLI or account access. All writes stay in disposable fixtures.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const crypto=require('node:crypto');
const {Catalog}=require('../catalog.cjs');

function fixture(t){
  const tempBase=path.resolve(os.tmpdir());
  const base=fs.mkdtempSync(path.join(tempBase,'motion-catalog-qa-'));
  const links=[];
  t.after(()=>{
    // Check the exact cleanup boundary; unlink junctions before recursive removal.
    assert.equal(path.dirname(path.resolve(base)),tempBase);
    assert.ok(path.basename(base).startsWith('motion-catalog-qa-'));
    for(const link of links)if(fs.existsSync(link))fs.unlinkSync(link);
    fs.rmSync(base,{recursive:true,force:true});
  });
  function write(relative,content=''){
    const file=path.join(base,relative);
    fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,content);return file;
  }
  const resources=path.join(base,'resources'),user=path.join(base,'user');
  const builtin={id:'builtin',name:'Built in',file:'library/builtin/SKILL.md'};
  write('resources/plugin/catalog.json',JSON.stringify([builtin]));
  write('resources/plugin/library/builtin/SKILL.md','# Built in');
  const content='---\r\nname: "Éclair / Studio"\r\ndescription: "Une compétence locale"\r\n---\r\nLire [le guide](references/guide.md).\r\n';
  const folder=path.join(base,'source');write('source/SKILL.md',content);
  write('source/references/guide.md','# Guide v1');
  const catalog=new Catalog(resources,user);
  function link(target,relative){
    const dest=path.join(base,relative);fs.mkdirSync(path.dirname(dest),{recursive:true});
    try{fs.symlinkSync(target,dest,process.platform==='win32'?'junction':'dir')}
    catch(e){if(['EPERM','EACCES','ENOTSUP'].includes(e.code)){t.skip('Directory links unavailable: '+e.code);return null}throw e}
    links.push(dest);return dest;
  }
  return {base,resources,user,builtin,content,folder,catalog,write,link};
}

function noPending(catalog){
  assert.equal(fs.readdirSync(catalog.root).some(x=>x.startsWith('.pending-')),false);
}

test('catalog: imports a SKILL.md folder and keeps nested local references readable',async t=>{
  const f=fixture(t);f.write('source/references/nested/detail.txt','Détail');
  const entry=await f.catalog.add(f.folder);
  assert.match(entry.id,/^custom-eclair-studio-[a-f0-9]{8}$/);
  assert.equal(entry.name,'Éclair / Studio');assert.equal(entry.description,'Une compétence locale');
  assert.equal(entry.location,'user');assert.match(entry.version,/^[a-f0-9]{64}$/);
  assert.equal(fs.readFileSync(f.catalog.file(entry),'utf8'),f.content);
  assert.equal(fs.readFileSync(path.join(path.dirname(f.catalog.file(entry)),'references/guide.md'),'utf8'),'# Guide v1');
  assert.equal(fs.readFileSync(path.join(path.dirname(f.catalog.file(entry)),'references/nested/detail.txt'),'utf8'),'Détail');
  assert.deepEqual(f.catalog.list().map(x=>x.id),['builtin',entry.id]);noPending(f.catalog);
});

test('catalog: built-in and user reads stay distinct, and survive reopening',async t=>{
  const f=fixture(t),entry=await f.catalog.add(f.folder),reopened=new Catalog(f.resources,f.user);
  assert.equal(fs.readFileSync(reopened.file(f.builtin),'utf8'),'# Built in');
  assert.equal(fs.readFileSync(reopened.file(reopened.list().find(x=>x.id===entry.id)),'utf8'),f.content);
  const version=crypto.createHash('sha256').update(f.content).digest('hex'),id='custom-eclair-studio-'+version.slice(0,8);
  const legacy=path.resolve(f.catalog.root,id);assert.equal(path.dirname(legacy),f.catalog.root);
  fs.cpSync(path.dirname(f.catalog.file(entry)),legacy,{recursive:true});
  fs.writeFileSync(path.join(legacy,'catalog-entry.json'),JSON.stringify({...entry,id,version}));
  assert.equal(fs.readFileSync(reopened.file({id,location:'user'}),'utf8'),f.content);
  assert.equal((await reopened.add(f.folder)).id,id,'identical legacy import must retain its existing ID');
});

test('catalog: identical folder contents have a stable ID across paths and no duplicate entry',async t=>{
  const f=fixture(t),first=await f.catalog.add(f.folder);
  fs.cpSync(f.folder,path.join(f.base,'copy'),{recursive:true});
  const again=await f.catalog.add(path.join(f.base,'copy'));
  assert.equal(again.id,first.id);assert.equal(again.version,first.version);
  assert.equal(f.catalog.list().filter(x=>x.id===first.id).length,1);noPending(f.catalog);
});

test('catalog: changed SKILL.md produces a separate version without erasing the old one',async t=>{
  const f=fixture(t),old=await f.catalog.add(f.folder);f.write('source/SKILL.md',f.content+'New instruction.');
  const changed=await f.catalog.add(f.folder);
  assert.notEqual(changed.id,old.id);assert.equal(f.catalog.list().length,3);
  assert.equal(fs.readFileSync(f.catalog.file(old),'utf8'),f.content);
});

test('catalog regression: changed local reference must not silently reuse stale contents',async t=>{
  const f=fixture(t),original=await f.catalog.add(f.folder);f.write('source/references/guide.md','# Guide v2');
  const updated=await f.catalog.add(f.folder);
  assert.equal(fs.readFileSync(path.join(path.dirname(f.catalog.file(updated)),'references/guide.md'),'utf8'),'# Guide v2');
  assert.notEqual(updated.id,original.id);assert.notEqual(updated.version,original.version);
  assert.equal(fs.readFileSync(path.join(path.dirname(f.catalog.file(original)),'references/guide.md'),'utf8'),'# Guide v1');
});

test('catalog: rejects a file argument or a folder missing SKILL.md',async t=>{
  const f=fixture(t);await assert.rejects(f.catalog.add(path.join(f.folder,'SKILL.md')));
  const empty=path.join(f.base,'empty');fs.mkdirSync(empty);await assert.rejects(f.catalog.add(empty));
  assert.equal(f.catalog.list().length,1);noPending(f.catalog);
});

test('catalog: folder-name fallback and description length bound',async t=>{
  const f=fixture(t);f.write('source/SKILL.md','---\ndescription: '+ 'd'.repeat(650)+'\n---\n# Body');
  const entry=await f.catalog.add(f.folder);assert.equal(entry.name,'source');assert.equal(entry.description.length,600);
});

test('catalog: skips dependency and repository directories',async t=>{
  const f=fixture(t);for(const d of ['.git','node_modules','.venv'])f.write('source/'+d+'/private.txt','excluded');
  const entry=await f.catalog.add(f.folder),dest=path.dirname(f.catalog.file(entry));
  for(const d of ['.git','node_modules','.venv'])assert.equal(fs.existsSync(path.join(dest,d)),false);
});

test('catalog: SKILL.md accepts one million characters and rejects the next character',async t=>{
  const f=fixture(t);f.write('source/SKILL.md','x'.repeat(1000000));await f.catalog.add(f.folder);
  f.write('source/SKILL.md','x'.repeat(1000001));await assert.rejects(f.catalog.add(f.folder),/volumineuse/);noPending(f.catalog);
});

test('catalog: 1000 copied files accepted, 1001 rejected without partial publication',async t=>{
  const f=fixture(t);
  // SKILL.md + guide + 998 files = 1000.
  for(let i=0;i<998;i++)f.write('source/files/'+i+'.txt','');
  await f.catalog.add(f.folder);
  f.write('source/SKILL.md',f.content+'Changed version.');f.write('source/files/overflow.txt','');
  await assert.rejects(f.catalog.add(f.folder),/volumineuse/);assert.equal(f.catalog.list().length,2);noPending(f.catalog);
});

test('catalog: rejects more than 100 MiB and removes staging files',async t=>{
  const f=fixture(t),large=f.write('source/oversize.bin');
  const fd=fs.openSync(large,'r+');try{fs.ftruncateSync(fd,100*1024**2+1)}finally{fs.closeSync(fd)}
  await assert.rejects(f.catalog.add(f.folder),/volumineuse/);
  assert.equal(f.catalog.list().length,1);noPending(f.catalog);
});

test('catalog: rejects a nested directory link and cleans up its staging directory',async t=>{
  const f=fixture(t);f.write('outside/secret.txt','not imported');
  if(!f.link(path.join(f.base,'outside'),'source/linked'))return;
  await assert.rejects(f.catalog.add(f.folder),/liens/);assert.equal(f.catalog.list().length,1);noPending(f.catalog);
});

test('catalog regression: refuses an import whose root itself is a directory link',async t=>{
  const f=fixture(t),linked=f.link(f.folder,'linked-source');if(!linked)return;
  await assert.rejects(f.catalog.add(linked),/lien|référence|invalide/i);
});

test('catalog: rejects traversal and absolute paths escaping the built-in root',t=>{
  const f=fixture(t);
  for(const file of ['../outside.md',path.join(f.base,'outside.md'),'../plugin-sibling/SKILL.md'])
    assert.throws(()=>f.catalog.file({file}),/invalide/);
  for(const id of ['../source','custom-a/../../source','custom-a\\..\\b','CUSTOM-X',''])
    assert.throws(()=>f.catalog.file({location:'user',id}),/invalide/);
});

test('catalog: ignores corrupt, incomplete and mismatched user index entries',t=>{
  const f=fixture(t);
  f.write('user/extensions/skills/custom-corrupt/catalog-entry.json','{');
  f.write('user/extensions/skills/custom-missing/catalog-entry.json',JSON.stringify({id:'custom-missing'}));
  f.write('user/extensions/skills/custom-mismatch/catalog-entry.json',JSON.stringify({id:'custom-other'}));
  f.write('user/extensions/skills/custom-mismatch/SKILL.md','# Wrong ID');
  assert.deepEqual(f.catalog.list(),[f.builtin]);
});

test('catalog regression: reading built-in SKILL through a directory link is refused',t=>{
  const f=fixture(t);f.write('outside/SKILL.md','# Outside');
  if(!f.link(path.join(f.base,'outside'),'resources/plugin/library/linked'))return;
  assert.throws(()=>{const file=f.catalog.file({file:'library/linked/SKILL.md'});fs.readFileSync(file,'utf8')},/lien|référence|invalide/i);
});

test('catalog regression: listing or reading an imported directory link must not expose outside files',t=>{
  const f=fixture(t),record={id:'custom-linked',location:'user',file:'SKILL.md'};
  f.write('outside/SKILL.md','# Outside');f.write('outside/catalog-entry.json',JSON.stringify(record));
  if(!f.link(path.join(f.base,'outside'),'user/extensions/skills/custom-linked'))return;
  const listed=f.catalog.list().some(x=>x.id===record.id);let readable=false;
  try{readable=fs.readFileSync(f.catalog.file(record),'utf8')==='# Outside'}catch{}
  assert.deepEqual({listed,readable},{listed:false,readable:false});
});

test('catalog regression: concurrent identical imports resolve to the same entry',async t=>{
  const f=fixture(t),second=new Catalog(f.resources,f.user);
  const outcomes=await Promise.allSettled([f.catalog.add(f.folder),second.add(f.folder)]);
  noPending(f.catalog);
  assert.deepEqual(outcomes.map(x=>x.status),['fulfilled','fulfilled']);
  assert.equal(outcomes[0].value.id,outcomes[1].value.id);assert.equal(f.catalog.list().length,2);
});
