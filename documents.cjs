'use strict';
const fs=require('node:fs'),fsp=fs.promises,path=require('node:path'),crypto=require('node:crypto');
const {Worker}=require('node:worker_threads'),{Transform}=require('node:stream'),{pipeline}=require('node:stream/promises');
const MAX_FILE=64*1024**2,MAX_TEXT=200000,MAX_TEXT_BYTES=MAX_TEXT*4,MAX_DOCUMENTS=2000;
const EXTRACTION_TIMEOUT=30000,FILES_PER_WORKER=32;
const extensions=['pdf','docx','pptx','xlsx','odt','txt','md','csv','json','html','htm','rtf'];
const idPattern=/^[a-f0-9]{64}$/;
function problem(code,message){return Object.assign(new Error(message),{code})}
function aborted(signal){if(signal?.aborted)throw problem('ABORT_ERR','Import annulé')}
function formatOf(file){const ext=path.extname(file).slice(1).toLowerCase();return extensions.includes(ext)?(ext==='htm'?'html':ext):null}
function cleanName(value){return String(value).replace(/[\x00-\x1f\x7f]/g,' ').slice(0,1024)||'Document'}
function within(root,file){const relative=path.relative(root,file);return relative!==''&&!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative)}
function safeDirectory(root,id){
 if(!idPattern.test(id))throw problem('DOCUMENT_INVALID','Identifiant de document invalide');
 const dir=path.resolve(root,id);
 if(fs.existsSync(dir)){if(fs.lstatSync(dir).isSymbolicLink()||!fs.statSync(dir).isDirectory()||!within(fs.realpathSync(root),fs.realpathSync(dir)))throw problem('DOCUMENT_INVALID','Dossier de document non autorisé')}
 return dir;
}
function safeFile(dir,name){
 if(fs.lstatSync(dir).isSymbolicLink()||!fs.statSync(dir).isDirectory())throw problem('DOCUMENT_INVALID','Dossier de document non autorisé');
 const file=path.join(dir,name),stat=fs.lstatSync(file);
 if(stat.isSymbolicLink()||!stat.isFile()||!within(fs.realpathSync(dir),fs.realpathSync(file)))throw problem('DOCUMENT_INVALID','Fichier de document non autorisé');
 return file;
}
function validateDocument(a){
 if(!a||typeof a!=='object'||!idPattern.test(a.id)||typeof a.name!=='string'||!a.name.length||a.name.length>1024||/[\x00-\x1f\x7f]/.test(a.name))throw problem('DOCUMENT_INVALID','Métadonnées de document invalides');
 if(typeof a.original!=='string'||!/^original\.[a-z0-9]{1,8}$/.test(a.original)||!formatOf(a.original)||a.format!==formatOf(a.original)||a.text!=='content.txt')throw problem('DOCUMENT_INVALID','Fichiers de document invalides');
 if(!Number.isSafeInteger(a.bytes)||a.bytes<0||a.bytes>MAX_FILE||!Number.isSafeInteger(a.chars)||a.chars<0||a.chars>MAX_TEXT||!Number.isSafeInteger(a.textBytes)||a.textBytes<0||a.textBytes>MAX_TEXT_BYTES||!idPattern.test(a.textSha256)||typeof a.truncated!=='boolean'||typeof a.readable!=='boolean'||!['ready','no-extracted-text','encrypted'].includes(a.status)||a.readable!==(a.status==='ready')||a.readable!==(a.chars>0)||typeof a.createdAt!=='string'||a.createdAt.length>40||!Number.isFinite(Date.parse(a.createdAt))||a.extractionVersion!==1)throw problem('DOCUMENT_INVALID','Texte de document invalide');
 return {id:a.id,name:a.name,format:a.format,bytes:a.bytes,original:a.original,text:a.text,chars:a.chars,textBytes:a.textBytes,textSha256:a.textSha256,truncated:a.truncated,readable:a.readable,status:a.status,createdAt:a.createdAt,extractionVersion:1};
}
async function hashFile(file,signal,limit=MAX_FILE){
 aborted(signal);const hash=crypto.createHash('sha256');let bytes=0;
 const stream=fs.createReadStream(file,{highWaterMark:1024**2}),abort=()=>stream.destroy(problem('ABORT_ERR','Import annulé'));
 signal?.addEventListener('abort',abort,{once:true});
 try{for await(const chunk of stream){aborted(signal);bytes+=chunk.length;if(bytes>limit)throw problem('DOCUMENT_LIMIT','Document trop volumineux');hash.update(chunk)}return {hash:hash.digest('hex'),bytes}}finally{signal?.removeEventListener('abort',abort);stream.destroy()}
}
async function verifyDocument(value,dir,signal){
 aborted(signal);
 const a=validateDocument(value),original=safeFile(dir,a.original),textFile=safeFile(dir,a.text);
 const originalStat=await fsp.stat(original),textStat=await fsp.stat(textFile);
 if(originalStat.size!==a.bytes||textStat.size!==a.textBytes||textStat.size>MAX_TEXT_BYTES)throw problem('DOCUMENT_INVALID','Taille de document incorrecte');
 const checked=await hashFile(original,signal);if(checked.hash!==a.id||checked.bytes!==a.bytes)throw problem('DOCUMENT_INVALID','Empreinte du document incorrecte');
 aborted(signal);const bytes=await fsp.readFile(textFile,{signal:signal??undefined});aborted(signal);let text;
 try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes)}catch{throw problem('DOCUMENT_INVALID','Encodage du texte invalide')}
 if(bytes.length!==a.textBytes||text.length!==a.chars||text.length>MAX_TEXT||crypto.createHash('sha256').update(bytes).digest('hex')!==a.textSha256||a.readable!==Boolean(text.trim()))throw problem('DOCUMENT_INVALID','Texte du document incorrect');
 return a;
}
// ZIPs are never unpacked to their own entry paths. Decode names ourselves so a bad
// entry can be ignored without discarding its valid neighbours in a batch archive.
function zipName(entry){
 const yauzl=require('yauzl'),name=yauzl.getFileNameLowLevel(entry.generalPurposeBitFlag,entry.fileNameRaw,entry.extraFields,true);
 if(!name||name.length>2048||/[\\:\x00-\x1f\x7f<>"|?*]/.test(name)||name.startsWith('/')||name.split('/').some(p=>p==='.'||p==='..'||p.endsWith(' ')||p.endsWith('.')||/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(p)))return null;
 return name;
}
async function openZip(file,{signal,maxEntries=10000}={}){
 aborted(signal);const yauzl=require('yauzl');
 const zip=await new Promise((resolve,reject)=>yauzl.open(file,{lazyEntries:true,autoClose:false,decodeStrings:false,validateEntrySizes:true,strictFileNames:true},(e,z)=>e?reject(e):resolve(z)));
 const entries=[];
 try{
  await new Promise((resolve,reject)=>{
   const abort=()=>{zip.close();reject(problem('ABORT_ERR','Import annulé'))};
   const cleanup=()=>{signal?.removeEventListener('abort',abort);zip.removeListener('entry',entry);zip.removeListener('error',fail);zip.removeListener('end',end)};
   const fail=e=>{cleanup();reject(e)},end=()=>{cleanup();resolve()};
   const entry=e=>{if(entries.length>=maxEntries){fail(problem('ZIP_LIMIT','Trop d’entrées dans l’archive'));return}entries.push(e);zip.readEntry()};
   zip.on('error',fail);zip.on('end',end);zip.on('entry',entry);signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();else zip.readEntry();
  });
  // Keep late read errors handled while the caller owns the archive.
  zip.on('error',()=>{});return {zip,entries};
 }catch(e){zip.close();throw e}
}
function zipIssue(entry,maxFile,maxRatio=200){
 if(!zipName(entry))return 'unsafe-path';
 const type=entry.externalFileAttributes>>>16&0xf000;
 if(type&&type!==0x8000&&type!==0x4000)return 'symbolic-link';
 if(entry.generalPurposeBitFlag&1)return 'encrypted';
 if(![0,8].includes(entry.compressionMethod))return 'unsupported-compression';
 if(!Number.isSafeInteger(entry.uncompressedSize)||entry.uncompressedSize<0||entry.uncompressedSize>maxFile||entry.uncompressedSize>1024**2&&entry.uncompressedSize/Math.max(1,entry.compressedSize)>maxRatio)return 'size-limit';
 return null;
}
async function readEntry(zip,entry,target,{signal,maxBytes=MAX_FILE}={}){
 aborted(signal);const stream=await new Promise((resolve,reject)=>zip.openReadStream(entry,(e,s)=>e?reject(e):resolve(s)));
 const zlib=require('node:zlib');let count=0,crc=0;
 const guard=new Transform({transform(chunk,encoding,callback){count+=chunk.length;if(count>maxBytes||count>entry.uncompressedSize)return callback(problem('ZIP_LIMIT','Entrée ZIP trop volumineuse'));crc=zlib.crc32(chunk,crc);callback(null,chunk)},flush(callback){callback(count!==entry.uncompressedSize||crc!==entry.crc32?problem('ZIP_INVALID','Entrée ZIP corrompue'):null)}});
 if(target){await pipeline(stream,guard,fs.createWriteStream(target,{flags:'wx'}),{signal});return count}
 const chunks=[];const sink=new Transform({transform(chunk,encoding,callback){chunks.push(chunk);callback()}});
 await pipeline(stream,guard,sink,{signal});return Buffer.concat(chunks,count);
}
function startWorker(workerData,WorkerClass=Worker){
 const worker=new WorkerClass(path.join(__dirname,'document-worker.cjs'),{workerData,resourceLimits:{maxOldGenerationSizeMb:256,stackSizeMb:4},stdout:true,stderr:true});
 worker.stdout?.resume();worker.stderr?.resume();return worker;
}
function resultError(r){
 if(r?.error)return problem(r.code||'DOCUMENT_EXTRACT',String(r.error).slice(0,500));
 if(!r||typeof r.text!=='string'||r.text.length>MAX_TEXT||typeof r.truncated!=='boolean'||!['ready','no-extracted-text','encrypted'].includes(r.status))return problem('DOCUMENT_EXTRACT','Résultat d’extraction invalide');
}
function extractionTimeout(){return problem('DOCUMENT_TIMEOUT','Extraction interrompue après 30 secondes')}
function extract(file,format,signal,{timeout=EXTRACTION_TIMEOUT,WorkerClass=Worker}={}){
 aborted(signal);
 return new Promise((resolve,reject)=>{
  const worker=startWorker({file,format,maxText:MAX_TEXT,maxFile:MAX_FILE},WorkerClass);
  let result,error,stopping=false,settled=false;
  const finish=()=>{if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);if(error)reject(error);else if(!result)reject(problem('DOCUMENT_EXTRACT','Extraction interrompue'));else resolve(result)};
  const stop=e=>{if(stopping||settled)return;stopping=true;error=e;worker.terminate().then(finish,e=>{error=e;finish()})};
  const abort=()=>stop(problem('ABORT_ERR','Import annulé'));
  const timer=setTimeout(()=>stop(extractionTimeout()),timeout);
  signal?.addEventListener('abort',abort,{once:true});
  worker.on('message',r=>{if(stopping)return;const issue=resultError(r);if(r?.error)error=issue;else if(issue)stop(issue);else result=r});
  worker.once('error',e=>{if(!stopping)error=e});worker.once('exit',code=>{if(code&&!error)error=problem('DOCUMENT_EXTRACT','Extraction interrompue');finish()});
  if(signal?.aborted)abort();
 });
}
// The library queue allows only one outstanding request, including across batches.
function batchExtractor(){
 let worker,count,rejectCurrent;
 async function stop(){
  const current=worker;worker=null;
  if(current)await current.terminate();
 }
 async function run(file,format,signal){
  aborted(signal);
  if(!worker){
   const current=worker=startWorker({batch:true});count=0;
   current.once('error',e=>rejectCurrent?.(e));
   current.once('exit',()=>{
    if(worker===current){worker=null;rejectCurrent?.(problem('DOCUMENT_EXTRACT','Extraction interrompue'))}
   });
  }
  const id=++count,abort=()=>rejectCurrent(problem('ABORT_ERR','Import annulé'));
  let timer;
  try{
   const reply=await new Promise((resolve,reject)=>{
    rejectCurrent=reject;timer=setTimeout(()=>reject(extractionTimeout()),EXTRACTION_TIMEOUT);
    signal.addEventListener('abort',abort,{once:true});
    worker.once('message',resolve);
    if(signal.aborted)abort();else worker.postMessage({id,file,format});
   });
   if(reply?.id!==id)throw problem('DOCUMENT_EXTRACT','Réponse d’extraction inattendue');
   const issue=resultError(reply.result);if(issue)throw issue;
   if(count>=FILES_PER_WORKER)await stop();
   return reply.result;
  }catch(e){await stop();throw e}
  finally{clearTimeout(timer);signal.removeEventListener('abort',abort);rejectCurrent=null}
 }
 return {run,stop};
}
async function removeOwned(root,dir){
 if(path.dirname(dir)!==root||!/^\.(pending|previous)-[a-f0-9-]+$/.test(path.basename(dir)))throw problem('DOCUMENT_INVALID','Nettoyage non autorisé');
 try{const s=await fsp.lstat(dir);if(s.isSymbolicLink()||!s.isDirectory())throw problem('DOCUMENT_INVALID','Dossier temporaire remplacé');await fsp.rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100})}catch(e){if(e.code!=='ENOENT')throw e}
}
class Documents{
 constructor(root){
  this.root=path.resolve(root,'references');fs.mkdirSync(this.root,{recursive:true});if(fs.lstatSync(this.root).isSymbolicLink())throw problem('DOCUMENT_INVALID','Bibliothèque de références non autorisée');
  this.index=path.join(this.root,'library.json');this.assets=new Map();this.tail=Promise.resolve();
  try{const s=fs.lstatSync(this.index);if(s.isSymbolicLink()||s.size>5*1024**2)throw problem('DOCUMENT_INVALID','Registre de références invalide');const list=JSON.parse(fs.readFileSync(this.index,'utf8'));if(!Array.isArray(list)||list.length>MAX_DOCUMENTS)throw problem('DOCUMENT_INVALID','Registre de références invalide');for(const item of list){const a=validateDocument(item);if(this.assets.has(a.id))throw problem('DOCUMENT_INVALID','Référence en double');this.assets.set(a.id,a)}}catch(e){if(e.code!=='ENOENT')throw e}
 }
 get(id){const a=this.assets.get(id);if(!a)throw problem('DOCUMENT_MISSING','Référence introuvable');return validateDocument(a)}
 list(){return [...this.assets.keys()].map(id=>this.get(id))}
 file(id,kind='original'){if(!['original','text'].includes(kind))throw problem('DOCUMENT_INVALID','Fichier de référence indisponible');const a=this.get(id);return safeFile(safeDirectory(this.root,id),a[kind])}
 context(ids,localBrief){
  if(!Array.isArray(ids)||ids.length>MAX_DOCUMENTS||ids.some(id=>typeof id!=='string'||!idPattern.test(id)))throw problem('DOCUMENT_INVALID','Sélection de références invalide');
  const local=typeof localBrief==='string',unique=[...new Set(ids)];
  const selected=local?require('./local-context.cjs').ranked(unique.map(id=>this.get(id)),localBrief)
   .sort((a,b)=>Number(b.readable)-Number(a.readable)).slice(0,20):unique.slice(0,20).map(id=>this.get(id));
  let remaining=24000,readable=selected.filter(a=>a.readable).length;const result=[];
  for(const a of selected){
   const file=this.file(a.id,'text');
   if(fs.statSync(file).size>MAX_TEXT_BYTES)throw problem('DOCUMENT_INVALID','Texte de référence trop volumineux');
   const text=fs.readFileSync(file,'utf8'),share=local&&readable?Math.floor(remaining/readable):remaining;
   const snippet=text.slice(0,Math.min(4000,share)).replace(/[\uD800-\uDBFF]$/,'');
   remaining-=snippet.length;if(a.readable)readable--;
   result.push({id:a.id,name:a.name,format:a.format,readable:a.readable,status:a.status,text:snippet,truncated:a.truncated||snippet.length<text.length});
  }
  return result;
 }
 persist(){
  if(this.assets.size>MAX_DOCUMENTS)throw problem('DOCUMENT_LIBRARY_FULL','Bibliothèque de références pleine');
  const data=JSON.stringify(this.list(),null,2);if(Buffer.byteLength(data)>5*1024**2)throw problem('DOCUMENT_LIBRARY_FULL','Registre de références trop volumineux');
  const tmp=this.index+'.'+crypto.randomUUID()+'.tmp';try{fs.writeFileSync(tmp,data,{flag:'wx'});fs.renameSync(tmp,this.index)}finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp)}
 }
 importOne(input,signal,displayName,extractor=extract){
  const task=this.tail.then(()=>this._import(input,signal,displayName,extractor));this.tail=task.catch(()=>{});return task;
 }
 createBatch(signal){
  const controller=new AbortController(),extractor=batchExtractor();
  let last=Promise.resolve(),closing;
  const close=()=>{
   if(!closing){
    signal?.removeEventListener('abort',close);
    closing=last.then(extractor.stop);
    controller.abort();
   }
   return closing;
  };
  if(signal?.aborted)close();else signal?.addEventListener('abort',close,{once:true});
  const importOne=(input,itemSignal,displayName)=>{
   if(closing)return Promise.reject(problem('ABORT_ERR','Import annulé'));
   const effective=itemSignal&&itemSignal!==signal?AbortSignal.any([controller.signal,itemSignal]):controller.signal;
   const task=this.importOne(input,effective,displayName,extractor.run);
   last=task.catch(()=>{});return task;
  };
  return {importOne,close};
 }
 async _import(input,signal,displayName,extractor){
  aborted(signal);if(typeof input!=='string'||!path.isAbsolute(input))throw problem('DOCUMENT_INVALID','Chemin de document invalide');
  const format=formatOf(input);if(!format)throw problem('DOCUMENT_UNSUPPORTED','Format de référence non pris en charge');
  const stat=await fsp.lstat(input);if(stat.isSymbolicLink()||!stat.isFile())throw problem('DOCUMENT_UNSUPPORTED','Lien ou fichier spécial ignoré');if(stat.size>MAX_FILE)throw problem('DOCUMENT_LIMIT','Référence supérieure à 64 Mo');
  const stage=path.join(this.root,'.pending-'+crypto.randomUUID());await fsp.mkdir(stage);let published=false,previous=null,destination;
  try{
   const original='original.'+path.extname(input).slice(1).toLowerCase(),copy=path.join(stage,original);let bytes=0;const digest=crypto.createHash('sha256');
   const guard=new Transform({transform(chunk,encoding,cb){bytes+=chunk.length;if(bytes>MAX_FILE)return cb(problem('DOCUMENT_LIMIT','Référence supérieure à 64 Mo'));digest.update(chunk);cb(null,chunk)}});
   aborted(signal);
   await pipeline(fs.createReadStream(input,{highWaterMark:1024**2}),guard,fs.createWriteStream(copy,{flags:'wx'}),{signal});aborted(signal);
   const after=await fsp.lstat(input);if(after.isSymbolicLink()||bytes!==stat.size||after.size!==stat.size||after.mtimeMs!==stat.mtimeMs||after.ino!==stat.ino)throw problem('DOCUMENT_CHANGED','Le document a changé pendant l’import');
   const id=digest.digest('hex');destination=safeDirectory(this.root,id);
   if(this.assets.has(id)){try{await verifyDocument(this.get(id),destination,signal);return this.get(id)}catch(e){if(signal?.aborted)throw e;if(['EACCES','EPERM','EIO'].includes(e.code))throw e}}
   if(this.assets.size>=MAX_DOCUMENTS&&!this.assets.has(id))throw problem('DOCUMENT_LIBRARY_FULL','Bibliothèque de références pleine');
   const result=await extractor(copy,format,signal),text=result.text.trim(),buffer=Buffer.from(text,'utf8');aborted(signal);
   const a=validateDocument({id,name:cleanName(displayName||path.basename(input)),format,bytes,original,text:'content.txt',chars:text.length,textBytes:buffer.length,textSha256:crypto.createHash('sha256').update(buffer).digest('hex'),truncated:result.truncated,readable:!!text,status:text?'ready':result.status==='encrypted'?'encrypted':'no-extracted-text',createdAt:new Date().toISOString(),extractionVersion:1});
   await fsp.writeFile(path.join(stage,a.text),buffer,{flag:'wx'});await fsp.writeFile(path.join(stage,'metadata.json'),JSON.stringify(a,null,2),{flag:'wx'});aborted(signal);
   if(fs.existsSync(destination)){safeDirectory(this.root,id);previous=path.join(this.root,'.previous-'+crypto.randomUUID());await fsp.rename(destination,previous)}
   const old=this.assets.get(id);
   try{
    aborted(signal);
    await fsp.rename(stage,destination);published=true;
    aborted(signal);
    this.assets.set(id,a);this.persist();
   }catch(e){
    if(old)this.assets.set(id,old);else this.assets.delete(id);
    if(published){await fsp.rename(destination,stage);published=false}
    if(previous)await fsp.rename(previous,destination);
    throw e;
   }
   if(previous){await removeOwned(this.root,previous);previous=null}return this.get(id);
  }finally{if(!published)await removeOwned(this.root,stage)}
 }
}
module.exports={Documents,validateDocument,verifyDocument,extensions,formatOf,MAX_FILE,MAX_TEXT,MAX_TEXT_BYTES,problem,aborted,zipName,zipIssue,openZip,readEntry,extract};
