'use strict';
// Real renderer + Store + IPC. Only AssistantJob is synthetic: no CLI/model call.
// MOTION_EXE selects a packaged build. Without it, an isolated source host uses
// NODE_PATH for dependencies, without modifying the canonical source tree.
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
if(process.versions.electron&&process.type==='browser'&&process.argv.includes('--storyboard-source-host')){
 require('node:module').Module._initPaths();
 const {app}=require('electron');app.getAppPath=()=>root;app.getVersion=()=>require('../package.json').version;
 require('../main.cjs');
}else{
 const {_electron}=require('playwright'),assert=require('node:assert/strict');
 (async()=>{
  const data=path.join(root,'qa','storyboard-'+Date.now());fs.mkdirSync(data,{recursive:true});
  const env={...process.env,MOTION_TEST_HOME:data,MOTION_TEST_HIDE:'1'};delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.MOTION_EXE||require('electron'),args:process.env.MOTION_EXE?[]:[__filename,'--storyboard-source-host'],env,timeout:180000});
  let page;
  const bounded=async task=>{let timer;try{return await Promise.race([task,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Diagnostic timed out')),3000);})]);}finally{clearTimeout(timer);}};
  const diagnostics=async error=>{
   const read=file=>{try{return JSON.parse(fs.readFileSync(file,'utf8'));}catch(e){return {error:e.message};}};
   const report={capturedAt:new Date().toISOString(),error:error?.stack||null,project:read(path.join(data,'project.json')),history:[],renderer:null,assistant:null};
   const history=path.join(data,'history');if(fs.existsSync(history))report.history=fs.readdirSync(history).filter(f=>/^\d+\.json$/.test(f)).sort((a,b)=>parseInt(a)-parseInt(b)).map(file=>({file,project:read(path.join(history,file))}));
   try{report.renderer=await bounded(page.evaluate(()=>({trace:globalThis.storyboardTrace,project:structuredClone(p),generation,editEpoch,dirty,saving:!!savePromise,job:structuredClone(jobs.assistant)})));}catch(e){report.renderer={error:e.message};}
   try{report.assistant=await bounded(app.evaluate(()=>globalThis.storyboardTest));}catch(e){report.assistant={error:e.message};}
   const file=path.join(data,'ordering.json');fs.writeFileSync(file,JSON.stringify(report,null,2));
   if(error)console.error('STORYBOARD_ORDERING '+JSON.stringify(report));
   console.log(JSON.stringify({ordering:file,storedRevision:report.project.revision,storedTitles:report.project.scenes?.map(s=>s.title),rendererRevision:report.renderer?.project?.revision,job:report.renderer?.job,receipts:report.assistant?.trace?.filter(e=>e.type==='save-receipt').map(e=>({id:e.id,revision:e.project.revision,titles:e.project.scenes.map(s=>s.title)}))}));
  };
  try{
   page=await app.firstWindow();page.setDefaultTimeout(90000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.waitForFunction(()=>document.getElementById('projectName').value);
   const call=(name,data)=>page.evaluate(({name,data})=>studio.call(name,data),{name,data});
   // Poll IPC from Node: Playwright's injected poller treats a Promise as truthy.
   const waitJob=async(id,state)=>{
    const deadline=Date.now()+90000;let job;
    do{
     job=await call('assistant-job');
     if(job?.id===id){if(job.state===state)return job;if(['done','error','cancelled'].includes(job.state))throw Error('Unexpected assistant completion: '+JSON.stringify({expected:{id,state},job}));}
    }while(Date.now()<deadline);
    throw Error('Assistant wait timed out: '+JSON.stringify({expected:{id,state},job}));
   };
   await app.evaluate(({app})=>{
    const requireApp=process.getBuiltinModule('module').createRequire(app.getAppPath()+'/package.json');
    const {AssistantJob}=requireApp('./assistant.cjs');
    const {Connections}=requireApp('./connections.cjs');
    Connections.prototype.ready=async function(provider){return {provider:provider||this.settings.selected};};
    globalThis.storyboardTest={calls:[],trace:[],next:'success',serial:0};
    AssistantJob.prototype.run=function(project,store,skills,save,roots,options={}){
     if(this.active)throw Error('Synthetic job still active');
     const test=globalThis.storyboardTest,outcome=test.next;test.next='success';
     test.calls.push({mode:options.mode,planContext:structuredClone(options.planContext||null),approved:structuredClone(options.approvedStoryboard||null),project:structuredClone(project)});
     const signal=new AbortController(),active={signal,timer:null},job=this.job={id:'synthetic-'+(++test.serial),mode:options.mode,state:'running',stage:options.mode==='storyboard'?'preparation':'creation',progress:0,revision:project.revision};this.active=active;
     test.calls.at(-1).id=job.id;
     const trace=(type,detail={})=>test.trace.push({type,at:Date.now(),id:job.id,...structuredClone(detail)});
     const emit=()=>{trace('job',{job});this.notify({type:'assistant',job:{...job}});};emit();
     if(outcome==='hold')return job;
     const complete=async()=>{
      try{
       if(signal.signal.aborted)return;if(outcome==='error')throw Error('Échec synthétique de préparation');
       if(options.mode==='storyboard'){
        const previous=options.planContext?.previous;
        const content=previous?structuredClone(previous):{
         reformulation:'Présenter un objet en deux plans courts : révéler sa forme, puis afficher un message final. Conserver un rythme calme et une lecture claire.',
         direction:'Fond sombre, formes simples et typographie Source Sans 3. Un seul accent clair, cadrage fixe et espace autour du sujet.',
         audio:'Silence volontaire. Aucun son ni voix à produire.',
         scenes:[{title:'Révélation',description:'Un disque clair apparaît au centre du cadre sombre.',motion:'Apparition progressive, puis maintien du cadrage.',duration:3,screenText:'Une idée prend forme',audio:'Silence.',sourceIds:[]},{title:'Message final',description:'Le disque laisse place à un titre centré.',motion:'Fondu court entre les deux compositions.',duration:3,screenText:'Passons à la suite',audio:'Silence.',sourceIds:[]}]
        };
        if(previous)content.reformulation='Proposition révisée : '+(options.planContext.feedback||previous.reformulation);
        Object.assign(job,await options.onStoryboard(content,structuredClone(project),signal.signal));
       }else{
        if(!options.approvedStoryboard)throw Error('Creation without approved storyboard');
        const next=structuredClone(project);
        next.scenes=options.approvedStoryboard.scenes.map((scene,i)=>({id:'approved-'+i,kind:'title',style:'editorial',title:scene.screenText,subtitle:'',duration:scene.duration}));
        trace('save-request',{expectedRevision:project.revision,project:next});
        const saved=await save(next,project.revision);job.revision=saved.revision;trace('save-receipt',{project:saved});
       }
       if(signal.signal.aborted)return;job.state='done';job.progress=100;
      }catch(e){if(signal.signal.aborted)return;job.state='error';job.error=e.message;}
      finally{if(this.active===active)this.active=null;if(!signal.signal.aborted)emit();}
     };
     if(outcome==='manual')globalThis.completeStoryboardTest={id:job.id,run:complete};
     else active.timer=setTimeout(complete,150);
     return job;
    };
    AssistantJob.prototype.cancel=function(){if(!this.active)return;this.active.signal.abort();clearTimeout(this.active.timer);this.active=null;this.job.state='cancelled';this.notify({type:'assistant',job:{...this.job}});};
   });
   await page.evaluate(()=>{
    const trace=globalThis.storyboardTrace=[];
    const record=(type,detail={})=>trace.push({type,at:Date.now(),revision:p?.revision,titles:p?.scenes?.map(s=>s.title),generation,editEpoch,dirty,saving:!!savePromise,...detail});
    const originalChanged=changed,originalFlush=flush,originalLoad=loadProject;
    changed=function(...args){record('changed',{stack:new Error().stack});return originalChanged(...args);};
    flush=function(...args){record('flush-start');const result=originalFlush(...args);result.then(()=>record('flush-end'),e=>record('flush-error',{error:e.message}));return result;};
    loadProject=function(value){record('load-start',{incomingRevision:value.revision,incomingTitles:value.scenes.map(s=>s.title)});const result=originalLoad(value);result.then(()=>record('load-end'),e=>record('load-error',{error:e.message}));return result;};
    studio.on(event=>{if(['project','assistant'].includes(event.type))record('event',{event:structuredClone(event)});});
   });
   await page.locator('#projectName').fill('Scénario · vérification UI');
   await page.locator('#prompt').fill('Présenter un objet en deux plans, six secondes, fond sombre et sans son.');
   await page.locator('#provider').selectOption('codex',{force:true});await page.locator('#creationMode').selectOption('edit');
   await page.waitForFunction(()=>document.getElementById('saved').dataset.state==='saved');
   const original=(await call('get')).project;
   const panel=()=>page.getByRole('dialog',{name:'Scénario',exact:true});
   const close=()=>page.locator('#closeModal').click();
   const create=()=>panel().getByRole('button',{name:'Créer la vidéo',exact:true});
   const waitReady=()=>page.waitForFunction(()=>{const b=[...document.querySelectorAll('#modalBody button')].find(b=>b.textContent==='Créer la vidéo');return b&&!b.disabled;});
   const modes=()=>app.evaluate(()=>globalThis.storyboardTest.calls.map(c=>c.mode));
   await page.getByRole('button',{name:'Préparer',exact:true}).click();
   await panel().getByLabel('Reformulation complète',{exact:true}).waitFor();await waitReady();
   assert.deepEqual(await modes(),['storyboard']);assert.deepEqual((await call('get')).project.scenes,original.scenes);
   assert.match(await panel().getByLabel('Reformulation complète',{exact:true}).inputValue(),/deux plans/);
   await panel().getByLabel('Reformulation complète',{exact:true}).fill('Présenter précisément deux compositions sombres, puis terminer par le texte validé.');
   await panel().getByLabel('Description du plan 1',{exact:true}).fill('Un disque net, centré, avec de larges marges.');
   await panel().getByLabel('Texte à l’écran · plan 1',{exact:true}).fill('Texte validé');
   await panel().getByLabel('Modifications demandées',{exact:true}).fill('Conserver le texte validé et ralentir l’apparition.');
   await panel().getByRole('button',{name:'Régénérer',exact:true}).click();await waitReady();
   assert.deepEqual(await modes(),['storyboard','storyboard']);assert.deepEqual((await call('get')).project.scenes,original.scenes);
   assert.equal(await panel().getByLabel('Texte à l’écran · plan 1',{exact:true}).inputValue(),'Texte validé');
   const previous=(await call('storyboard-get')).draft;
   const heldId=await app.evaluate(()=>{globalThis.storyboardTest.next='hold';return 'synthetic-'+(globalThis.storyboardTest.serial+1);});await panel().getByRole('button',{name:'Régénérer',exact:true}).click();
   await waitJob(heldId,'running');
   assert.equal(await panel().getByRole('progressbar',{name:'Préparation du scénario',exact:true}).getAttribute('value'),null);
   await panel().getByRole('button',{name:'Annuler la préparation',exact:true}).click();await waitReady();
   assert.equal((await call('storyboard-get')).draft.id,previous.id);assert.equal((await modes()).filter(m=>m!=='storyboard').length,0);
   await app.evaluate(()=>{globalThis.storyboardTest.next='error';});await panel().getByRole('button',{name:'Régénérer',exact:true}).click();
   await panel().getByRole('alert').filter({hasText:'Échec synthétique'}).waitFor();await waitReady();
   assert.equal((await call('storyboard-get')).draft.id,previous.id);assert.equal(await panel().getByLabel('Texte à l’écran · plan 1',{exact:true}).inputValue(),'Texte validé');
   await close();await page.getByRole('button',{name:'Scénario',exact:true}).click();await waitReady();
   await panel().getByLabel('Modifications demandées',{exact:true}).fill('Conserver cette proposition.');await panel().getByRole('button',{name:'Régénérer',exact:true}).click();await waitReady();
   await page.evaluate(()=>{document.getElementById('modalBody').scrollTop=0;});
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].show());
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   const screenshot=await app.evaluate(async({BrowserWindow})=>{
    const image=await BrowserWindow.getAllWindows()[0].webContents.capturePage(),bitmap=image.toBitmap(),colors=new Set(),step=Math.max(4,Math.floor(bitmap.length/10000)*4);
    for(let i=0;i<bitmap.length;i+=step)colors.add(bitmap.subarray(i,i+3).toString('hex'));
    return {png:image.toPNG().toString('base64'),size:image.getSize(),colors:colors.size};
   });
   assert.ok(screenshot.size.width>=1000&&screenshot.size.height>=600,'native client-area capture dimensions');assert.ok(screenshot.colors>8,'native capture must contain painted UI');
   const preview=path.join(data,'scenario.png');fs.writeFileSync(preview,Buffer.from(screenshot.png,'base64'));
   const creationId=await app.evaluate(()=>'synthetic-'+(globalThis.storyboardTest.serial+1));
   await create().click();await page.getByRole('dialog',{name:'Opérations',exact:true}).waitFor();
   const completed=await waitJob(creationId,'done');assert.equal(completed.mode,'edit');
   const rendered=(await call('get')).project;await page.evaluate(({project,completed})=>globalThis.storyboardTrace.push({type:'assert-project',at:Date.now(),completed,project}),{project:rendered,completed});assert.equal(rendered.scenes[0].title,'Texte validé');assert.equal(rendered.scenes.reduce((n,s)=>n+s.duration,0),6);assert.equal(rendered.revision,completed.revision);
   assert.equal((await modes()).filter(m=>m!=='storyboard').length,1);
   await close();await page.getByRole('button',{name:'Scénario',exact:true}).click();
   await panel().getByText('Le projet a changé. Régénérez le scénario avant de créer la vidéo.',{exact:true}).waitFor();assert.equal(await create().isDisabled(),true);
   await panel().getByRole('button',{name:'Régénérer',exact:true}).click();await waitReady();assert.equal(await create().isDisabled(),false);assert.equal((await modes()).filter(m=>m!=='storyboard').length,1);
   // Completion cannot reopen a closed dialog. Reopening fetches the latest.
   const deferredId=await app.evaluate(()=>{globalThis.storyboardTest.next='manual';return 'synthetic-'+(globalThis.storyboardTest.serial+1);});await panel().getByRole('button',{name:'Régénérer',exact:true}).click();
   await waitJob(deferredId,'running');await close();
   assert.equal(await page.locator('#modal').evaluate(d=>d.open),false);
   await app.evaluate(async(_,id)=>{const pending=globalThis.completeStoryboardTest;if(pending?.id!==id)throw Error('Missing deferred storyboard job '+id);delete globalThis.completeStoryboardTest;await pending.run();},deferredId);
   await waitJob(deferredId,'done');
   assert.equal(await page.locator('#modal').evaluate(d=>d.open),false);
   await page.getByRole('button',{name:'Scénario',exact:true}).click();await waitReady();
   assert.deepEqual(errors,[]);
   const result={ok:true,preview,checks:['prepare-only','full-reformulation','edit/save','regenerate-only','cancel','failure-preservation','approved-create','stale','late-completion','native-capture'],limitation:'Synthetic assistant callbacks; no model, generated-media quality or private project tested.'};
   fs.writeFileSync(path.join(data,'result.json'),JSON.stringify(result,null,2));await diagnostics();console.log(JSON.stringify(result));
  }catch(e){console.error(e.stack||e);await diagnostics(e).catch(error=>console.error('Diagnostic: '+error.message));console.error('Artifacts: '+data);throw e;}
  finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
 })().catch(e=>{console.error(e);process.exitCode=1;});
}
