'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {Documents,verifyDocument,MAX_TEXT}=require('../documents.cjs');

async function fixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'motion-doc-batch-')),docs=new Documents(root);
 const workers=[],batches=[],track=w=>workers.push(w);
 process.on('worker',track);
 t.after(async()=>{
  process.off('worker',track);
  await Promise.all(batches.map(b=>b.close()));
  assert.equal(path.dirname(await fs.realpath(root)),await fs.realpath(os.tmpdir()));
  await fs.rm(root,{recursive:true,force:true,maxRetries:3});
 });
 const batch=signal=>{const b=docs.createBatch(signal);batches.push(b);return b};
 const file=async(name,data=name)=>{const p=path.join(root,name);await fs.writeFile(p,data);return p};
 return {docs,batch,workers,file};
}

test('real workers are lazy, shared only within a batch, rotated and joined on close',async t=>{
 const {docs,batch,workers,file}=await fixture(t),first=batch(),second=batch();
 assert.equal(workers.length,0);
 const inputs=await Promise.all(Array.from({length:33},(_,i)=>file(i+'.txt')));
 const items=await Promise.all(inputs.map((p,i)=>first.importOne(p,undefined,'Pièce '+i)));
 assert.equal(workers.length,2);assert.equal(workers[0].threadId,-1);
 for(const [i,item] of items.entries()){
  assert.equal(item.name,'Pièce '+i);
  assert.equal(await fs.readFile(docs.file(item.id,'text'),'utf8'),i+'.txt');
 }
 assert.deepEqual(await second.importOne(inputs[0]),items[0]);
 assert.equal(workers.length,2);
 await second.importOne(await file('other.md'));
 await docs.importOne(await file('single.txt'));
 assert.equal(workers.length,4);assert.equal(workers[3].threadId,-1);
 await Promise.all([first.close(),first.close()]);
 assert.equal(workers[1].threadId,-1);assert.ok(workers[2].threadId>0);
 await assert.rejects(first.importOne(inputs[0]),{code:'ABORT_ERR'});
 await second.close();assert.equal(workers[2].threadId,-1);
});

// Minimal one-page PDFs with ASCII streams and a real cross-reference table.
function pdf(text,locked=false){
 const stream=text?`BT /F1 14 Tf 50 750 Td (${text}) Tj ET`:'50 50 100 100 re f';
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`];
 if(locked)objects.push(`<< /Filter /Standard /V 1 /R 2 /O <${'01'.repeat(32)}> /U <${'02'.repeat(32)}> /P -4 >>`);
 let data='%PDF-1.4\n',xref=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`;
 for(const [i,obj] of objects.entries()){xref+=String(data.length).padStart(10,'0')+' 00000 n \n';data+=`${i+1} 0 obj\n${obj}\nendobj\n`}
 const encryption=locked?' /Encrypt 6 0 R /ID [<0123456789abcdef0123456789abcdef><0123456789abcdef0123456789abcdef>]':'';
 return data+xref+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R${encryption} >>\nstartxref\n${data.length}\n%%EOF\n`;
}
test('PDF text, encryption, graphics and HTML stay independent in one worker',async t=>{
 const {docs,batch,workers,file}=await fixture(t),b=batch();
 for(const [name,data,text,status] of [
  ['a.pdf',pdf('First'),'First','ready'],['locked.pdf',pdf('',true),'','encrypted'],
  ['scan.pdf',pdf(''),'','no-extracted-text'],['b.pdf',pdf('Last'),'Last','ready'],
  ['page.html','<script>ignore()</script><p>Été</p>','Été','ready']
 ]){
  const item=await b.importOne(await file(name,data)),content=docs.file(item.id,'text');
  assert.equal(item.status,status);assert.equal(await fs.readFile(content,'utf8'),text);
  await verifyDocument(item,path.dirname(content));
 }
 assert.equal(workers.length,1);
});

test('bad input retires the worker and failed persistence rolls back the next import',async t=>{
 const {docs,batch,workers,file}=await fixture(t),b=batch();
 const saved=await b.importOne(await file('keep.txt'));
 await assert.rejects(b.importOne(await file('bad.txt',Buffer.from([0,1]))),{code:'DOCUMENT_UNSUPPORTED'});
 assert.equal(workers[0].threadId,-1);
 const next=await file('next.txt'),persist=docs.persist;
 docs.persist=()=>{throw Object.assign(Error('disk full'),{code:'ENOSPC'})};
 await assert.rejects(b.importOne(next),{code:'ENOSPC'});
 assert.deepEqual(docs.list(),[saved]);assert.deepEqual((await fs.readdir(docs.root)).sort(),[saved.id,'library.json']);
 docs.persist=persist;await b.importOne(next);assert.equal(workers.length,2);
});

test('item and batch cancellation wait for exit and leave no pending files',async t=>{
 const {docs,batch,workers,file}=await fixture(t),all=new AbortController(),one=new AbortController(),b=batch(all.signal);
 const input=await file('one.txt'),other=await file('other.txt');
 const cancel=worker=>worker.once('online',()=>one.abort());
 process.once('worker',cancel);t.after(()=>process.off('worker',cancel));
 await assert.rejects(b.importOne(input,one.signal),{code:'ABORT_ERR'});
 assert.equal(workers[0].threadId,-1);
 const saved=await b.importOne(input,all.signal);
 const worker=workers[1],send=worker.postMessage.bind(worker);
 worker.postMessage=message=>{send(message);all.abort()};
 await Promise.all([b.importOne(other,new AbortController().signal),b.importOne(input)].map(p=>assert.rejects(p,{code:'ABORT_ERR'})));
 await b.close();assert.equal(worker.threadId,-1);
 assert.deepEqual(docs.list(),[saved]);assert.deepEqual((await fs.readdir(docs.root)).sort(),[saved.id,'library.json']);
});

test('timeout, stale replies and invalid text cannot publish or poison the next request',async t=>{
 const {docs,batch,workers,file}=await fixture(t),b=batch(),input=await file('new.txt');
 await b.importOne(await file('initial.txt'));
 workers[0].postMessage=()=>{}; // Simulate a hung extraction with a real, idle worker.
 const schedule=setTimeout;
 const timer=t.mock.method(global,'setTimeout',(fn,ms,...args)=>schedule(fn,ms===30000?1:ms,...args));
 await assert.rejects(b.importOne(input),{code:'DOCUMENT_TIMEOUT'});
 timer.mock.restore();assert.equal(workers[0].threadId,-1);
 for(const stale of [true,false]){
  await b.importOne(await file(String(stale)+'.txt'));
  const worker=workers.at(-1);
  worker.postMessage=({id})=>worker.emit('message',{id:stale?id-1:id,result:{text:stale?'old':'x'.repeat(MAX_TEXT+1),status:'ready',truncated:false}});
  await assert.rejects(b.importOne(input),{code:'DOCUMENT_EXTRACT'});
  assert.equal(worker.threadId,-1);
 }
 const item=await b.importOne(input);
 assert.equal(await fs.readFile(docs.file(item.id,'text'),'utf8'),'new.txt');
 assert.equal(docs.list().length,4);
});

test('an unexpected worker exit fails only the current document',async t=>{
 const {docs,batch,workers,file}=await fixture(t),b=batch(),next=await file('next.txt');
 await b.importOne(await file('first.txt'));
 const worker=workers[0];
 worker.postMessage=()=>worker.terminate();
 await assert.rejects(b.importOne(next),{code:'DOCUMENT_EXTRACT'});
 assert.equal(worker.threadId,-1);assert.equal(docs.list().length,1);
 await b.importOne(next);assert.equal(workers.length,2);
});
