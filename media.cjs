'use strict';
const fs=require('node:fs'),fsp=fs.promises,path=require('node:path'),crypto=require('node:crypto'),{spawn}=require('node:child_process'),{Worker}=require('node:worker_threads');
const {pipeline}=require('node:stream/promises');
const os=require('node:os');
const videoExtensions=['mp4','mov','m4v','mkv','webm','avi','mts','m2ts','ts','mpeg','mpg','wmv','flv','3gp','mxf','ogv'];
const imageExtensions=['png','jpg','jpeg','webp','gif','bmp','tif','tiff','heic','heif','avif'];
const audioExtensions=['wav','wave','mp3','m4a','aac','aiff','aif','flac','ogg','opus','wma'];
const extensions=[...videoExtensions,...imageExtensions,...audioExtensions];
const FF=()=>require('ffmpeg-static').replace('app.asar','app.asar.unpacked');
const FP=()=>path.join(path.dirname(require.resolve('@ffprobe-installer/win32-x64/package.json')),'ffprobe.exe').replace('app.asar','app.asar.unpacked');
function cancelled(){return Object.assign(Error('Opération annulée'),{code:'ABORT_ERR'})}
function checkCancelled(signal){if(signal?.aborted)throw cancelled()}
function run(binary,args,{signal,onProgress,maxOutput=4000000,background=false}={}){
 return new Promise((resolve,reject)=>{
  checkCancelled(signal);
  const child=spawn(binary,args,{windowsHide:true,stdio:['ignore','pipe','pipe']});
  // Keep the editor responsive under load without changing the app's priority.
  if(background&&child.pid)try{os.setPriority(child.pid,os.constants.priority.PRIORITY_BELOW_NORMAL)}catch{}
  let out='',err='',pending='',failure=null;
  const abort=()=>child.kill();
  signal?.addEventListener('abort',abort,{once:true});
  child.stdout.on('data',d=>{
   if(signal?.aborted||failure)return;
   out=onProgress?(out+d).slice(-4000):out+d;
   if(out.length>maxOutput){failure=Error('Résultat trop volumineux');child.kill();return}
   if(!onProgress)return;
   // FFmpeg can split a timestamp anywhere across pipe reads.
   const lines=(pending+d).split(/\r?\n/);pending=lines.pop().slice(-4000);
   for(const line of lines){
    const m=line.match(/^out_time_us=(\d+)$/);
    if(!m)continue;
    try{onProgress(Number(m[1])/1e6)}catch(e){failure=e;child.kill();return}
    if(signal?.aborted)return;
   }
  });
  child.stderr.on('data',d=>err=(err+d).slice(-16000));
  child.on('error',e=>{failure=e});
  child.on('close',code=>{
   signal?.removeEventListener('abort',abort);
   if(signal?.aborted)reject(cancelled());
   else if(failure)reject(failure);
   else if(code!==0)reject(Error(err||'Conversion interrompue'));
   else resolve({stdout:out,stderr:err});
  });
 });
}
async function probe(file,signal){const r=await run(FP(),['-v','error','-protocol_whitelist','file,pipe','-show_streams','-show_format','-of','json',file],{signal});return JSON.parse(r.stdout)}
function changed(){return Error('Le fichier a changé pendant l’import. Réessayez.')}
async function checkSource(file,before,signal){
 checkCancelled(signal);
 const after=await fsp.lstat(file);
 checkCancelled(signal);
 if(!after.isFile()||after.size!==before.size||after.mtimeMs!==before.mtimeMs||after.dev!==before.dev||after.ino!==before.ino)throw changed();
}
// Hash the source while staging it. Still verify the bytes read back from disk.
async function readOriginal(file,signal,{size,copy,onProgress}={}){
 checkCancelled(signal);
 const hash=crypto.createHash('sha256');let bytes=0;
 function update(chunk){
  checkCancelled(signal);
  bytes+=chunk.length;
  if(bytes>size)throw changed();
  hash.update(chunk);
  if(onProgress&&bytes<size)onProgress(bytes/size);
 }
 const input=fs.createReadStream(file,{highWaterMark:1024**2,signal:signal??undefined});
 try{
  if(copy){
   await pipeline(input,async function* (chunks){
    for await(const chunk of chunks){update(chunk);yield chunk}
   },fs.createWriteStream(copy,{flags:'wx'}),{signal:signal??undefined});
  }else{
   for await(const chunk of input)update(chunk);
  }
 }catch(e){checkCancelled(signal);throw e}
 checkCancelled(signal);
 if(size!==undefined&&bytes!==size)throw changed();
 return hash.digest('hex');
}
async function sha(file,signal){return readOriginal(file,signal)}
function numeric(value,fallback=0){const n=Number(value);return Number.isFinite(n)?n:fallback}
function rate(text){const [a,b]=String(text||'0').split('/').map(Number);return b?a/b:a||0}
async function convertHeic(input,output,signal){
 checkCancelled(signal);
 return new Promise((resolve,reject)=>{const worker=new Worker(path.join(__dirname,'heic-worker.cjs'),{workerData:{input,output}});let settled=false,aborting=false;const finish=(error,result)=>{if(settled)return;settled=true;signal?.removeEventListener('abort',abort);error?reject(error):resolve(result)};const abort=()=>{aborting=true;worker.terminate().then(()=>finish(cancelled()),finish)};signal?.addEventListener('abort',abort,{once:true});worker.once('message',r=>{if(!aborting)finish(r.error?Error(r.error):null,r)});worker.once('error',e=>{if(!aborting)finish(e)});worker.once('exit',code=>{if(!aborting&&!settled)finish(Error('Décodage HEIC interrompu'))})})
}

function validateAsset(a){
 if(!a||!assetId(a.id)||!['image','video','audio'].includes(a.kind)||typeof a.name!=='string'||a.name.length>1024)throw Error('Métadonnées du média invalides');
 if(typeof a.original!=='string'||!/^original\.[a-z0-9]{1,8}$/.test(a.original)||a.preview!=={image:'image.png',video:'video.mp4',audio:'audio.wav'}[a.kind]||a.audio!==null&&a.audio!=='audio.wav'||a.thumbnail!==null&&a.thumbnail!=='thumb.jpg')throw Error('Fichiers du média invalides');
 const finite=(n,min,max)=>typeof n==='number'&&Number.isFinite(n)&&n>=min&&n<=max;
 if(!finite(a.duration,a.kind==='image'?0:.000001,14400)||a.kind==='image'&&a.duration!==0||!finite(a.width,a.kind==='audio'?0:1,7680)||!finite(a.height,a.kind==='audio'?0:1,7680)||!Number.isInteger(a.width)||!Number.isInteger(a.height)||!finite(a.fps,0,240)||!finite(a.bytes,1,100*1024**3)||a.kind==='audio'&&(a.width!==0||a.height!==0||a.audio!=='audio.wav'))throw Error('Dimensions ou durée du média invalides');
 return {...a};
}
function assetId(id){return typeof id==='string'&&/^[a-f0-9]{64}$/.test(id)}
function safeDirectory(root,id){if(!assetId(id))throw Error('Identifiant média invalide');const dir=path.resolve(root,id);if(fs.existsSync(dir)){if(fs.lstatSync(dir).isSymbolicLink())throw Error('Lien de dossier média refusé');const realRoot=fs.realpathSync.native(root),real=fs.realpathSync.native(dir);if(!real.toLowerCase().startsWith((realRoot+path.sep).toLowerCase()))throw Error('Dossier média hors bibliothèque')}return dir}
async function verifyDerived(a,dir){validateAsset(a);const original=path.join(dir,a.original);if((await fsp.stat(original)).size!==a.bytes)throw Error('Taille du média incorrecte');const info=await probe(path.join(dir,a.preview)),v=info.streams.find(x=>x.codec_type==='video'),audio=info.streams.find(x=>x.codec_type==='audio');if(a.kind==='audio'){if(!audio||audio.codec_name!=='pcm_s16le'||Number(audio.sample_rate)!==48000||audio.channels!==2)throw Error('Son normalisé invalide')}else{if(!v||v.width!==a.width||v.height!==a.height||v.codec_name!==(a.kind==='image'?'png':'h264'))throw Error('Aperçu ou dimensions invalides');await run(FF(),['-v','error','-xerror','-protocol_whitelist','file,pipe','-i',path.join(dir,a.preview),'-frames:v','1','-an','-f','null','-'])}
 if(a.kind!=='image'){const duration=Math.max(numeric(info.format.duration),numeric(v?.duration),numeric(audio?.duration));if(!duration||Math.abs(duration-a.duration)>Math.max(.1,2/(a.fps||30)))throw Error('Durée du média incohérente')}
 if(a.audio&&a.kind!=='audio'){const sound=await probe(path.join(dir,a.audio)),s=sound.streams.find(x=>x.codec_type==='audio');if(!s||s.codec_name!=='pcm_s16le'||Number(s.sample_rate)!==48000||s.channels!==2)throw Error('Son du clip invalide')}
 if(a.thumbnail){const thumb=await probe(path.join(dir,a.thumbnail));if(!thumb.streams.some(x=>x.codec_type==='video'&&x.width>0&&x.height>0))throw Error('Miniature invalide')}
 return a;
}
class MediaStore{
 constructor(root,notify=()=>{}){this.root=path.resolve(root,'media');this.index=path.join(this.root,'library.json');this.notify=notify;this.job=null;this.frameTasks=new Map();this.assets=new Map();fs.mkdirSync(this.root,{recursive:true});try{for(const a of JSON.parse(fs.readFileSync(this.index))){try{this.assets.set(a.id,validateAsset(a))}catch{}}}catch{}}
 persist(){const tmp=this.index+'.tmp';fs.writeFileSync(tmp,JSON.stringify([...this.assets.values()],null,2));fs.renameSync(tmp,this.index)}
 list(){return [...this.assets.values()].map(a=>this.public(a))}
 public(a){return {...a,url:'studio-media://asset/'+a.id+'/preview',thumbnailUrl:a.thumbnail?'studio-media://asset/'+a.id+'/thumb':null,audioUrl:a.audio?'studio-media://asset/'+a.id+'/audio':null}}
 get(id){const a=this.assets.get(id);if(!a)throw Error('Média introuvable. Réimportez le fichier.');return a}
 file(id,kind='preview'){const a=this.get(id),name={preview:a.preview,audio:a.audio,thumb:a.thumbnail,original:a.original}[kind];if(!name||path.basename(name)!==name)throw Error('Fichier de média indisponible');const dir=safeDirectory(this.root,id),file=path.resolve(dir,name);if(fs.lstatSync(file).isSymbolicLink())throw Error('Lien de média refusé');const real=fs.realpathSync.native(file),realDir=fs.realpathSync.native(dir);if(!real.toLowerCase().startsWith((realDir+path.sep).toLowerCase()))throw Error('Chemin refusé');return file}
 cancel(){this.controller?.abort()}
 import(paths){if(this.job?.state==='running')throw Error('Un import est déjà en cours');if(!Array.isArray(paths)||!paths.length||paths.length>100||paths.some(p=>typeof p!=='string'||!path.isAbsolute(p)))throw Error('Sélection de fichiers invalide');this.controller=new AbortController();const signal=this.controller.signal;this.job={id:crypto.randomUUID(),state:'running',progress:0,current:'',completed:[],errors:[],total:paths.length};const emit=()=>this.notify({type:'media-import',job:structuredClone(this.job)});emit();this.promise=(async()=>{for(let i=0;i<paths.length;i++){if(signal.aborted)break;this.job.current=path.basename(paths[i]);try{const asset=await this.importOne(paths[i],signal,v=>{this.job.progress=Math.min(99,Math.round((i+Math.max(0,Math.min(1,v)))/paths.length*100));emit()});this.job.completed.push(asset.id)}catch(e){if(signal.aborted)break;this.job.errors.push({name:path.basename(paths[i]),error:e.message.slice(0,1200)})}this.job.progress=Math.round((i+1)/paths.length*100);emit()}this.job.state=signal.aborted?'cancelled':this.job.errors.length?'partial':'done';this.job.current='';emit();return this.job})();return this.job}
 async frames(id,times){
  const a=this.get(id);if(a.kind==='audio')throw Error('Ce média est audio');if(!Array.isArray(times)||times.length>12||!times.length||times.some(t=>typeof t!=='number'||!Number.isFinite(t)||t<0||t>(a.duration||0)))throw Error('Instants invalides');if(a.kind==='image')return [{time:0,file:this.file(id)}];
  const input=this.file(id),assetDir=safeDirectory(this.root,id),dir=path.join(assetDir,'frames');await fsp.mkdir(dir,{recursive:true});
  const check=(file)=>{if(fs.lstatSync(dir).isSymbolicLink()||!fs.realpathSync.native(dir).toLowerCase().startsWith((fs.realpathSync.native(assetDir)+path.sep).toLowerCase()))throw Error('Dossier d’images hors bibliothèque');if(file&&fs.existsSync(file)&&(fs.lstatSync(file).isSymbolicLink()||!fs.statSync(file).isFile()))throw Error('Lien d’image refusé')};check();const result=[];
  for(const t of times){const time=Math.min(t,Math.max(0,a.duration-1/(a.fps||30))),file=path.join(dir,String(Math.round(time*1000))+'.jpg');check(file);if(!fs.existsSync(file)){if(!this.frameTasks.has(file)){const task=(async()=>{const temporary=path.join(dir,'.pending-'+crypto.randomUUID()+'.jpg');try{check();await run(FF(),['-y','-nostdin','-v','error','-protocol_whitelist','file,pipe','-ss',String(time),'-i',input,'-frames:v','1','-vf','scale=960:960:force_original_aspect_ratio=decrease','-q:v','3',temporary]);check(file);if(!(await fsp.stat(temporary)).size)throw Error('Image non extraite');await fsp.rename(temporary,file)}finally{check();await fsp.rm(temporary,{force:true}).catch(()=>{})}})();this.frameTasks.set(file,task);task.finally(()=>this.frameTasks.delete(file)).catch(()=>{})}await this.frameTasks.get(file)}check(file);result.push({time,file})}return result
 }
 async importOne(input,signal,progress=()=>{}){
  checkCancelled(signal);
  const ext=path.extname(input).slice(1).toLowerCase();
  if(!extensions.includes(ext))throw Error('Extension non prise en charge : .'+ext);
  const stat=await fsp.lstat(input),size=stat.size;
  if(!stat.isFile()||!size)throw Error('Fichier vide ou invalide');
  if(imageExtensions.includes(ext)&&size>512*1024**2)throw Error('Image supérieure à 512 Mo');
  if(size>100*1024**3)throw Error('Fichier supérieur à 100 Go');

  // At most one event per percentage point, even on multi-gigabyte inputs.
  let last=-1;
  const report=value=>{
   const percent=Math.floor(value*100);
   if(!signal?.aborted&&Number.isFinite(percent)&&percent>last){last=percent;progress(value)}
  };
  let start=0,expected;
  // Only a possible duplicate warrants reading the source before copying it.
  if([...this.assets.values()].some(asset=>asset.bytes===size)){
   expected=await readOriginal(input,signal,{size,onProgress:p=>report(.08*p)});
   report(.08);await checkSource(input,stat,signal);start=.08;
   const asset=this.assets.get(expected);
   if(asset){
    const files=['original','preview',...(asset.audio?['audio']:[]),...(asset.thumbnail?['thumb']:[])];
    let complete=false;
    try{complete=files.every(kind=>{
     const file=fs.statSync(this.file(expected,kind));
     return file.isFile()&&(kind!=='original'||file.size===size);
    })}catch(e){if(e.code!=='ENOENT')throw e}
    if(complete){report(1);return this.public(asset)}
   }
  }
  checkCancelled(signal);
  const dir=path.join(this.root,'.pending-'+crypto.randomUUID());
  await fsp.mkdir(dir);let published=false;
  try{
   const original='original.'+ext,copy=path.join(dir,original);
   const id=await readOriginal(input,signal,{size,copy,onProgress:p=>report(start+(.16-start)*p)});
   report(.16);await checkSource(input,stat,signal);
   if(expected&&expected!==id)throw changed();
   const destination=safeDirectory(this.root,id);
   if(await readOriginal(copy,signal,{size,onProgress:p=>report(.16+.07*p)})!==id)throw changed();
   report(.23);checkCancelled(signal);
   let source=copy,heic=false;
  if(['heic','heif'].includes(ext)){await convertHeic(copy,path.join(dir,'decoded.png'),signal);source=path.join(dir,'decoded.png');heic=true}
  const info=await probe(source,signal),v=info.streams.find(s=>s.codec_type==='video'&&!s.disposition?.attached_pic),a=info.streams.find(s=>s.codec_type==='audio');let kind=imageExtensions.includes(ext)?(ext==='gif'&&numeric(info.format.duration)>0?'video':'image'):v?'video':a?'audio':null;if(!kind)throw Error('Aucune image ni piste audio reconnue');if(kind==='image'&&!v)throw Error('Image non reconnue');
  const duration=kind==='image'?0:kind==='video'?(numeric(v?.duration)||Math.max(0,numeric(info.format.duration)-Math.max(0,numeric(v?.start_time)-numeric(info.format.start_time)))):Math.max(numeric(info.format.duration),numeric(a?.duration));if(kind!=='image'&&(!duration||duration>14400))throw Error('Durée non reconnue ou supérieure à 4 heures');const args=['-y','-nostdin','-v','error','-protocol_whitelist','file,pipe','-i',source];let preview,thumbnail=null,audio=null;
  report(.25);
  // Separate output options share one input. Avoid decoding the PNG again for
  // stills and opening each video a second time just to read the audio.
  const thumbArgs=['-frames:v','1','-vf','scale=320:320:force_original_aspect_ratio=decrease','-q:v','3',path.join(dir,'thumb.jpg')];
  if(kind==='image'){
   preview='image.png';thumbnail='thumb.jpg';
   args.push('-map','0:v:0','-frames:v','1','-vf',"scale=w='min(7680,iw)':h='min(7680,ih)':force_original_aspect_ratio=decrease",path.join(dir,preview),'-map','0:v:0',...thumbArgs);
  }else if(kind==='video'){
   // Bake the display aspect ratio into square pixels before discarding SAR.
   // Expressions use the post-autorotation frame and bound both axes to 3840.
   preview='video.mp4';let filter="scale=w='max(2,trunc(min(ih*dar,min(3840,3840*dar))/2)*2)':h='max(2,trunc(min(ih,min(3840,3840/dar))/2)*2)',setsar=1,setpts=PTS-STARTPTS";
   // Normalize HDR footage to SDR for the editor and exports.
   if(['smpte2084','arib-std-b67'].includes(v.color_transfer))filter="zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable,zscale=t=bt709:m=bt709:r=tv,format=yuv420p,"+filter;
   args.push('-map','0:v:0','-an','-vf',filter,'-c:v','libx264','-preset','fast','-crf','17','-pix_fmt','yuv420p','-fps_mode','cfr','-r',String(Math.min(60,Math.max(1,rate(v.avg_frame_rate)||30))),'-movflags','+faststart',path.join(dir,preview));
  }else preview='audio.wav';
  if(a||kind==='audio'){
   audio='audio.wav';const offset=kind==='video'?numeric(a?.start_time)-numeric(v?.start_time):0;
   const filter='asetpts=PTS-STARTPTS+('+offset+')/TB,aresample=48000:async=1:first_pts=0,apad,atrim=duration='+duration;
   args.push('-map','0:a:0','-vn','-af',filter,'-c:a','pcm_s16le','-ar','48000','-ac','2',path.join(dir,audio));
  }
  if(duration)args.unshift('-progress','pipe:1');
  await run(FF(),args,{signal,background:true,onProgress:duration?t=>report(.25+.67*Math.min(1,t/duration)):undefined});
  report(.92);
  if(kind==='video'){thumbnail='thumb.jpg';await run(FF(),['-y','-nostdin','-v','error','-protocol_whitelist','file,pipe','-i',path.join(dir,preview),...thumbArgs],{signal,background:true})}
  if(thumbnail&&!(await fsp.stat(path.join(dir,thumbnail))).size)throw Error('Miniature invalide');
  report(.95);
  const normalized=await probe(path.join(dir,preview),signal),nv=normalized.streams.find(s=>s.codec_type==='video');
  const asset={id,name:path.basename(input),kind,original,preview,audio,thumbnail,duration:kind==='image'?0:duration,width:nv?.width||0,height:nv?.height||0,sourceWidth:v?.width||0,sourceHeight:v?.height||0,fps:rate(nv?.avg_frame_rate),codec:heic?'heic':v?.codec_name||a?.codec_name,bytes:stat.size,createdAt:new Date().toISOString(),hdrConverted:['smpte2084','arib-std-b67'].includes(v?.color_transfer)};
  checkCancelled(signal);
  validateAsset(asset);
  await fsp.writeFile(path.join(dir,'metadata.json'),JSON.stringify(asset,null,2),{flag:'wx'});
  checkCancelled(signal);
  let old=null;
  if(fs.existsSync(destination)){
   safeDirectory(this.root,id);
   old=path.join(this.root,'.previous-'+crypto.randomUUID());
   await fsp.rename(destination,old);
  }
  const previous=this.assets.get(id);
  try{
   checkCancelled(signal);
   await fsp.rename(dir,destination);published=true;
   checkCancelled(signal);
   this.assets.set(id,asset);
   this.persist();
  }catch(e){
   if(previous)this.assets.set(id,previous);else this.assets.delete(id);
   if(published){await fsp.rename(destination,dir);published=false}
   if(old)await fsp.rename(old,destination);
   throw e;
  }
  if(old&&!fs.lstatSync(old).isSymbolicLink())await fsp.rm(old,{recursive:true,force:true,maxRetries:3,retryDelay:100});
  report(1);return this.public(asset);
  }finally{
   if(!published&&dir.startsWith(this.root+path.sep)&&fs.existsSync(dir)&&!fs.lstatSync(dir).isSymbolicLink())await fsp.rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100});
  }
 }
}
module.exports={MediaStore,run,probe,sha,FF,FP,extensions,videoExtensions,imageExtensions,audioExtensions,validateAsset,verifyDerived,safeDirectory};
