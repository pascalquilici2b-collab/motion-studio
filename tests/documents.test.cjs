'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),fsp=fs.promises,path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),{EventEmitter}=require('node:events');
const {Documents,validateDocument,verifyDocument,MAX_FILE,MAX_TEXT,extract}=require('../documents.cjs');
const {pipeline}=require('node:stream/promises'),yazl=require('yazl');
async function fixture(t){const root=await fsp.mkdtemp(path.join(os.tmpdir(),'motion-docs-'));t.after(async()=>{assert.equal(path.dirname(await fsp.realpath(root)),await fsp.realpath(os.tmpdir()));await fsp.rm(root,{recursive:true,force:true,maxRetries:4,retryDelay:100})});return {root,docs:new Documents(path.join(root,'library'))}}
async function zip(file,entries){const z=new yazl.ZipFile();for(const [name,text] of Object.entries(entries))z.addBuffer(Buffer.from(text),name);const done=pipeline(z.outputStream,fs.createWriteStream(file));z.end();await done}
function pdf(text='',encrypted=false){
 const stream=text?`BT /F1 14 Tf 50 750 Td (${text.replace(/[\\()]/g,'\\$&')}) Tj ET`:'0.3 0.3 0.3 rg 50 50 100 100 re f';
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`];
 if(encrypted)objects.push('<< /Filter /Standard /V 1 /R 2 /O <'+'01'.repeat(32)+'> /U <'+'02'.repeat(32)+'> /P -4 >>');
 let result='%PDF-1.4\n',offsets=[0];for(let i=0;i<objects.length;i++){offsets.push(Buffer.byteLength(result));result+=`${i+1} 0 obj\n${objects[i]}\nendobj\n`}const start=Buffer.byteLength(result);
 result+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R${encrypted?' /Encrypt 6 0 R /ID [<0123456789abcdef0123456789abcdef><0123456789abcdef0123456789abcdef>]':''} >>\nstartxref\n${start}\n%%EOF\n`;
 return Buffer.from(result);
}
test('real PDF text extraction, graphics-only PDF and encrypted PDF retain truthful metadata',async t=>{
 const {root,docs}=await fixture(t);
 for(const [name,bytes,status] of [['Brief été.pdf',pdf('Motion Studio original PDF fixture'),'ready'],['scan.pdf',pdf(),'no-extracted-text'],['protected.pdf',pdf('',true),'encrypted']]){
  const file=path.join(root,name);await fsp.writeFile(file,bytes);const a=await docs.importOne(file);
  assert.equal(a.id,crypto.createHash('sha256').update(bytes).digest('hex'));assert.equal(a.name,name);assert.equal(a.status,status);assert.equal(a.readable,status==='ready');assert.equal(a.original,'original.pdf');
  const text=await fsp.readFile(docs.file(a.id,'text'),'utf8');if(status==='ready')assert.match(text,/Motion Studio original PDF fixture/);else assert.equal(text,'');
  await verifyDocument(a,path.dirname(docs.file(a.id,'text')));
 }
 assert.equal(new Documents(path.join(root,'library')).list().length,3);
});
test('plain text, unicode filenames, HTML suppression and bounded context round trip without execution',async t=>{
 const {root,docs}=await fixture(t),files=[['日本語 é.txt','Texte français 😀'],['brief.md','# Brief\nOriginal'],['données.csv','nom,valeur\nété,12'],['data.json','{"original":true}'],['page.html','<html><head><title>Hidden</title></head><body><h1>Visible &amp; sûr</h1><script>throw "EXECUTED"</script><img src="https://invalid.example/tracker"><p hidden>secret</p><p>Texte</p></body></html>'],['legacy.rtf',String.raw`{\rtf1\ansi{\fonttbl{\f0 Arial;}} Bonjour \u233? t\'e9\par Monde {\*\unknown secret}{\object executable}}`]];
 for(const [name,text] of files){const file=path.join(root,name);await fsp.writeFile(file,text);const a=await docs.importOne(file);assert.equal(a.name,name);const content=await fsp.readFile(docs.file(a.id,'text'),'utf8');assert.ok(content.length);assert.doesNotMatch(content,/EXECUTED|secret|executable|Arial|tracker/)}
 const html=docs.list().find(a=>a.format==='html');assert.match(await fsp.readFile(docs.file(html.id,'text'),'utf8'),/Visible & sûr/);
 const long=path.join(root,'long.txt');await fsp.writeFile(long,'😀'.repeat(MAX_TEXT));const a=await docs.importOne(long);assert.equal(a.truncated,true);assert.ok(a.chars<=MAX_TEXT);assert.ok(a.textBytes<=800000);
 const context=docs.context(docs.list().map(a=>a.id));assert.ok(Buffer.byteLength(JSON.stringify(context))<768*1024);assert.ok(context.reduce((n,a)=>n+a.text.length,0)<=24000);assert.ok(context.every(a=>a.text.length<=4000));assert.equal(context.find(d=>d.id===a.id).truncated,true);
 const duplicate=await Promise.all([docs.importOne(long),docs.importOne(long)]);assert.equal(duplicate[0].id,duplicate[1].id);assert.equal(docs.list().length,files.length+1);
});
test('local references find a matching document after the first twenty and share text without splitting Unicode',async t=>{
 const {root,docs}=await fixture(t),ids=[];
 for(let i=0;i<22;i++){
  const file=path.join(root,i===21?'Océan.txt':'Rapport-'+i+'.txt');
  await fsp.writeFile(file,String(i).padStart(3,'0')+'😀'.repeat(2500));
  ids.push((await docs.importOne(file)).id);
 }
 const local=docs.context(ids,'Un film sur l’océan'),legacy=docs.context(ids);
 assert.equal(local.length,20);assert.equal(local[0].id,ids.at(-1));assert.equal(legacy[0].id,ids[0]);
 assert.ok(local.every(d=>d.text.length>1000&&d.text.isWellFormed()&&d.truncated));
 assert.ok(local.reduce((n,d)=>n+d.text.length,0)<=24000);
 assert.ok(!docs.context(ids.slice(0,21),'Océan').some(d=>d.id===ids.at(-1)));
});
test('Office/ODT ZIPs extract text, spreadsheet cached values and declared slide order only',async t=>{
 const {root,docs}=await fixture(t);
 const fixtures={
  'word.docx':{'word/document.xml':'<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>Bonjour &amp; monde</w:t></w:r></w:p><w:instrText>DO NOT EXECUTE</w:instrText></w:body></w:document>','word/vbaProject.bin':'macro ignored'},
  'slides.pptx':{'ppt/slides/slide1.xml':'<p:sld xmlns:p="urn:p" xmlns:a="urn:a"><a:p><a:r><a:t>SECOND</a:t></a:r></a:p></p:sld>','ppt/slides/slide2.xml':'<p:sld xmlns:p="urn:p" xmlns:a="urn:a"><a:p><a:r><a:t>FIRST</a:t></a:r></a:p></p:sld>','ppt/_rels/presentation.xml.rels':'<Relationships><Relationship Id="a" Target="slides/slide2.xml"/><Relationship Id="b" Target="slides/slide1.xml"/></Relationships>','ppt/presentation.xml':'<p:presentation xmlns:p="urn:p" xmlns:r="urn:r"><p:sldId r:id="a"/><p:sldId r:id="b"/></p:presentation>'},
  'table.xlsx':{'xl/sharedStrings.xml':'<sst><si><t>Été</t></si></sst>','xl/worksheets/sheet1.xml':'<worksheet><sheetData><row><c t="s"><v>0</v></c><c><f>EXTERNAL()</f><v>42</v></c><c t="inlineStr"><is><t>Valeur</t></is></c></row></sheetData></worksheet>'},
  'texte.odt':{'content.xml':'<office:document xmlns:office="urn:o" xmlns:text="urn:t"><text:p>Texte <text:span>ODT</text:span></text:p><text:p>Suite</text:p></office:document>'}
 };
 for(const [name,entries] of Object.entries(fixtures)){const file=path.join(root,name);await zip(file,entries);const a=await docs.importOne(file),text=await fsp.readFile(docs.file(a.id,'text'),'utf8');assert.equal(a.readable,true);assert.doesNotMatch(text,/EXTERNAL|DO NOT EXECUTE|macro ignored/);if(name.endsWith('docx'))assert.match(text,/Bonjour & monde/);if(name.endsWith('pptx'))assert.ok(text.indexOf('FIRST')<text.indexOf('SECOND'));if(name.endsWith('xlsx'))assert.match(text,/Été\t42\tValeur/);if(name.endsWith('odt'))assert.match(text,/Texte ODT/)}
});
test('invalid inputs, DTD entities, oversized originals and symlink documents do not publish',async t=>{
 const {root,docs}=await fixture(t),file=path.join(root,'unsafe.docx');await zip(file,{'word/document.xml':'<!DOCTYPE x [<!ENTITY x SYSTEM "file:///private">]><w:p><w:t>&x;</w:t></w:p>'});await assert.rejects(docs.importOne(file),/XML/);
 const binary=path.join(root,'binary.txt');await fsp.writeFile(binary,Buffer.from([0,1,2,3]));await assert.rejects(docs.importOne(binary));
 const large=path.join(root,'large.txt');await fsp.writeFile(large,'');const fd=await fsp.open(large,'r+');await fd.truncate(MAX_FILE+1);await fd.close();await assert.rejects(docs.importOne(large),/64 Mo/);
 const controller=new AbortController();controller.abort();await assert.rejects(docs.importOne(large,controller.signal),e=>e.code==='ABORT_ERR');
 assert.equal(docs.list().length,0);assert.deepEqual((await fsp.readdir(docs.root)).filter(n=>n.startsWith('.pending')),[]);
 try{await fsp.symlink(binary,path.join(root,'link.txt'))}catch(e){if(!['EPERM','EACCES'].includes(e.code))throw e;return}await assert.rejects(docs.importOne(path.join(root,'link.txt')));
});
test('empty slides and spreadsheets never fabricate extracted text from generated headings',async t=>{
 const {root,docs}=await fixture(t);
 for(const [name,entries] of [['empty.pptx',{'ppt/slides/slide1.xml':'<p:sld xmlns:p="urn:p" xmlns:a="urn:a"><a:p/></p:sld>'}],['empty.xlsx',{'xl/worksheets/sheet1.xml':'<worksheet><sheetData><row><c/></row></sheetData></worksheet>'}]]){
  const file=path.join(root,name);await zip(file,entries);const a=await docs.importOne(file);assert.equal(a.readable,false);assert.equal(a.status,'no-extracted-text');assert.equal(a.chars,0);assert.equal(await fsp.readFile(docs.file(a.id,'text'),'utf8'),'');await verifyDocument(a,path.dirname(docs.file(a.id,'text')));
 }
});
test('archive verification rejects tampered text/hash/paths and persistence failure rolls back publication',async t=>{
 const {root,docs}=await fixture(t),file=path.join(root,'brief.txt');await fsp.writeFile(file,'Original');const a=await docs.importOne(file),dir=path.dirname(docs.file(a.id,'text'));
 assert.throws(()=>validateDocument({...a,text:'../outside'}));assert.throws(()=>validateDocument({...a,chars:MAX_TEXT+1}));assert.throws(()=>validateDocument({...a,original:'original.exe'}));
 await fsp.writeFile(docs.file(a.id,'text'),'Modified');await assert.rejects(verifyDocument(a,dir));
 const other=new Documents(path.join(root,'failing'));other.persist=()=>{throw Object.assign(Error('disk full'),{code:'ENOSPC'})};await assert.rejects(other.importOne(file),e=>e.code==='ENOSPC');assert.equal(other.assets.size,0);assert.deepEqual(await fsp.readdir(other.root),[]);
});
test('worker cancellation and timeout await termination and ignore late success messages',async()=>{
 let instance;class FakeWorker extends EventEmitter{constructor(){super();instance=this;this.stdout={resume(){}};this.stderr={resume(){}}}terminate(){return new Promise(resolve=>{this.finish=()=>{this.emit('exit',1);resolve(1)}})}}
 const controller=new AbortController();let settled=false;const task=extract('/fixture','txt',controller.signal,{WorkerClass:FakeWorker,timeout:1000}).finally(()=>settled=true);const rejection=assert.rejects(task,e=>e.code==='ABORT_ERR');controller.abort();instance.emit('message',{text:'late',status:'ready',truncated:false});await new Promise(r=>setTimeout(r,10));assert.equal(settled,false);instance.finish();await rejection;
 const timed=extract('/fixture','txt',null,{WorkerClass:FakeWorker,timeout:5}),timeoutRejection=assert.rejects(timed,e=>e.code==='DOCUMENT_TIMEOUT');await new Promise(r=>setTimeout(r,15));assert.equal(typeof instance.finish,'function');instance.finish();await timeoutRejection;
});
module.exports={pdf};
