'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),fsp=fs.promises,path=require('node:path'),os=require('node:os');
const {getEventListeners}=require('node:events');
const {MediaStore,sha,run,FF}=require('../media.cjs');
const {Documents}=require('../documents.cjs');

async function workspace(t){
 const root=await fsp.mkdtemp(path.join(os.tmpdir(),'motion-file-cancel-'));
 t.after(async()=>{
  const real=await fsp.realpath(root);
  assert.equal(path.dirname(real),await fsp.realpath(os.tmpdir()));
  assert.ok(path.basename(real).startsWith('motion-file-cancel-'));
  await fsp.rm(real,{recursive:true,force:true,maxRetries:3});
 });
 return root;
}
async function wav(root){
 // Enough chunks for real I/O and cancellation without a large in-memory fixture.
 const file=path.join(root,'long.wav'),bytes=16*1024**2,header=Buffer.alloc(44);
 header.write('RIFF');header.writeUInt32LE(bytes+36,4);header.write('WAVEfmt ',8);
 header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(2,22);
 header.writeUInt32LE(48000,24);header.writeUInt32LE(192000,28);
 header.writeUInt16LE(4,32);header.writeUInt16LE(16,34);
 header.write('data',36);header.writeUInt32LE(bytes,40);
 await fsp.writeFile(file,header);await fsp.truncate(file,bytes+44);
 return file;
}
function checkProgress(values){
 assert.ok(values.length>0&&values.length<=101);
 assert.ok(values.every((v,i)=>Number.isFinite(v)&&v>=0&&v<=1&&(!i||v>values[i-1])));
}
for(const [phase,min,max] of [['copy',.04,.16],['verification',.17,.23]]){
 test('cancel during media '+phase+' stops before publication and leaves the source intact',async t=>{
  const root=await workspace(t),store=new MediaStore(root),file=await wav(root);
  const digest=await sha(file),controller=new AbortController(),values=[];
  await assert.rejects(store.importOne(file,controller.signal,v=>{
   assert.equal(controller.signal.aborted,false);
   values.push(v);
   if(v>min&&v<max)controller.abort();
  }),{code:'ABORT_ERR'});
  checkProgress(values);assert.ok(values.at(-1)<max);
  assert.equal(getEventListeners(controller.signal,'abort').length,0);
  assert.deepEqual(store.list(),[]);assert.deepEqual(await fsp.readdir(store.root),[]);
  assert.equal(await sha(file),digest);
 });
}
test('media progress is bounded and monotone, verifies staged bytes and avoids rewriting duplicates',async t=>{
 const root=await workspace(t),store=new MediaStore(root),file=await wav(root);
 const digest=await sha(file),values=[];
 const asset=await store.importOne(file,t.signal,v=>values.push(v));
 checkProgress(values);assert.equal(values.at(-1),1);
 assert.ok(values.some(v=>v>0&&v<.16)&&values.some(v=>v>.16&&v<.23));
 assert.equal(asset.id,digest);assert.equal(await sha(store.file(digest,'original')),digest);
 const controller=new AbortController();
 await assert.rejects(store.importOne(file,controller.signal,()=>controller.abort()),{code:'ABORT_ERR'});
 const mkdir=t.mock.method(fsp,'mkdir');
 const again=[];assert.equal((await store.importOne(file,t.signal,v=>again.push(v))).id,digest);
 assert.equal(mkdir.mock.callCount(),0);checkProgress(again);assert.equal(again.at(-1),1);
 assert.deepEqual(store.list(),[asset]);assert.equal(await sha(file),digest);
});
test('a changing media source is rejected before conversion',async t=>{
 const root=await workspace(t),store=new MediaStore(root),file=await wav(root);
 let changed=false;
 await assert.rejects(store.importOne(file,t.signal,()=>{
  if(!changed){changed=true;fs.appendFileSync(file,'extra')}
 }),/changé/);
 assert.equal(changed,true);assert.deepEqual(await fsp.readdir(store.root),[]);
});
test('FFmpeg cancellation while encoding waits for the process to close', {timeout:30000},async t=>{
 const root=await workspace(t),output=path.join(root,'partial.wav'),controller=new AbortController();
 let count=0;
 await assert.rejects(run(FF(),['-nostdin','-v','error','-re','-f','lavfi','-i','sine=duration=5','-progress','pipe:1',output],{
  signal:controller.signal,onProgress:()=>{count++;controller.abort()}
 }),{code:'ABORT_ERR'});
 assert.equal(count,1);assert.equal(getEventListeners(controller.signal,'abort').length,0);
 await fsp.unlink(output);
});
test('cancelling document copy stops the pipeline and cleans the temporary original',async t=>{
 const root=await workspace(t),docs=new Documents(root),file=path.join(root,'text.txt');
 await fsp.writeFile(file,Buffer.alloc(8*1024**2,65));
 const digest=await sha(file),controller=new AbortController(),read=fs.createReadStream;
 let input;
 t.mock.method(fs,'createReadStream',function(name,options){
  const stream=read(name,options);
  if(name===file&&!input){input=stream;stream.once('data',()=>controller.abort())}
  return stream;
 });
 await assert.rejects(docs.importOne(file,controller.signal),{code:'ABORT_ERR'});
 assert.ok(input.bytesRead>0&&input.bytesRead<fs.statSync(file).size);
 assert.deepEqual(await fsp.readdir(docs.root),[]);assert.equal(await sha(file),digest);
});
test('real document extraction can be stopped and the next import succeeds',async t=>{
 const root=await workspace(t),docs=new Documents(root),file=path.join(root,'brief.txt');
 await fsp.writeFile(file,'Texte original');
 const controller=new AbortController();let worker;
 const started=w=>{worker=w;w.once('online',()=>controller.abort())};
 process.once('worker',started);t.after(()=>process.off('worker',started));
 await assert.rejects(docs.importOne(file,controller.signal),{code:'ABORT_ERR'});
 assert.equal(worker.threadId,-1);assert.deepEqual(await fsp.readdir(docs.root),[]);
 const asset=await docs.importOne(file,t.signal,'Texte.txt');
 assert.equal(asset.name,'Texte.txt');assert.equal(asset.id,await sha(file));
});
for(const [label,Store] of [['media',MediaStore],['document',Documents]]){
 test('abort during final '+label+' rename restores the previous directory and index',async t=>{
  const root=await workspace(t),store=new Store(root),controller=new AbortController();
  const file=label==='media'?path.join(__dirname,'fixtures','media','tone-pcm.wav'):path.join(root,'source.txt');
  if(label==='document')await fsp.writeFile(file,'Brief');
  const first=await store.importOne(file,t.signal),dest=path.join(store.root,first.id);
  const index=await fsp.readFile(store.index);
  await fsp.unlink(store.file(first.id,label==='media'?'preview':'text'));
  const original=store.file(first.id,'original'),before=await fsp.stat(original);
  const rename=fsp.rename;
  t.mock.method(fsp,'rename',async (from,to)=>{
   await rename(from,to);
   if(to===dest&&path.basename(from).startsWith('.pending-'))controller.abort();
  });
  await assert.rejects(store.importOne(file,controller.signal),{code:'ABORT_ERR'});
  assert.deepEqual(await fsp.readFile(store.index),index);
  assert.deepEqual(store.list(),[first]);assert.equal((await fsp.stat(original)).ino,before.ino);
  assert.equal(await sha(original),first.id);
  assert.deepEqual((await fsp.readdir(store.root)).filter(n=>n.startsWith('.')),[]);
 });
}
