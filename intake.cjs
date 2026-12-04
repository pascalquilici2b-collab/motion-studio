'use strict';
const fs=require('node:fs'),fsp=fs.promises,path=require('node:path'),crypto=require('node:crypto');
const {extensions:mediaExtensions}=require('./media.cjs');
const {formatOf,MAX_FILE,problem,aborted,zipName,zipIssue,openZip,readEntry}=require('./documents.cjs');
const LIMITS=Object.freeze({entries:10000,files:2000,folderDepth:16,zipDepth:3,zipFile:512*1024**2,expanded:2*1024**3,ignored:500,errors:100});
const unrelatedDirectories=new Set(['.git','node_modules','.venv','venv','__pycache__','__macosx','.claude','.codex','.idea','.vscode']);
const unrelatedFiles=new Set(['desktop.ini','thumbs.db','package.json','package-lock.json','yarn.lock','pnpm-lock.yaml','credentials.json','auth.json','secrets.json']);
function unrelated(file){
 const parts=file.split(/[\\/]/).filter(Boolean),last=parts.at(-1)?.toLowerCase();
 return parts.some(part=>part.startsWith('.')||unrelatedDirectories.has(part.toLowerCase()))||unrelatedFiles.has(last)||/^tsconfig[^/\\]*\.json$/i.test(last||'');
}
function nameOf(file){return String(file).replace(/[\x00-\x1f\x7f]/g,' ').slice(-1024)}
function kindOf(file){const ext=path.extname(file).slice(1).toLowerCase();return ext==='zip'?'zip':formatOf(file)?'document':mediaExtensions.includes(ext)?'media':null}
function inside(root,file){const rel=path.relative(root,file);return rel&&!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel)}
class Intake{
 constructor(root,store,documents,notify=()=>{}){this.root=path.resolve(root,'.intake');this.store=store;this.documents=documents;this.notify=notify;this.job=null;this.promise=null;this.controller=null}
 cancel(){this.controller?.abort()}
 emit(){try{this.notify({type:'intake',job:structuredClone(this.job)})}catch{}}
 ignore(name,reason){this.job.skipped++;if(this.job.ignored.length<LIMITS.ignored)this.job.ignored.push({name:nameOf(name),reason})}
 fatal(error){
  if(['ENOSPC','EDQUOT','EIO','EROFS','EMFILE','ENFILE','ENOMEM'].includes(error.code))return true;
  if(['EACCES','EPERM','ENOTDIR','EEXIST'].includes(error.code)&&error.path){const file=path.resolve(error.path);return [this.root,this.store.root,this.documents.root].some(root=>root&&(file===path.resolve(root)||inside(path.resolve(root),file)))}
  return false;
 }
 recordError(name,error){if(this.job.errors.length<LIMITS.errors)this.job.errors.push({name:nameOf(name),error:String(error.message||error).slice(0,1200),code:typeof error.code==='string'?error.code.slice(0,60):'IMPORT_ERROR'})}
 import(paths,{destination}={}){
  if(this.job?.state==='running'||this.store.job?.state==='running')throw problem('IMPORT_BUSY','Un import est déjà en cours');
  if(!Array.isArray(paths)||!paths.length||paths.length>100||paths.some(p=>typeof p!=='string'||p.length>32768||!path.isAbsolute(p)))throw problem('IMPORT_INVALID','Sélection de fichiers invalide');
  if(destination!==undefined&&!['context','composition'].includes(destination))throw problem('IMPORT_INVALID','Destination d’import invalide');
  this.controller=new AbortController();const signal=this.controller.signal;
  this.job={id:crypto.randomUUID(),state:'running',progress:0,current:'',completed:[],documents:[],skipped:0,ignored:[],errors:[],total:0,...(destination?{destination}:{})};this.emit();
  this.promise=this.work(paths,signal);return this.job;
 }
 async work(paths,signal){
  const queue=[],seen=new Set();let nodes=0,expanded=0,stage=null,failure=null;
  const count=()=>{if(++nodes>LIMITS.entries)throw problem('INTAKE_LIMIT','Limite de fichiers atteinte')};
  const enqueue=(file,name)=>{if(queue.length>=LIMITS.files){this.ignore(name,'file-count-limit');return}queue.push({file,name,kind:kindOf(file)})};
  const scanZip=async(file,name,depth)=>{
   aborted(signal);if(depth>LIMITS.zipDepth){this.ignore(name,'nested-archive-limit');return}
   if((await fsp.stat(file)).size>LIMITS.zipFile){this.ignore(name,'archive-size-limit');return}
   let zip;
   try{
    const opened=await openZip(file,{signal,maxEntries:Math.max(1,LIMITS.entries-nodes)});zip=opened.zip;const names=new Set();
    for(const entry of opened.entries){
     aborted(signal);count();const entryName=zipName(entry),label=entryName?name+'/'+entryName:name;
     const issue=zipIssue(entry,LIMITS.zipFile);if(issue){this.ignore(label,issue);continue}
     if(unrelated(entryName)){this.ignore(label,'unrelated-file');continue}
     const key=entryName.normalize('NFC').toLowerCase();if(names.has(key)){this.ignore(label,'duplicate-entry');continue}names.add(key);
     if(entryName.endsWith('/'))continue;
     const kind=kindOf(entryName);if(!kind){this.ignore(label,'unsupported-format');continue}
     if(kind==='document'&&entry.uncompressedSize>MAX_FILE){this.ignore(label,'document-size-limit');continue}
     if(queue.length>=LIMITS.files){this.ignore(label,'file-count-limit');continue}
     if(expanded+entry.uncompressedSize>LIMITS.expanded){this.ignore(label,'expanded-size-limit');continue}
     expanded+=entry.uncompressedSize;
     const dir=path.join(stage,crypto.randomUUID());await fsp.mkdir(dir);
     const target=path.join(dir,path.posix.basename(entryName));
     try{
      await readEntry(zip,entry,target,{signal,maxBytes:Math.min(LIMITS.zipFile,LIMITS.expanded)});aborted(signal);
      if(kind==='zip')await scanZip(target,label,depth+1);else enqueue(target,path.posix.basename(entryName));
     }catch(e){if(signal.aborted||this.fatal(e))throw e;this.ignore(label,'unreadable-entry')}
    }
   }catch(e){if(signal.aborted||this.fatal(e)||e.code==='INTAKE_LIMIT')throw e;this.ignore(name,e.code==='ZIP_LIMIT'?'archive-entry-limit':'unreadable-archive')}
   finally{zip?.close()}
  };
  const scan=async(file,depth=0)=>{
   aborted(signal);count();const label=path.basename(file);this.job.current=nameOf(label);
   if(unrelated(file)){this.ignore(label,'unrelated-file');return}
   if(depth>LIMITS.folderDepth){this.ignore(label,'folder-depth-limit');return}
   let stat;
   try{stat=await fsp.lstat(file)}catch(e){if(this.fatal(e))throw e;this.ignore(label,'unreadable-path');return}
   if(stat.isSymbolicLink()||!stat.isDirectory()&&!stat.isFile()){this.ignore(label,'symbolic-link-or-special-file');return}
   const real=await fsp.realpath(file),key=process.platform==='win32'?real.toLowerCase():real;if(seen.has(key)){this.ignore(label,'duplicate-path');return}seen.add(key);
   // Never re-import the libraries or this job's own staging through a selected parent.
   if([this.root,this.store.root,this.documents.root].some(root=>root&&(real===path.resolve(root)||inside(path.resolve(root),real)))){this.ignore(label,'library-directory');return}
   if(stat.isDirectory()){
    let dir;try{dir=await fsp.opendir(file);for await(const item of dir)await scan(path.join(file,item.name),depth+1)}catch(e){if(signal.aborted||this.fatal(e)||e.code==='INTAKE_LIMIT')throw e;this.ignore(label,'unreadable-directory')}
    return;
   }
   const kind=kindOf(file);if(!kind){this.ignore(label,'unsupported-format');return}
   if(kind==='document'&&stat.size>MAX_FILE){this.ignore(label,'document-size-limit');return}
   if(kind==='zip')await scanZip(file,label,1);else enqueue(file,label);
  };
  try{
   aborted(signal);await fsp.mkdir(this.root,{recursive:true});if((await fsp.lstat(this.root)).isSymbolicLink())throw problem('INTAKE_STORAGE','Dossier d’import non autorisé');
   stage=path.join(this.root,crypto.randomUUID());await fsp.mkdir(stage);
   try{for(const file of paths){await scan(file);this.emit()}}catch(e){if(e.code==='INTAKE_LIMIT')this.ignore(this.job.current,'entry-count-limit');else throw e}
   this.job.total=queue.length;this.emit();
   for(let i=0;i<queue.length;i++){
    aborted(signal);const item=queue[i];this.job.current=nameOf(item.name);this.emit();
    try{
     const asset=item.kind==='document'?await this.documents.importOne(item.file,signal,item.name):await this.store.importOne(item.file,signal,value=>{if(Number.isFinite(value)){this.job.progress=Math.min(99,Math.floor((i+Math.max(0,Math.min(1,value)))/queue.length*100));this.emit()}});
     const ids=item.kind==='document'?this.job.documents:this.job.completed;if(!ids.includes(asset.id))ids.push(asset.id);
    }catch(e){
     if(signal.aborted||this.fatal(e))throw e;
     if(/^DOCUMENT_(UNSUPPORTED|LIMIT|EXTRACT|TIMEOUT|CHANGED)$/.test(e.code||'')||['ENOENT','EACCES'].includes(e.code))this.ignore(item.name,e.code==='DOCUMENT_TIMEOUT'?'extraction-timeout':'unreadable-file');else this.recordError(item.name,e);
    }
    this.job.progress=Math.min(99,Math.floor((i+1)/queue.length*100));this.emit();
   }
  }catch(e){failure=e;if(!signal.aborted)this.recordError(this.job.current||'Import',e)}
  finally{
   if(stage){try{
    if(path.dirname(stage)!==this.root||!inside(await fsp.realpath(this.root),await fsp.realpath(stage))||(await fsp.lstat(stage)).isSymbolicLink())throw problem('INTAKE_STORAGE','Nettoyage du dossier temporaire refusé');
    await fsp.rm(stage,{recursive:true,force:true});
   }catch(e){failure=e;this.recordError('Import',e)}}
  }
  this.job.state=signal.aborted?'cancelled':failure?'error':this.job.errors.length?'partial':'done';
  if(this.job.state==='done'||this.job.state==='partial')this.job.progress=100;
  this.job.current='';this.emit();return this.job;
 }
}
module.exports={Intake,LIMITS,kindOf};
