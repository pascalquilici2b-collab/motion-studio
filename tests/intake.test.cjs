'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),fsp=fs.promises,path=require('node:path'),os=require('node:os'),{pipeline}=require('node:stream/promises'),yazl=require('yazl');
const {Documents}=require('../documents.cjs'),{Intake}=require('../intake.cjs'),{MediaStore}=require('../media.cjs');
async function fixture(t){const root=await fsp.mkdtemp(path.join(os.tmpdir(),'motion-intake-'));t.after(async()=>{assert.equal(path.dirname(await fsp.realpath(root)),await fsp.realpath(os.tmpdir()));await fsp.rm(root,{recursive:true,force:true})});const input=path.join(root,'entrée 日本語');await fsp.mkdir(input);const library=path.join(root,'library');return {root,input,docs:new Documents(library),store:new MediaStore(library)}}
async function zip(file,entries){const z=new yazl.ZipFile();for(const entry of entries)z.addBuffer(Buffer.isBuffer(entry.data)?entry.data:Buffer.from(entry.data),entry.name,entry.mode?{mode:entry.mode}:{});const done=pipeline(z.outputStream,fs.createWriteStream(file));z.end();await done}
function wav(){const samples=4800,b=Buffer.alloc(44+samples*2);b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(48000,24);b.writeUInt32LE(96000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(samples*2,40);for(let n=0;n<samples;n++)b.writeInt16LE(Math.round(Math.sin(n*440/48000*Math.PI*2)*2000),44+n*2);return b}
function mutateEntry(bytes,name,fn){for(let i=0;i<bytes.length-46;i++)if(bytes.readUInt32LE(i)===0x02014b50){const length=bytes.readUInt16LE(i+28);if(bytes.subarray(i+46,i+46+length).toString()===name){fn(bytes,i);return}}throw Error('entry not found')}
test('mixed recursive folder and nested ZIP import real media/docs and ignore unrelated files quietly',async t=>{
 const f=await fixture(t),inner=path.join(f.root,'inner.zip');await zip(inner,[{name:'données.csv',data:'nom,valeur\nété,7'}]);
 await zip(path.join(f.input,'lot.zip'),[{name:'notes/brief.md',data:'# Brief original'},{name:'sound/voix.wav',data:wav()},{name:'nested.zip',data:await fsp.readFile(inner)},{name:'installer.exe',data:'not executed'}]);await fsp.writeFile(path.join(f.input,'référence.txt'),'Texte hors archive');await fsp.writeFile(path.join(f.input,'other.xyz'),'ignored');
 const events=[],intake=new Intake(f.root,f.store,f.docs,e=>events.push(e));const job=intake.import([f.input]);assert.equal(job.state,'running');const final=await intake.promise;
 assert.equal(final.state,'done',JSON.stringify(final.errors));assert.equal(final.progress,100);assert.equal(final.completed.length,1);assert.equal(final.documents.length,3);assert.equal(final.total,4);assert.equal(final.skipped,2);assert.deepEqual(final.errors,[]);
 assert.equal(f.store.get(final.completed[0]).name,'voix.wav');assert.ok(f.docs.list().some(a=>a.name==='données.csv'));assert.ok(events.every(e=>e.type==='intake'));assert.deepEqual(await fsp.readdir(intake.root),[]);assert.ok(await fsp.stat(path.join(f.input,'lot.zip')));
});
test('skipped names stay out of progress and recovery, including the first scan event',async t=>{
 const f=await fixture(t),events=[],file=path.join(f.input,'ignore-me.bin');await fsp.writeFile(file,'unsupported');
 const intake=new Intake(f.root,f.store,f.docs,e=>events.push(e.job));
 intake.import([file]);const job=await intake.promise;
 assert.equal(job.skipped,1);assert.equal(job.state,'done');assert.equal(job.total,0);
 for(const event of [...events,intake.snapshot()]){
  assert.equal(event.current,'');assert.equal('ignored' in event,false);assert.doesNotMatch(JSON.stringify(event),/ignore-me/);
 }
});
test('a full document library gives one actionable batch error without a list of skipped names',async t=>{
 const f=await fixture(t),intake=new Intake(f.root,f.store,f.docs);
 for(let i=0;i<2000;i++)f.docs.assets.set(String(i),{});
 for(const name of ['private-a.txt','private-b.txt'])await fsp.writeFile(path.join(f.input,name),name);
 intake.import([f.input]);const job=await intake.promise;
 assert.equal(job.state,'partial');assert.equal(job.errors.length,1);assert.equal(job.errors[0].code,'DOCUMENT_LIBRARY_FULL');
 assert.doesNotMatch(JSON.stringify(intake.snapshot()),/private-/);
});
test('malicious ZIP paths, symlinks, declared bombs and duplicates cannot escape or discard a valid neighbour',async t=>{
 const f=await fixture(t),file=path.join(f.input,'malicious.zip');await zip(file,[{name:'safe.txt',data:'Traversal must not appear'},{name:'good.txt',data:'Good neighbour'},{name:'link.txt',data:'target',mode:0o120777},{name:'bomb.txt',data:'compressed'},{name:'GOOD.TXT',data:'duplicate'}]);
 const bytes=await fsp.readFile(file);for(let i=0;i<bytes.length-8;i++)if(bytes.subarray(i,i+8).toString()==='safe.txt')bytes.write('../x.txt',i);mutateEntry(bytes,'bomb.txt',(b,i)=>b.writeUInt32LE(512*1024**2,i+24));await fsp.writeFile(file,bytes);
 const intake=new Intake(f.root,f.store,f.docs);intake.import([file]);const job=await intake.promise;
 assert.equal(job.state,'done',JSON.stringify(job.errors));assert.equal(job.documents.length,1);assert.equal(job.skipped,4);assert.equal(f.docs.list()[0].name,'good.txt');assert.equal(fs.existsSync(path.join(f.root,'x.txt')),false);assert.equal(fs.existsSync(path.join(intake.root,'x.txt')),false);
 assert.ok(job.ignored.some(e=>e.reason==='unsafe-path'));assert.ok(job.ignored.some(e=>e.reason==='symbolic-link'));assert.ok(job.ignored.some(e=>e.reason==='size-limit'));
});
test('corrupt archive/document and unsupported extensions do not make a tolerant batch red',async t=>{
 const f=await fixture(t);await fsp.writeFile(path.join(f.input,'broken.zip'),'not a zip');await fsp.writeFile(path.join(f.input,'bad.docx'),'not a document');await fsp.writeFile(path.join(f.input,'ignore.dll'),'ignored');await fsp.writeFile(path.join(f.input,'good.txt'),'Keeps importing');
 const intake=new Intake(f.root,f.store,f.docs);intake.import([f.input]);const job=await intake.promise;assert.equal(job.state,'done');assert.deepEqual(job.errors,[]);assert.equal(job.documents.length,1);assert.equal(job.skipped,3);
});
test('folder and ZIP configuration filtering excludes markers before import while retaining business JSON',async t=>{
 const f=await fixture(t),marker='MARKER_CONFIG_MUST_NEVER_ENTER_CONTEXT';
 const dirs=['.git','node_modules','.venv','venv','__pycache__','__MACOSX','.claude','.codex','.idea','.vscode'];
 const files=['desktop.ini','Thumbs.db','package.json','package-lock.json','yarn.lock','pnpm-lock.yaml','tsconfig.json','tsconfig.app.json','tsconfig-custom.json','credentials.json','auth.json','secrets.json','.env','.hidden.json'];
 const entries=[];
 for(const dir of dirs){await fsp.mkdir(path.join(f.input,dir));await fsp.writeFile(path.join(f.input,dir,'note.txt'),marker);entries.push({name:`project/${dir}/note.txt`,data:marker})}
 for(const name of files){await fsp.writeFile(path.join(f.input,name),marker);entries.push({name:`project/${name}`,data:marker})}
 for(const name of ['scenario.json','settings.json','config.json']){await fsp.writeFile(path.join(f.input,name),JSON.stringify({name,brief:'Folder business reference'}));entries.push({name:`project/${name}`,data:JSON.stringify({name,brief:'ZIP business reference'})})}
 // A nested ZIP under an unrelated directory must not be opened either.
 entries.push({name:'node_modules/broken.zip',data:'this is not a ZIP'});
 const archive=path.join(f.input,'references.zip');await zip(archive,entries);
 const intake=new Intake(f.root,f.store,f.docs),observed=[],original=f.docs.importOne.bind(f.docs);f.docs.importOne=async(...args)=>{observed.push(args[2]);return original(...args)};
 intake.import([f.input]);const job=await intake.promise;
 assert.equal(job.state,'done');assert.deepEqual(job.errors,[]);assert.equal(job.documents.length,6);assert.equal(job.skipped,(dirs.length+files.length)*2+1);assert.ok(job.ignored.every(e=>e.reason==='unrelated-file'));
 assert.deepEqual(observed.toSorted(),['config.json','config.json','scenario.json','scenario.json','settings.json','settings.json']);assert.doesNotMatch(JSON.stringify(f.docs.context(job.documents)),new RegExp(marker));
 assert.equal(fs.readFileSync(path.join(f.input,'credentials.json'),'utf8'),marker);
});
test('cancellation waits for the importer to stop before cleaning only owned ZIP staging',async t=>{
 const f=await fixture(t),file=path.join(f.input,'cancel.zip');await zip(file,[{name:'slow.wav',data:wav()}]);
 let entered,release,staged;const ready=new Promise(r=>entered=r),stopped=new Promise(r=>release=r);
 f.store.importOne=async(file,signal)=>{staged=file;entered();await stopped;assert.equal(signal.aborted,true);assert.equal(fs.existsSync(file),true);throw Error('cancelled')};
 const intake=new Intake(f.root,f.store,f.docs);await fsp.mkdir(intake.root,{recursive:true});await fsp.writeFile(path.join(intake.root,'unrelated'),'preserve');intake.import([file]);await ready;assert.throws(()=>intake.import([file]),/déjà/);intake.cancel();await new Promise(r=>setTimeout(r,20));assert.equal(intake.job.state,'running');assert.equal(fs.existsSync(staged),true);release();const job=await intake.promise;assert.equal(job.state,'cancelled');assert.equal(job.progress<100,true);assert.deepEqual(await fsp.readdir(intake.root),['unrelated']);
});
test('a folder scan can be stopped before opening any items, without cancelling the next lot',async t=>{
 const f=await fixture(t),events=[];
 await fsp.writeFile(path.join(f.input,'item.txt'),'Document');
 const intake=new Intake(f.root,f.store,f.docs,({job})=>{
  events.push(job);
  if(events.length===2&&job.phase==='scan'&&job.scanned)intake.cancel(job.id);
 });
 const first=intake.import([f.input]);const stopped=await intake.promise;
 assert.equal(stopped.state,'cancelled');assert.equal(stopped.stopping,false);
 assert.ok(events.some(j=>j.stopping&&j.state==='running'));assert.equal(stopped.documents.length,0);
 assert.deepEqual(await fsp.readdir(intake.root),[]);
 const next=intake.import([f.input]);assert.notEqual(first.id,next.id);assert.equal(intake.cancel(first.id),false);
 const done=await intake.promise;assert.equal(done.state,'done');assert.equal(done.processed,1);
});
test('coalesced progress includes scan, file counts and complete final IDs even on fast lots',async t=>{
 const f=await fixture(t),events=[],files=[];
 for(let n=0;n<40;n++){const file=path.join(f.input,n+'.wav');await fsp.writeFile(file,wav());files.push(file)}
 f.store.importOne=async(file,signal,report)=>{for(const n of [.2,.7,.5,1])report(n);return {id:file}};
 const intake=new Intake(f.root,f.store,f.docs,({job})=>events.push(job));
 intake.import([f.input]);await intake.promise;
 assert.ok(events.some(j=>j.phase==='scan'&&j.scanned>0));
 assert.ok(events.some(j=>j.phase==='import'&&j.total===40&&j.state==='running'));
 assert.ok(events.length<40);assert.deepEqual(events.at(-1).completed.sort(),files.sort());
 assert.equal(events.at(-1).processed,40);assert.equal(events.at(-1).progress,100);
 for(let i=1;i<events.length;i++){assert.ok(events[i].sequence>events[i-1].sequence);assert.ok(events[i].progress>=events[i-1].progress)}
});
test('fatal storage error stops the batch without false success and preserves earlier imports',async t=>{
 const f=await fixture(t),a=path.join(f.input,'a.txt'),b=path.join(f.input,'b.txt'),c=path.join(f.input,'c.txt');await fsp.writeFile(a,'first');await fsp.writeFile(b,'second');await fsp.writeFile(c,'third');
 const original=f.docs.importOne.bind(f.docs);let calls=0;f.docs.importOne=async(...args)=>{if(++calls===2)throw Object.assign(Error('disk full'),{code:'ENOSPC'});return original(...args)};
 const intake=new Intake(f.root,f.store,f.docs);intake.import([a,b,c]);const job=await intake.promise;assert.equal(job.state,'error');assert.equal(job.documents.length,1);assert.equal(calls,2);assert.equal(job.errors[0].code,'ENOSPC');assert.ok(job.progress<100);assert.equal(f.docs.list().length,1);assert.deepEqual(await fsp.readdir(intake.root),[]);
});
test('folder symlinks are skipped and cancellation before scanning makes no staging directory',async t=>{
 const f=await fixture(t),intake=new Intake(f.root,f.store,f.docs);await fsp.writeFile(path.join(f.input,'a.txt'),'original');
 try{await fsp.symlink(f.input,path.join(f.input,'cycle'),process.platform==='win32'?'junction':'dir')}catch(e){if(!['EPERM','EACCES'].includes(e.code))throw e}
 intake.import([f.input]);const job=await intake.promise;assert.equal(job.state,'done');assert.equal(job.documents.length,1);
 intake.import([f.input]);intake.cancel();const cancelled=await intake.promise;assert.equal(cancelled.state,'cancelled');assert.deepEqual(await fsp.readdir(intake.root),[]);
});

test('import destination is fixed for the whole mixed batch and rejects unknown targets',async t=>{
 const f=await fixture(t);await fsp.writeFile(path.join(f.input,'brief.txt'),'Contexte');await fsp.writeFile(path.join(f.input,'voix.wav'),wav());
 for(const destination of ['context','composition']){
  const events=[],intake=new Intake(f.root,f.store,f.docs,e=>events.push(e)),options={destination};intake.import([f.input],options);options.destination=destination==='context'?'composition':'context';const job=await intake.promise;
  assert.equal(job.destination,destination);assert.equal(job.documents.length,1);assert.equal(job.completed.length,1);assert.ok(events.every(e=>e.job.destination===destination));
 }
 const intake=new Intake(f.root,f.store,f.docs);assert.throws(()=>intake.import([f.input],{destination:'everything'}),/Destination/);assert.equal(intake.job,null);
});
