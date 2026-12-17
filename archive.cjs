'use strict';
const fs=require('node:fs'),fsp=fs.promises,path=require('node:path'),crypto=require('node:crypto'),{pipeline}=require('node:stream/promises'),yazl=require('yazl'),yauzl=require('yauzl');
const {validate,validateMedia,validateDocuments}=require('./core.cjs'),{sha,validateAsset,verifyDerived,safeDirectory}=require('./media.cjs');
// Each of the two roles may select 1000 distinct assets of each type.
const MAX_ASSETS=2000,MAX_ENTRIES=1+MAX_ASSETS*4+MAX_ASSETS*2;
// Windows may briefly lock the destination when two shares finish together.
async function publishPack(tmp,file){
 for(let attempt=0;;attempt++){
  try{return await fsp.rename(tmp,file)}
  catch(error){
   if(process.platform!=='win32'||!['EPERM','EBUSY'].includes(error.code)||attempt>=3)throw error;
   await new Promise(resolve=>setTimeout(resolve,50*(attempt+1)));
  }
 }
}
async function pack(file,project,store,documents){
 const p=validateDocuments(validateMedia(validate(project),store),documents),media=[...new Set([...p.media,...p.contextMedia])].map(id=>store.get(id)),references=[...new Set([...p.documents,...p.compositionDocuments])].map(id=>documents.get(id)),files=[];
 for(const a of references)for(const kind of ['original','text']){const source=documents.file(a.id,kind);files.push({source,target:'documents/'+a.id+'/'+path.basename(source)})}
 for(const a of media)for(const kind of ['original','preview','audio','thumb']){if(kind==='audio'&&!a.audio||kind==='thumb'&&!a.thumbnail||kind==='preview'&&a.preview===a.audio)continue;const source=store.file(a.id,kind);if(!fs.statSync(source).isFile())throw Error('Fichier absent : '+a.name);files.push({source,target:'media/'+a.id+'/'+path.basename(source)})}
 const zip=new yazl.ZipFile(),tmp=file+'.'+crypto.randomUUID()+'.partial',output=fs.createWriteStream(tmp,{flags:'wx'});let rejectZip,created=false;output.on('open',()=>{created=true});const zipError=new Promise((_,reject)=>rejectZip=reject);zipError.catch(()=>{});zip.on('error',error=>{rejectZip(error);zip.outputStream.destroy(error);output.destroy(error)});const finished=pipeline(zip.outputStream,output);finished.catch(()=>{});
 try{zip.addBuffer(Buffer.from(JSON.stringify({format:'motion-studio',version:references.length?2:1,project:p,media,...(references.length?{documents:references}:{})},null,2)),'manifest.json');for(const item of files)zip.addFile(item.source,item.target);zip.end();await Promise.race([finished,zipError]);await publishPack(tmp,file);return {file,media:media.length}}catch(e){zip.outputStream.destroy();output.destroy();await finished.catch(()=>{});if(created)await fsp.unlink(tmp).catch(()=>{});throw e}
}
async function unpack(file,store,documents){const stage=path.resolve(store.root,'.imports',crypto.randomUUID());await fsp.mkdir(stage,{recursive:true});const cleanup=()=>{if(!stage.startsWith(path.resolve(store.root,'.imports')+path.sep))throw Error('Dossier temporaire invalide');return fsp.rm(stage,{recursive:true,force:true})};try{
 const seen=new Set();let bytes=0,count=0;await new Promise((resolve,reject)=>{yauzl.open(file,{lazyEntries:true,validateEntrySizes:true,strictFileNames:true},(error,zip)=>{if(error)return reject(error);let failed=false;const fail=e=>{if(failed)return;failed=true;zip.close();reject(e)};zip.on('error',fail);zip.on('end',resolve);zip.on('entry',entry=>{(async()=>{if(failed)return;const name=entry.fileName;if(!/^(manifest\.json|media\/[a-f0-9]{64}\/(original\.[a-z0-9]{1,8}|video\.mp4|image\.png|audio\.wav|thumb\.jpg)|documents\/[a-f0-9]{64}\/(original\.[a-z0-9]{1,8}|content\.txt))$/.test(name)||seen.has(name.toLowerCase()))throw Error('Chemin ou doublon invalide dans l’archive');if((entry.externalFileAttributes>>>16&0xf000)===0xa000)throw Error('Liens interdits dans une archive');seen.add(name.toLowerCase());bytes+=entry.uncompressedSize;if(++count>MAX_ENTRIES||name.startsWith('documents/')&&(entry.uncompressedSize>64*1024**2||name.endsWith('/content.txt')&&entry.uncompressedSize>1024**2)||bytes>100*1024**3||entry.uncompressedSize>100*1024**3||name==='manifest.json'&&entry.uncompressedSize>5000000)throw Error('Archive trop volumineuse');const dest=path.resolve(stage,...name.split('/'));if(!dest.startsWith(stage+path.sep))throw Error('Chemin interdit');await fsp.mkdir(path.dirname(dest),{recursive:true});const stream=await new Promise((ok,no)=>zip.openReadStream(entry,(e,s)=>e?no(e):ok(s)));await pipeline(stream,fs.createWriteStream(dest,{flags:'wx'}));zip.readEntry()})().catch(fail)});zip.readEntry()})});
 const manifest=JSON.parse(await fsp.readFile(path.join(stage,'manifest.json'),'utf8'));if(manifest.format!=='motion-studio'||![1,2].includes(manifest.version)||!Array.isArray(manifest.media)||manifest.media.length>MAX_ASSETS)throw Error('Archive Motion Studio invalide');const project=validate(manifest.project),map=new Map();for(const a of manifest.media){validateAsset(a);if(!/^[a-f0-9]{64}$/.test(a.id)||map.has(a.id)||!['image','video','audio'].includes(a.kind)||typeof a.name!=='string')throw Error('Média d’archive invalide');for(const key of ['original','preview','audio','thumbnail']){if(!a[key])continue;if(typeof a[key]!=='string'||path.basename(a[key])!==a[key]||!seen.has('media/'+a.id+'/'+a[key]))throw Error('Média incomplet dans l’archive')}if(!a.original||!a.preview)throw Error('Média incomplet');const original=path.join(stage,'media',a.id,a.original);if(await sha(original)!==a.id)throw Error('Empreinte du média incorrecte : '+a.name);await verifyDerived(a,path.join(stage,'media',a.id));map.set(a.id,a)}
 validateMedia(project,{get:id=>{if(!map.has(id))throw Error('Média absent de l’archive');return map.get(id)}});
 const references=manifest.version===2?manifest.documents:[];
 if(!Array.isArray(references)||references.length>MAX_ASSETS||references.length&&!documents)throw Error('Documents d’archive invalides');
 const docs=new Map();
 for(const a of references){
  require('./documents.cjs').validateDocument(a);if(docs.has(a.id)||!seen.has('documents/'+a.id+'/'+a.original)||!seen.has('documents/'+a.id+'/'+a.text))throw Error('Document incomplet ou dupliqué');
  await require('./documents.cjs').verifyDocument(a,path.join(stage,'documents',a.id));docs.set(a.id,a);
 }
 validateDocuments(project,{get:id=>{if(!docs.has(id))throw Error('Document absent de l’archive');return docs.get(id)}});

 // Publish a whole verified directory, and repair missing local derivatives.
 for(const a of map.values()){
  const dest=safeDirectory(store.root,a.id);let healthy=store.assets.has(a.id);if(healthy){try{for(const kind of ['original','preview',...(a.audio?['audio']:[]),...(a.thumbnail?['thumb']:[])])if(!fs.statSync(store.file(a.id,kind)).isFile())healthy=false}catch{healthy=false}}if(healthy)continue;
  const incoming=path.join(stage,'media',a.id);await fsp.writeFile(path.join(incoming,'metadata.json'),JSON.stringify(a,null,2));let previous=null;if(fs.existsSync(dest)){safeDirectory(store.root,a.id);previous=path.join(store.root,'.previous-'+crypto.randomUUID());await fsp.rename(dest,previous)}try{await fsp.rename(incoming,dest)}catch(error){if(previous)await fsp.rename(previous,dest);throw error}store.assets.set(a.id,a);if(previous&&previous.startsWith(path.resolve(store.root)+path.sep)&&!fs.lstatSync(previous).isSymbolicLink())await fsp.rm(previous,{recursive:true,force:true,maxRetries:3,retryDelay:100});
 }store.persist();
 // Keep replaced directories until the document registry is durably published.
 const beforeDocuments=documents?new Map(documents.assets):null,publishedDocuments=[];
 try{
  for(const a of docs.values()){
   const dest=safeDirectory(documents.root,a.id);let healthy=documents.assets.has(a.id);
   if(healthy)try{await require('./documents.cjs').verifyDocument(documents.get(a.id),dest);}catch{healthy=false;}
   if(healthy)continue;
   const incoming=path.join(stage,'documents',a.id);await fsp.writeFile(path.join(incoming,'metadata.json'),JSON.stringify(a,null,2));let previous=null;
   if(fs.existsSync(dest)){safeDirectory(documents.root,a.id);previous=path.join(documents.root,'.previous-'+crypto.randomUUID());await fsp.rename(dest,previous);}
   try{await fsp.rename(incoming,dest);}catch(e){if(previous)await fsp.rename(previous,dest);throw e;}
   publishedDocuments.push({dest,incoming,previous});documents.assets.set(a.id,a);
  }
  if(docs.size)documents.persist();
 }catch(error){
  const recoveryErrors=[];
  try{
   for(const item of publishedDocuments.reverse())try{
    await fsp.rename(item.dest,item.incoming);if(item.previous)await fsp.rename(item.previous,item.dest);
   }catch(recoveryError){recoveryErrors.push(recoveryError);}
  }finally{
   if(documents){documents.assets.clear();for(const [id,a] of beforeDocuments)documents.assets.set(id,a);}
  }
  if(recoveryErrors.length){error.recoveryErrors=recoveryErrors;error.message+=' Restauration incomplète : les copies de récupération ont été conservées.';}
  throw error;
 }
 for(const {previous} of publishedDocuments)if(previous&&previous.startsWith(path.resolve(documents.root)+path.sep)&&!fs.lstatSync(previous).isSymbolicLink())await fsp.rm(previous,{recursive:true,force:true,maxRetries:3,retryDelay:100});
 await cleanup();return project;
 }catch(e){await cleanup().catch(()=>{});throw e}}
module.exports={pack,unpack};
