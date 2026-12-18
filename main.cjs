const {app,BrowserWindow,ipcMain,dialog,shell,session,protocol,autoUpdater}=require('electron');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto');
const {spawn}=require('node:child_process');const {once}=require('node:events');
const {initial,validate,validateMedia,validateDocuments,sceneFromMedia,splitScene,plan,labels,atomic}=require('./core.cjs');
const {MediaStore,FF,extensions}=require('./media.cjs');const archives=require('./archive.cjs'),audioRender=require('./audio-render.cjs');
const Timing=require('./timing.cjs'),{StudioServices}=require('./studio-services.cjs');
const Creative=require('./creative.cjs');
const {Documents}=require('./documents.cjs'),{Intake}=require('./intake.cjs'),{recommend}=require('./recommendations.cjs');let documents,intake,documentPageTask;
const Projects=require('./projects.cjs'),projectFiles=new Projects.ProjectFiles();let storyboards;
const HardwareProfile=require('./hardware.cjs');let hardware,assistantPreparation,renderActive=false;
const {Updates,createElectronUpdater}=require('./updates.cjs');let updates,ipcInFlight=0,actionInFlight=0;
const {Connections}=require('./connections.cjs'),{Accounts}=require('./assistant-accounts.cjs'),LocalAssistant=require('./local-assistant.cjs');let connections;
const {Readable}=require('node:stream');const {Catalog}=require('./catalog.cjs');const {AssistantJob}=require('./assistant.cjs');
protocol.registerSchemesAsPrivileged([{scheme:'studio-media',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true,stream:true}}]);
app.setName('Motion Studio');
if(process.platform==='win32')app.setAppUserModelId('com.cdinnov.motionstudio');
app.setPath('userData',process.env.MOTION_TEST_HOME||path.join(app.getPath('appData'),'Motion Studio'));
let win,project,root,store,assistant,studio,skillCatalog,renderController,job=null,installJob=null,server,closingApproved=false;const token=crypto.randomBytes(32).toString('hex');
const resources=()=>app.isPackaged?process.resourcesPath:__dirname;
const dimensions=p=>{const r=p.resolution||720;return p.format==='9:16'?[r,Math.round(r*16/9/2)*2]:p.format==='1:1'?[r,r]:[Math.round(r*16/9/2)*2,r]};
// Bounded diagnostics. Never store project content, paths, prompts or account details.
function diagnostic(event,detail={}){
 try{
  const file=path.join(root,'studio-events.log');
  if(fs.existsSync(file)&&fs.statSync(file).size>128*1024)fs.renameSync(file,file+'.old');
  fs.appendFileSync(file,JSON.stringify({time:new Date().toISOString(),version:app.getVersion(),pid:process.pid,event,...detail})+'\n');
 }catch{}
}
const send=data=>{
 if(data.type==='assistant'){
  const {mode,stage,state,provider}=data.job;
  diagnostic('assistant',{mode,stage,state,provider});
 }
 if(win&&!win.isDestroyed()&&!win.webContents.isDestroyed()&&!win.webContents.isCrashed())win.webContents.send('update',data);
};
function save(p,revision,boards,keepFile=false){
 if(revision!==project.revision){const drafts=path.join(root,'conflicts');fs.mkdirSync(drafts,{recursive:true});atomic(path.join(drafts,Date.now()+'-'+crypto.randomUUID()+'.motion'),validate(p));throw Error('Le projet a changé ailleurs. Votre brouillon est conservé dans le dossier conflicts du studio. Rechargez avant de fusionner.');}
 p=validateDocuments(validateMedia(validate(p),store),documents);p.production=Timing.options(p.production);const hist=path.join(root,'history');fs.mkdirSync(hist,{recursive:true});
 delete p.savedScenario;
 if(!boards){if(project.studioId)p.studioId=project.studioId;else delete p.studioId;}
 atomic(path.join(hist,`${project.revision}.json`),project);
 p.revision=project.revision+1;const score=Timing.make(p);
 atomic(path.join(root,'project.json'),p);project=p;
 if(boards){importReceipt=null;storyboards=boards;if(!keepFile)projectFiles.forget();assistant.job=null;}
 try{atomic(path.join(root,'timing.json'),score)}
 finally{send({type:'project',revision:p.revision})}
 try{
  const old=fs.readdirSync(hist).filter(f=>/^\d+\.json$/.test(f)).sort((a,b)=>Number(a.split('.')[0])-Number(b.split('.')[0]));
  for(const f of old.slice(0,-100))fs.unlinkSync(path.join(hist,f));
 }catch{diagnostic('history-cleanup-failed')}
 return p;
}
function render(output){
 if(renderActive||job?.state==='running'||studio?.busy())throw Error('Un export est déjà en cours');const p=validateMedia(validate(project),store),[w,h]=dimensions(p),count=Math.round(p.scenes.reduce((n,s)=>n+s.duration,0)*p.fps);renderController=new AbortController();const signal=renderController.signal;
 fs.mkdirSync(path.dirname(output),{recursive:true});const nonce=crypto.randomUUID(),temp=output+'.'+nonce+'.video.partial.mp4',mixed=output+'.'+nonce+'.partial.mp4';job={id:crypto.randomUUID(),state:'running',stage:'video',progress:0,output,revision:p.revision,frames:count};renderActive=true;send({type:'job',job});
 return (async()=>{let rw,ff,ffClosed,ffDidClose=false,abort;
 const cancelled=new Promise((_,reject)=>{abort=()=>{ff?.kill();ff?.stdin?.destroy?.();reject(Error('Export annulé'))};signal.addEventListener('abort',abort,{once:true});});cancelled.catch(()=>{});
 const bounded=async task=>{let timer;try{return await Promise.race([task,cancelled,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Le rendu ne répond plus. Réessayez avec une scène plus courte.')),120000);})]);}finally{clearTimeout(timer)}};
 try{
  rw=new BrowserWindow({show:false,useContentSize:true,width:Math.min(w,1920),height:Math.min(h,1080),webPreferences:{contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false}});await bounded(rw.loadFile(path.join(__dirname,'ui/render.html')));
  const assets=p.media.map(id=>store.public(store.get(id)));await bounded(rw.webContents.executeJavaScript('window.exportProject='+JSON.stringify(p)+';window.exportPlayer=new MediaPlayer('+JSON.stringify(assets)+');const c=document.getElementById("frame");c.width='+w+';c.height='+h+';Promise.all([document.fonts.load(\'400 16px "Source Sans 3"\'),document.fonts.load(\'600 16px "Source Sans 3"\')])'));
  ff=spawn(FF(),['-y','-nostdin','-loglevel','error','-f','image2pipe','-vcodec','png','-framerate',String(p.fps),'-i','-','-an','-c:v','libx264','-preset','fast','-crf','18','-profile:v','high','-pix_fmt','yuv420p','-movflags','+faststart',temp],{windowsHide:true});
  let fferr='';ff.stderr.on('data',d=>fferr=(fferr+d).slice(-4000));ff.stdin.on('error',()=>{});
  ffClosed=new Promise(resolve=>{const closed=()=>{ffDidClose=true;resolve()};ff.once('close',closed);ff.once('error',()=>{if(!ff.pid)closed()});});
  const finished=new Promise((resolve,reject)=>{ff.on('error',reject);ff.on('close',code=>code===0?resolve():reject(Error(fferr||'Encodage interrompu')))});finished.catch(()=>{});
  for(let i=0;i<count;i++){
   if(signal.aborted)throw Error('Export annulé');
   const pixels=await bounded(rw.webContents.executeJavaScript('(async()=>{await exportPlayer.render(document.getElementById("frame"),exportProject,'+i/p.fps+');return document.getElementById("frame").toDataURL("image/png").split(",")[1]})()'));
   if(!ff.stdin.write(Buffer.from(pixels,'base64')))await bounded(Promise.race([once(ff.stdin,'drain',{signal}),finished]));
   if(i%Math.max(1,Math.floor(count/100))===0){job.progress=Math.round((i+1)/count*90);send({type:'job',job});}
  }
  ff.stdin.end();await bounded(finished);job.stage='audio';job.progress=90;send({type:'job',job});
  await audioRender.mix(temp,mixed,p,store,{signal,onProgress:t=>{job.progress=Math.min(99,90+Math.round(t/(count/p.fps)*10));send({type:'job',job})}});
  if(signal.aborted)throw Error('Export annulé');fs.renameSync(mixed,output);job={...job,state:'done',progress:100};
 }catch(e){job={...job,state:signal.aborted?'cancelled':'error',error:e.message};ff?.kill();}
 finally{
  signal.removeEventListener('abort',abort);
  if(ffClosed&&ff.exitCode===null){let timer;try{await Promise.race([ffClosed,new Promise(resolve=>{timer=setTimeout(resolve,3000);})]);}finally{clearTimeout(timer);}}
  rw?.destroy();for(const f of [temp,mixed])if(fs.existsSync(f))try{fs.unlinkSync(f)}catch{}
  if(ffClosed&&!ffDidClose&&ff.exitCode===null){job={...job,stopping:true};void ffClosed.then(()=>{for(const f of [temp,mixed])if(fs.existsSync(f))try{fs.unlinkSync(f)}catch{}renderActive=false;job={...job,stopping:false};send({type:'job',job});atomic(path.join(root,'last-export.json'),job);});}else renderActive=false;
  send({type:'job',job});atomic(path.join(root,'last-export.json'),job);
 }
 return job;
 })();
}
function mediaProtocol(request){
 try{if(!['GET','HEAD'].includes(request.method))return new Response(null,{status:405});const u=new URL(request.url),parts=u.pathname.split('/').filter(Boolean);if(u.hostname!=='asset'||parts.length!==2||!['preview','thumb','audio'].includes(parts[1])||!/^[a-f0-9]{64}$/.test(parts[0]))return new Response(null,{status:404});const file=store.file(parts[0],parts[1]),stat=fs.statSync(file);if(!stat.isFile())return new Response(null,{status:404});let start=0,end=stat.size-1,status=200;const range=request.headers.get('range');const headers={'Content-Type':{'.mp4':'video/mp4','.png':'image/png','.jpg':'image/jpeg','.wav':'audio/wav'}[path.extname(file)]||'application/octet-stream','Accept-Ranges':'bytes','Access-Control-Allow-Origin':'*','Cache-Control':'private, max-age=3600'};
  if(range){const m=/^bytes=(\d*)-(\d*)$/.exec(range);if(!m||(!m[1]&&!m[2]))return new Response(null,{status:416,headers:{...headers,'Content-Range':'bytes */'+stat.size}});if(!m[1])start=Math.max(0,stat.size-Number(m[2]));else start=Number(m[1]);if(m[2]&&m[1])end=Math.min(end,Number(m[2]));if(start>end||start>=stat.size)return new Response(null,{status:416,headers:{...headers,'Content-Range':'bytes */'+stat.size}});status=206;headers['Content-Range']='bytes '+start+'-'+end+'/'+stat.size}
  headers['Content-Length']=String(end-start+1);return new Response(request.method==='HEAD'?null:Readable.toWeb(fs.createReadStream(file,{start,end})),{status,headers});
 }catch{return new Response(null,{status:404})}
}
function history(){const d=path.join(root,'history');if(!fs.existsSync(d))return [];return fs.readdirSync(d).map(f=>{const p=JSON.parse(fs.readFileSync(path.join(d,f)));return {revision:p.revision,name:p.name,scenes:p.scenes.length}}).sort((a,b)=>b.revision-a.revision)}
function catalog(){return skillCatalog.list()}
function legacyToolStatus(){const base=path.join(process.env.LOCALAPPDATA||'','MotionStudio');return [
 {id:'core',name:'Aperçu & export',installed:true,detail:'Inclus · hors ligne'},
 {id:'blender',name:'Blender',installed:fs.existsSync(path.join(base,'blender'))||fs.existsSync('C:/Program Files/Blender Foundation'),detail:'Scènes et objets 3D'},
 {id:'comfy',name:'ComfyUI',installed:fs.existsSync(path.join(base,'ComfyUI')),detail:'Génération locale · modèles à ajouter'},
 {id:'excalidraw',name:'Excalidraw',installed:fs.existsSync(path.join(base,'excalidraw','node_modules')),detail:'Croquis et storyboards'},
 {id:'open-design',name:'Open Design',installed:fs.existsSync(path.join(process.env.LOCALAPPDATA||'','Programs','Open Design','Open Design.exe')),detail:'Exploration et design'}];}
function toolStatus(){return require('./toolbox.cjs').list(resources())}
function install(id){
 if(!['blender','comfy','excalidraw','open-design','rembg','realesrgan','remotion','hyperframes','all'].includes(id))throw Error('Composant inconnu');
 if(installJob?.state==='running')throw Error('Une installation est déjà en cours');
 installJob={id,state:'running',log:'',progress:null};send({type:'install',job:installJob});
 const script=path.join(app.isPackaged?process.resourcesPath:__dirname,'provision.ps1');
 const child=spawn('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',script,'-Component',id,'-ProgressEvents'],{windowsHide:true});
 const log=d=>{installJob.log=(installJob.log+d.toString()).slice(-5000);send({type:'install',job:installJob})};
 const measured=require('./install-progress.cjs').reader(value=>{Object.assign(installJob,value);send({type:'install',job:installJob})},log);child.stdout.on('data',chunk=>measured.write(chunk));child.stderr.on('data',log);
 child.on('error',e=>{installJob.state='error';installJob.log=e.message;send({type:'install',job:installJob})});child.on('close',code=>{measured.end();installJob.state=code===0?'done':'error';if(code===0)installJob.progress=100;send({type:'install',job:installJob});void hardware?.scan(true).catch(()=>{})});return installJob;
}
function importBusy(){return !!documentPageTask||intake?.job?.state==='running'||store?.job?.state==='running'}
function selectedRoute(data={}){
 const text=typeof data.text==='string'?data.text.slice(0,8000):project.brief;
 let content=data.content;
 if(content===undefined&&text===project.brief){const current=storyboards?.get(project);if(current?.draft&&!current.stale)content=current.draft.content;}
 return {...recommend({project:{...project,brief:text},content:content||null,hardware:hardware?.peek(),catalog:catalog()}),labels};
}
let importReceipt=null;
function startIntake(paths,destination){
 if(importBusy())throw Error('Un import est déjà en cours');
 const batch=intake.import(paths,{destination});
 importReceipt={id:batch.id,media:0,documents:0};
 return intake.snapshot();
}
async function addDocumentPage(data){
 if(importBusy()||renderActive||studio.busy()||assistantPreparation||assistant?.active)throw Error('Une opération est déjà en cours.');
 if(data.expectedRevision!==project.revision)throw Error('Le projet a changé. Relisez-le avant d’ajouter une page.');
 if(!(project.compositionDocuments||[]).includes(data.id))throw Error('Ajoutez ce document aux documents du montage.');
 const document=documents.get(data.id),pageNumber=data.page??1;
 if(!Number.isSafeInteger(pageNumber)||pageNumber<1||pageNumber>1000)throw Error('Numéro de page invalide');
 const snapshot=structuredClone(project),controller=new AbortController(),task={controller,job:{id:crypto.randomUUID(),name:'Page du document',state:'running',progress:0}};
 documentPageTask=task;send({type:'work',job:task.job});
 const staging=path.join(root,'.document-pages'),folder=path.join(staging,task.job.id),name=path.parse(document.name||'Document').name.replace(/[^\p{L}\p{N} _-]/gu,'').slice(0,100)||'Document',output=path.join(folder,name+'-page-'+pageNumber+'.png');
 try{
  fs.mkdirSync(staging,{recursive:true});if(fs.lstatSync(staging).isSymbolicLink())throw Error('Dossier de conversion invalide');fs.mkdirSync(folder);
  const page=await require('./document-visuals.cjs').renderDocumentPage({documents,id:data.id,page:pageNumber,output,signal:controller.signal});
  if(controller.signal.aborted)throw Error('Ajout annulé');
  const asset=await store.importOne(output,controller.signal);
  if(controller.signal.aborted)throw Error('Ajout annulé');
  if(data.expectedRevision!==project.revision)throw Error('Le projet a changé. La page n’a pas été ajoutée au montage.');
  snapshot.media=[...new Set([...snapshot.media,asset.id])];const scene=sceneFromMedia(asset,snapshot.fps);scene.transform.fit='contain';snapshot.scenes.push(scene);
  const result=save(snapshot,data.expectedRevision);task.job.state='done';task.job.progress=100;
  return {project:result,mediaId:asset.id,page:page.page,pages:page.pages};
 }catch(error){task.job.state=controller.signal.aborted?'cancelled':'error';task.job.error=error.message;throw error;}
 finally{send({type:'work',job:task.job});if(documentPageTask===task)documentPageTask=null;try{fs.unlinkSync(output)}catch{}try{fs.rmdirSync(folder)}catch{}}
}
function applicationBusy(){return !!(renderActive||studio?.busy()||importBusy()||installJob?.state==='running'||assistantPreparation||assistant?.active||assistant?.job?.state==='running'||assistant?.job?.stopping||connections?.busy()||ipcInFlight||actionInFlight);}
async function action(name,data={}){
 if(updates?.isInstalling)throw Error('Mise à jour en cours.');
 if(typeof name==='string'&&name.startsWith('update-'))throw Error('Action réservée à l’interface');
 actionInFlight++;try{return await dispatchAction(name,data);}finally{actionInFlight--;}
}
async function dispatchAction(name,data={}){
 if((name==='media-list'||name==='document-list')&&Array.isArray(data?.ids)&&data.ids.length>1000)throw Error('Sélection trop grande.');
 if(importBusy()&&['assistant-plan','assistant-run','process-media','production-import','restore'].includes(name))throw Error('Un import est en cours. Ouvrez Opérations pour le suivre ou l’arrêter.');
 switch(name){
 case 'get':{
  const media=store.list(),docs=documents.list();
  const selected=(items,ids)=>{const wanted=new Set(ids);return items.filter(item=>wanted.has(item.id))};
  return {...studio.snapshot(),...(documentPageTask?{workJob:documentPageTask.job}:{}),project,labels,job,installJob,importReceipt,importJob:intake?.snapshot()||store.job,assistantJob:assistant.job,
   media:selected(media,project.media),documents:selected(docs,project.documents),
   contextMedia:selected(media,project.contextMedia),compositionDocuments:selected(docs,project.compositionDocuments)};
 }
 case 'storyboard-get':return storyboards.get(project,data.id);
 case 'storyboard-propose':{if(data.revision!==project.revision)throw Error('Le projet a changé.');const draft=storyboards.create(data.content,structuredClone(project),project,data.options||{});send({type:'storyboard',id:draft.id});return draft;}
 case 'storyboard-save':return storyboards.save(data,project);
 case 'assistant-plan':
 case 'assistant-run':{
  const planning=name==='assistant-plan';
  const requestedProvider=data.provider;let provider=requestedProvider||connections?.settings.selected||'claude';
  if(planning&&!project.brief.trim())throw Error('Décrivez votre vidéo.');
  const approvalRequest=!planning&&data.storyboardId?{...data}:null;
  const approved=approvalRequest?storyboards.approve(approvalRequest,project):null;
  if(approved){provider=requestedProvider||approved.provider;data={...approved,provider};}else data={...data,provider};
  const planContext=planning?storyboards.context(data.previousId,data.feedback||''):null;
  if(planning)require('./storyboard.cjs').options(data);
  if(assistantPreparation||assistant.active||assistant.job?.state==='running')throw Error('Une création est déjà en cours');
  if(data.revision!==project.revision)throw Error('Le projet a changé. Relisez-le avant de créer.');
  const preparation={controller:new AbortController(),job:{id:crypto.randomUUID(),name:planning?'Scénario':'Préparation',mode:planning?'storyboard':data.mode,state:'running',stage:'hardware',progress:0}};assistantPreparation=preparation;assistant.job=preparation.job;send({type:'assistant',job:{...preparation.job}});
  try{
   const cancelled=new Promise((_,reject)=>preparation.controller.signal.addEventListener('abort',()=>reject(Error('Création annulée')),{once:true}));
   const machine=await Promise.race([hardware.scan(),cancelled]);
   const identity=await Promise.race([connections.ready(provider),cancelled]);
   if(preparation.controller.signal.aborted)throw Error('Création annulée');
   if(data.revision!==project.revision)throw Error('Le projet a changé. Relisez-le avant de créer.');
   const list=catalog(),selected=project.modules.map(id=>list.find(x=>x.id===id)).filter(Boolean),skills=selected.map(s=>({id:s.id,name:s.displayName||s.name,file:skillCatalog.file(s)}));
   if(approvalRequest)data={...storyboards.approve(approvalRequest,project),provider};
   const snapshot=structuredClone(project);
   const creation=planning?{provider:data.provider||'claude',effort:'medium',mode:'storyboard',planContext:{...planContext,settings:data.settings||{},creationMode:data.mode||'auto'},onStoryboard:async(content,source,signal)=>{const draft=storyboards.create(content,source,project,data,signal);return {storyboardId:draft.id,storyboardVersion:draft.version};}}:{...studio.assistantOptions(data,snapshot),approvedStoryboard:data.approvedStoryboard};
   assistantPreparation=null;assistant.job=null;
   const localBrief=provider==='local'?[snapshot.brief,planContext?.feedback,approved?.approvedStoryboard?.reformulation].join(' '):undefined;
   return assistant.run(snapshot,store,skills,save,[path.join(resources(),'plugin'),skillCatalog.root],{...creation,...identity,documentsContext:documents.context(snapshot.documents||[],localBrief),compositionDocumentsContext:(snapshot.compositionDocuments||[]).map(id=>{const d=documents.get(id);return {id:d.id,name:d.name,format:d.format}}),hardwareContext:(()=>{const recommendations=selectedRoute({content:approved?.approvedStoryboard});return {...HardwareProfile.context(machine,project.brief,plan(project.brief)),execution:recommendations.execution,recommendations}})()});
  }catch(e){if(!assistant.active){preparation.job.state=preparation.controller.signal.aborted?'cancelled':'error';preparation.job.error=e.message;assistant.job=preparation.job;send({type:'assistant',job:{...preparation.job}});}throw e;}
  finally{if(assistantPreparation===preparation)assistantPreparation=null;}
 }
 case 'assistant-job':return assistant.job;
 case 'assistant-cancel':assistantPreparation?.controller.abort();assistant.cancel();return true;
 case 'media-list':return Array.isArray(data?.ids)?data.ids.map(id=>store.public(store.get(id))):store.list();
 case 'media-info':{const a=store.get(data.id);return {...store.public(a),originalPath:store.file(a.id,'original'),previewPath:store.file(a.id),audioPath:a.audio?store.file(a.id,'audio'):null}}
 case 'media-frames':return store.frames(data.id,data.times);
 case 'document-list':return Array.isArray(data?.ids)?data.ids.map(id=>documents.get(id)):documents.list();
 case 'document-info':{const a=documents.get(data.id);return {...a,textContent:fs.readFileSync(documents.file(data.id,'text'),'utf8')}}
 case 'document-context':return documents.context(project.documents||[]);
 case 'media-import':return startIntake(data.paths,data.destination);
 case 'work-job':return documentPageTask?.job||studio.action(name,data);
 case 'work-cancel':if(documentPageTask){documentPageTask.controller.abort();return true;}return studio.action(name,data);
 case 'intake-job':case 'media-job':return intake?.snapshot()||store.job;
 case 'intake-cancel':case 'media-cancel':
  if(intake?.job?.state==='running')return intake.cancel(data?.id);
  if(data?.id!==undefined&&data.id!==store.job?.id)return false;
  store.cancel();return true;
 case 'media-scene':return sceneFromMedia(store.get(data.id),project.fps);
 case 'split-scene':return splitScene(data.scene,data.time,project.fps);
 case 'save':return save(data.project,data.revision);
 case 'draft':{if(!data.project||typeof data.project!=='object'||!Array.isArray(data.project.scenes))throw Error('Brouillon invalide');const drafts=path.join(root,'conflicts');fs.mkdirSync(drafts,{recursive:true});const file=path.join(drafts,Date.now()+'-'+crypto.randomUUID()+'.motion');atomic(file,data.project);return {file}}
 case 'plan':return selectedRoute(data);
 case 'hardware-status':return hardware.scan(data.refresh===true);
 case 'hardware-context':{const machine=await hardware.scan(),recommendations=selectedRoute();return {...HardwareProfile.context(machine,project.brief,plan(project.brief)),execution:recommendations.execution,recommendations}}
 case 'hardware-settings':if(installJob?.state==='running'||studio.busy()||assistant.job?.state==='running')throw Error('Attendez la fin de l’opération.');return hardware.setMode(data.comfyMode);
 case 'history':return history();
 case 'restore':{if(importBusy())throw Error('Attendez la fin de l’import avant de changer de projet.');if(!Number.isInteger(data.revision))throw Error('Révision invalide');const old=JSON.parse(fs.readFileSync(path.join(root,'history',data.revision+'.json')));
  if(old.studioId!==project.studioId){checkProjectChange(data.expectedRevision);return save(old,data.expectedRevision,Projects.boardsFor(root,old))}
  const saved=save(old,data.expectedRevision);importReceipt=null;return saved}
 case 'tools':return toolStatus();
 case 'install':return install(data.id);
 case 'catalog':return catalog();
 case 'creative-catalog':return Creative.catalog(project.brief);
 case 'creative-context':return Creative.context(project);
 case 'reference-open':await shell.openExternal(Creative.reference(data.id).url);return true;
 case 'schema':return {version:2,guide:fs.readFileSync(path.join(resources(),'PROJECT-SCHEMA.md'),'utf8'),example:initial()};
 case 'skill':{const entry=catalog().find(x=>x.id===data.id);if(!entry)throw Error('Compétence inconnue');const file=skillCatalog.file(entry);return {entry,location:path.dirname(file),text:fs.readFileSync(file,'utf8')}}
 case 'render':{
  if(renderActive||job?.state==='running'||studio?.busy())throw Error('Un export est déjà en cours');
  const output=path.join(root,'exports',`${Date.now()}.mp4`),pending=render(output),ownedId=job?.id;
  void pending.catch(error=>{if(job?.id!==ownedId)return;job={...job,state:job.state==='cancelled'?'cancelled':'error',error:String(error?.message||error)};try{send({type:'job',job})}catch{}});
  // Surface immediate rejection while leaving the actual rendering asynchronous.
  await Promise.race([pending,Promise.resolve()]);return {output,state:'running'};
 }
 case 'cancel':if(job?.state==='running')renderController?.abort();return true;
 case 'connect':return {config:{mcpServers:{'motion-studio':{command:app.isPackaged?process.execPath:'node',args:[path.join(app.isPackaged?process.resourcesPath:__dirname,'bridge.cjs')],env:app.isPackaged?{ELECTRON_RUN_AS_NODE:'1'}:{}}}},root};
 default:return studio.action(name,data);
 }
}
async function serve(){
 server=http.createServer(async(req,res)=>{
  res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');
  if(req.headers.origin||req.headers.authorization!==`Bearer ${token}`){res.writeHead(403);return res.end('{"error":"Accès refusé"}')}
  try{if(req.method!=='POST'||req.url!=='/call')throw Error('Route inconnue');let chunks=[],size=0;for await(const c of req){size+=c.length;if(size>5000000)throw Error('Requête trop volumineuse');chunks.push(c)}const {name,data}=JSON.parse(Buffer.concat(chunks));if(['install','restore','connect','hardware-settings'].includes(name))throw Error('Action réservée à l’interface');const result=await action(name,data);res.end(JSON.stringify({result}))}catch(e){res.writeHead(400);res.end(JSON.stringify({error:e.message}))}
 });await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
 atomic(path.join(root,'bridge.json'),{port:server.address().port,token,pid:process.pid});
}
function checkProjectChange(revision){
 if(revision!==project.revision)throw Error('Le projet a changé. Vérifiez la dernière version.');
 if(importBusy()||renderActive||studio.busy()||assistantPreparation||assistant.active||assistant.job?.state==='running'||assistant.job?.stopping)throw Error('Attendez la fin de l’opération avant de changer de projet.');
}
let projectCommand=false;
async function projectAction(name,data){
 if(projectCommand)throw Error('Une opération sur le projet est déjà en cours.');
 const check=()=>checkProjectChange(data?.expectedRevision);
 check();projectCommand=true;
 try{
  if(name==='project-save'||name==='project-save-as'){
   return await projectFiles.write(project,storyboards,options=>dialog.showSaveDialog(win,options),name==='project-save-as',check,data.storyboardId);
  }
  if(name==='project-clear'){
   const {value,boards}=Projects.prepareProject(root,Projects.cleared(project,data.scope));
   return save(value,data.expectedRevision,boards,true);
  }
  let input=initial(),file,raw;
  if(name==='import'){
   const r=await dialog.showOpenDialog(win,{defaultPath:Projects.directory(root),filters:[{name:'Projet Motion Studio',extensions:['motionpack','motion','json']}],properties:['openFile']});
   if(r.canceled)return null;
   check();file=r.filePaths[0];
   if(path.extname(file).toLowerCase()==='.motionpack')input=await archives.unpack(file,store,documents);
   else{
    if(fs.statSync(file).size>32*1024*1024)throw Error('Fichier de projet trop volumineux.');
    raw=fs.readFileSync(file);input=JSON.parse(raw);
   }
  }else if(name==='project-new')input.name=String(data.name||'').trim()||input.name;
  else throw Error('Commande inconnue.');
  check();
  const {value,boards}=Projects.prepareProject(root,input);
  Projects.backup(root,project,storyboards,data.storyboardId);
  const result=save(value,data.expectedRevision,boards);
  if(file)projectFiles.opened(file,raw);
  return result;
 }finally{projectCommand=false}
}
// Some desktop hosts strip ELECTRON_RUN_AS_NODE when launching an MCP
// command. Never let their short-lived stdio session own the editor window.
const bundledBridge=app.isPackaged?path.join(process.resourcesPath,'bridge.cjs'):null;
if(bundledBridge&&process.argv?.slice(1).some(arg=>path.isAbsolute(arg)&&path.relative(bundledBridge,arg)==='')){
 if(process.env.MOTION_STDIO_CHILD==='1')app.exit(1);
 else{
  const temp=fs.mkdtempSync(path.join(app.getPath('temp'),'motion-studio-stdio-'));
  app.setPath('userData',temp);
  app.once('quit',()=>{try{fs.rmSync(temp,{recursive:true,force:true})}catch{}});
  const bridge=spawn(process.execPath,[bundledBridge],{
   env:{...process.env,ELECTRON_RUN_AS_NODE:'1',MOTION_STDIO_CHILD:'1'},
   windowsHide:true,stdio:'inherit',shell:false
  });
  bridge.once('error',()=>app.exit(1));
  bridge.once('exit',code=>app.exit(code??1));
 }
}else if(!app.requestSingleInstanceLock())app.quit();else{
app.on('second-instance',()=>{win?.show();win?.focus()});
app.whenReady().then(async()=>{
 root=app.getPath('userData');fs.mkdirSync(root,{recursive:true});hardware=new HardwareProfile.Hardware(root,resources(),{graphics:()=>app.getGPUFeatureStatus?.()||{}});hardware.rebuild();store=new MediaStore(root,event=>{if(!studio?.suppressImport)send(event)});documents=new Documents(root);intake=new Intake(root,store,documents,send);studio=new StudioServices(root,store,send,()=>project,save,resources(),()=>renderActive||job?.state==='running'||!!documentPageTask);assistant=new AssistantJob(root,send);skillCatalog=new Catalog(resources(),root);protocol.handle('studio-media',mediaProtocol);const file=path.join(root,'project.json');
 try{project=validate(JSON.parse(fs.readFileSync(file)))}catch{if(fs.existsSync(file))fs.copyFileSync(file,file+'.recovery-'+Date.now());project=initial();atomic(file,project)}
 storyboards=Projects.boardsFor(root,project);
 const cloud=new Accounts(root,{executable:require('./assistant.cjs').executable,openExternal:url=>shell.openExternal(url),notify:()=>connections?.emit()});
 connections=new Connections(root,{cloud,local:LocalAssistant,notify:send,busy:()=>!!(assistantPreparation||assistant?.active||assistant?.job?.state==='running'||installJob?.state==='running'),install:(provider,onProgress,signal)=>require('./accounts-install.cjs').installAssistant(resources(),provider,onProgress,signal)});
 updates=new Updates({engine:app.isPackaged?createElectronUpdater():null,currentVersion:app.getVersion?.()||'0.0.0',enabled:app.isPackaged,notify:update=>send({type:'app-update',update}),busy:applicationBusy,beforeInstall:()=>{closingApproved=false;},installFailed:()=>{closingApproved=false;}});
 session.defaultSession.setPermissionRequestHandler((wc,permission,cb)=>cb(false));
 win=new BrowserWindow({width:1440,height:920,minWidth:1050,minHeight:720,icon:path.join(__dirname,'assets/icon.ico'),show:!process.env.MOTION_SMOKE&&!process.env.MOTION_TEST_HIDE,backgroundColor:'#14151a',autoHideMenuBar:true,webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
 diagnostic('start');
 let recoveredAt=0;
 process.on('uncaughtExceptionMonitor',error=>diagnostic('uncaught',{code:error.code||error.name}));
 app.on('child-process-gone',(_,d)=>diagnostic('child-exit',{type:d.type,reason:d.reason,code:d.exitCode}));
 win.webContents.on('render-process-gone',(_,d)=>{
  diagnostic('editor-exit',{reason:d.reason,code:d.exitCode});
  if(closingApproved||updates.isInstalling||win.isDestroyed()||d.reason==='clean-exit')return;
  if(Date.now()-recoveredAt<60000){
   dialog.showErrorBox('Motion Studio','L’affichage a été interrompu deux fois. Rouvrez le studio pour retrouver la dernière sauvegarde.');
   return;
  }
  recoveredAt=Date.now();
  win.loadFile(path.join(__dirname,'ui/index.html'),{query:{recovered:'1'}}).catch(()=>diagnostic('reload-failed'));
 });
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',e=>e.preventDefault());
 ipcMain.handle('studio',async(event,name,data)=>{
  if(event.sender!==win.webContents)throw Error('Source invalide');
  if(name==='update-status')return updates.status();
  if(name==='update-check')return updates.check();
  if(name==='update-download')return updates.download();
  if(name==='update-cancel')return updates.cancel();
  if(name==='update-install'){if(data?.revision!==project.revision)throw Error('Le projet a changé. Enregistrez avant de mettre à jour.');return updates.install();}
  if(updates.isInstalling)throw Error('Mise à jour en cours.');
  ipcInFlight++;try{
  if(name==='save'&&data?.importReceipt){
   const receipt=data.importReceipt,batch=intake.job;
   const result=await action(name,data);
   if(importReceipt&&batch?.id===receipt.id&&importReceipt.id===receipt.id){
    for(const [key,limit] of [['media',batch.completed.length],['documents',batch.documents.length]]){
     if(Number.isInteger(receipt[key])&&receipt[key]<=limit)importReceipt[key]=Math.max(importReceipt[key],receipt[key]);
    }
   }
   return result;
  }
  if(name==='account-status')return await connections.status(data?.refresh===true);
  if(name==='account-select')return await connections.select(data?.provider);
  if(name==='account-login')return await connections.login(data?.provider);
  if(name==='account-install')return await connections.install(data?.provider);
  if(name==='account-cancel')return await connections.cancel(data?.provider);
  if(name==='account-open-login')return await connections.reopen(data?.provider);
  if(name==='account-code')return await connections.submitCode(data?.provider,data?.code);
  if(name==='account-local')return await connections.configureLocal(data);
  if(name==='account-models')return await connections.refreshLocal();
  if(name==='close-ready'){
   if(assistantPreparation||assistant?.active||assistant?.job?.state==='running'||projectCommand)throw Error('Une opération est en cours.');
   await connections.close();closingApproved=true;win.close();return true
  }
  if(name==='launch'){if(!['blender','comfy','excalidraw','open-design'].includes(data.id))throw Error('Outil inconnu');return await new Promise((resolve,reject)=>{let log='';const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(resources(),'launch-tools.ps1'),'-Component',data.id,'-ComputeMode',hardware.mode==='cpu'?'Cpu':'Auto'],{windowsHide:true});child.stdout.on('data',d=>log=(log+d).slice(-2000));child.stderr.on('data',d=>log=(log+d).slice(-2000));child.on('error',reject);child.on('close',code=>code===0?resolve(true):reject(Error(log||'Ouverture interrompue')));})}
  if(name==='setup-assistant'){const r=await dialog.showOpenDialog(win,{title:'Dossier commun des projets',properties:['openDirectory','createDirectory']});if(r.canceled)return null;return await new Promise((resolve,reject)=>{const child=spawn('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(resources(),'connect-assistants.ps1'),'-Workspace',r.filePaths[0],'-StudioExe',process.execPath,'-Resources',resources()],{windowsHide:true});let out='';child.stdout.on('data',d=>out+=d);child.stderr.on('data',d=>out+=d);child.on('error',reject);child.on('exit',code=>code===0?resolve(out):reject(Error(out)))})}
  if(name==='add-skill'){const r=await dialog.showOpenDialog(win,{title:'Dossier contenant SKILL.md',properties:['openDirectory']});return r.canceled?null:await skillCatalog.add(r.filePaths[0])}
  if(name==='document-page')return await addDocumentPage(data);
  if(name==='pick-media'||name==='pick-folder'){const folder=name==='pick-folder';const r=await dialog.showOpenDialog(win,{title:folder?'Importer un dossier':'Importer des fichiers',...(folder?{}:{filters:[{name:'Tous les fichiers',extensions:['*']}]}),properties:folder?['openDirectory','multiSelections']:['openFile','multiSelections']});return r.canceled?null:startIntake(r.filePaths,data?.destination)}
  if(['import','project-save','project-save-as','project-clear','project-new'].includes(name))return await projectAction(name,data);
  if(name==='share'){const snapshot=structuredClone(project);const r=await dialog.showSaveDialog(win,{defaultPath:snapshot.name+'.motionpack',filters:[{name:'Projet avec médias',extensions:['motionpack']}]});if(r.canceled)return false;await archives.pack(r.filePath,snapshot,store,documents);return true}
  if(name==='export'){const r=await dialog.showSaveDialog(win,{defaultPath:project.name+'.mp4',filters:[{name:'Vidéo MP4',extensions:['mp4']}]});if(r.canceled)return null;render(r.filePath);return {output:r.filePath}}
  if(name==='production-reveal'){shell.showItemInFolder(path.join(studio.production.get(data.id).folder,'film.html'));return true}
  if(name==='work-reveal'){if(studio.job?.output)shell.showItemInFolder(studio.job.output);return true}
  if(name==='quality-open'){const item=data?.id?studio.production.get(data.id):await studio.action('quality-report');const folder=data?.id?path.join(item.folder,item.qualityFolder||'quality'):item?.folder;if(folder){const boundary=data?.id?item.folder:path.join(root,'checks'),relative=path.relative(boundary,path.resolve(folder));if(!relative||relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw Error('Dossier de rapport invalide');if(fs.lstatSync(folder).isSymbolicLink())throw Error('Dossier de rapport invalide');const realRelative=path.relative(fs.realpathSync(boundary),fs.realpathSync(folder));if(!realRelative||realRelative==='..'||realRelative.startsWith('..'+path.sep)||path.isAbsolute(realRelative))throw Error('Dossier de rapport invalide');const report=path.join(folder,'report.html');if(fs.existsSync(report)&&fs.lstatSync(report).isSymbolicLink())throw Error('Rapport invalide');if(fs.existsSync(report))await shell.openPath(report);else shell.showItemInFolder(path.join(folder,'report.json'))}return true}
  if(name==='export-delivery'){const format=data?.format==='gif'?'gif':'mp4';const r=await dialog.showSaveDialog(win,{defaultPath:project.name+'.'+format,filters:[{name:format==='gif'?'Animation GIF':'Vidéo MP4',extensions:[format]}]});if(r.canceled)return null;if(studio.busy()||job?.state==='running')throw Error('Un rendu est déjà en cours.');let last;try{last=JSON.parse(fs.readFileSync(path.join(root,'last-export.json')))}catch{}if(last?.state!=='done'||last.revision!==project.revision||!fs.existsSync(last.output)){const draft=await render(path.join(root,'exports',Date.now()+'.mp4'));if(draft.state!=='done')throw Error(draft.error||'Export annulé')}return await studio.deliver(data,r.filePath)}
  if(name==='reveal'){if(job?.state==='done')shell.showItemInFolder(job.output);return true}
  return await action(name,data);
  }finally{ipcInFlight--;}
 });win.on('close',e=>{if(updates?.isInstalling&&!closingApproved){e.preventDefault();return}if(!closingApproved&&!process.env.MOTION_SMOKE){e.preventDefault();if(studio.busy()||job?.state==='running'||importBusy()||connections?.installing||assistant.job?.state==='running'||assistant.job?.stopping){dialog.showMessageBox(win,{type:'info',message:'Une opération est en cours. Annulez-la ou attendez sa fin avant de fermer.'});return}send({type:'closing'})}});await win.loadFile(path.join(__dirname,'ui/index.html'));await serve();void hardware.scan().catch(()=>{});if(!process.env.MOTION_TEST_HOME&&!process.env.MOTION_SMOKE)void connections.status(true).catch(()=>{});if(!process.env.MOTION_TEST_HOME&&!process.env.MOTION_SMOKE)updates.start();
 if(process.env.MOTION_SMOKE){await smoke()}
});
autoUpdater?.on('before-quit-for-update',()=>{if(updates?.isInstalling)closingApproved=true;});
app.on('before-quit',e=>{if(updates?.isInstalling&&!closingApproved)e.preventDefault();});
app.on('will-quit',()=>{diagnostic('quit');updates?.stop();void connections?.close();});
app.on('window-all-closed',()=>{server?.close();app.quit()});
}
async function smoke(){try{
 const p=initial();p.scenes=p.scenes.slice(0,1);p.scenes[0].duration=1;p.fps=24;save(p,project.revision);await new Promise(r=>setTimeout(r,500));
 await win.webContents.capturePage().then(img=>fs.writeFileSync(path.join(root,'ui.png'),img.toPNG()));
 const j=await render(path.join(root,'smoke.mp4'));if(j.state!=='done')throw Error(j.error);atomic(path.join(root,'smoke-result.json'),{ok:true,job:j});app.exit(0)
 }catch(e){atomic(path.join(root,'smoke-result.json'),{ok:false,error:e.stack});app.exit(1)}}
