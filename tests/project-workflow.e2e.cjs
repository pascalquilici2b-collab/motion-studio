'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),{_electron}=require('playwright');
const model='qwen3.5:fixture';
const content={reformulation:'Résumé',direction:'Papier',audio:'',scenes:[{title:'Plan',description:'Papier',motion:'Pliage',duration:4,screenText:'',audio:'',sourceIds:[]}]};
(async()=>{
 const dir=path.join(process.env.MOTION_QA_ROOT||path.join(root,'qa'),'projects-'+Date.now()),home=path.join(dir,'profile'),file=path.join(dir,'test.motion');
 fs.mkdirSync(home,{recursive:true});
 let calls=0,app;
 const server=http.createServer((req,res)=>{
  let raw='';req.on('data',b=>raw+=b);req.on('end',()=>{
   if(req.url==='/api/tags')return res.end(JSON.stringify({models:[{name:model}]}));
   if(req.url!=='/api/chat')return res.writeHead(404).end();
   calls++;const body=JSON.parse(raw);assert.equal(body.model,model);assert.equal(body.think,false);
   if(calls===1){void app.evaluate(()=>globalThis.qaLocalChild.kill());return;}
   res.end(JSON.stringify({message:{role:'assistant',content:JSON.stringify(content)},done:true,done_reason:'stop'}));
  });
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 fs.writeFileSync(path.join(home,'assistant-settings.json'),JSON.stringify({version:1,selected:'local',local:{engine:'ollama',model,url:'http://127.0.0.1:'+server.address().port}}));
 const env={...process.env,MOTION_TEST_HOME:home,MOTION_TEST_HIDE:'1'};delete env.ELECTRON_RUN_AS_NODE;
 try{
  app=await _electron.launch({executablePath:env.MOTION_EXE||require('electron'),args:env.MOTION_EXE?[]:[path.join(__dirname,'context-montage.e2e.cjs'),'--context-source-host'],env,timeout:120000});
  const page=await app.firstWindow(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.setBackgroundThrottling(false));
  page.setDefaultTimeout(45000);
  await page.waitForFunction(()=>typeof document.getElementById('newProject').onclick==='function');
  await app.evaluate(({dialog,utilityProcess},file)=>{
   dialog.showOpenDialog=async()=>({filePaths:[file]});
   dialog.showSaveDialog=async()=>({filePath:file});
   const fork=utilityProcess.fork;
   utilityProcess.fork=(...args)=>{const child=fork.apply(utilityProcess,args);if(args[0].endsWith('local-worker.cjs'))globalThis.qaLocalChild=child;return child;};
  },file);
  const loaded=name=>page.waitForFunction(name=>!ProjectUI.busy&&document.getElementById('projectName').value===name,name);
  const submit=()=>page.locator('.project-form button[type=submit]').click();
  await page.locator('#projectName').fill('Papier');await page.locator('#prompt').fill('Pliage sur papier');
  await page.locator('#generateBtn').click();
  await page.waitForFunction(()=>jobs.assistant?.state==='error',null,{timeout:160000});
  assert.match(await page.locator('.storyboard-error').textContent(),/local/);assert.equal(calls,1);
  await page.locator('.storyboard-footer').getByRole('button',{name:'Régénérer'}).click();
  await page.waitForFunction(()=>jobs.assistant?.state==='done'&&document.querySelector('.storyboard-scene')&&!document.querySelector('.storyboard-editor').disabled);
  assert.equal(calls,2);
  await page.locator('.storyboard-footer').getByRole('button',{name:'Fermer'}).click();
  await page.locator('#saveProject').click();await page.waitForFunction(()=>!ProjectUI.busy);
  assert.equal(JSON.parse(fs.readFileSync(file)).savedScenario.content.reformulation,'Résumé');
  await page.locator('#newProject').click();await page.locator('#newProjectName').fill('Séquence');await submit();await loaded('Séquence');
  assert.equal(await page.locator('#prompt').inputValue(),'');
  assert.equal(await page.locator('#storyboardBtn').isVisible(),false);
  await page.locator('#importBtn').click();await loaded('Papier');assert.equal(await page.locator('#storyboardBtn').isVisible(),true);
  await page.locator('#projectName').fill('Renommé');await page.keyboard.press('Control+s');await page.waitForFunction(()=>!ProjectUI.busy);
  assert.equal(JSON.parse(fs.readFileSync(file)).name,'Renommé');
  const folder=path.join(dir,'inputs');fs.mkdirSync(folder);fs.writeFileSync(path.join(folder,'Source.txt'),'Texte de référence');
  fs.copyFileSync(path.join(root,'tests/fixtures/media/pattern.jpg'),path.join(folder,'Papier.jpg'));
  await app.evaluate(({dialog},folder)=>{dialog.showOpenDialog=async()=>({filePaths:[folder]});},folder);
  console.log('Project file reopened');await page.locator('#contextAdd').click();await page.getByRole('button',{name:'Dossier',exact:true}).click();
  await page.waitForFunction(()=>p.contextMedia.length===1&&p.documents.length===1&&!dirty&&!savePromise);
  console.log('Imported');if(await page.locator('#modal').evaluate(d=>d.open))await page.locator('#closeModal').click();
  await page.locator('#contextMedia').getByRole('button',{name:'Ajouter Papier.jpg au montage'}).click();
  await page.locator('#contextDocuments').getByRole('button',{name:'Ajouter Source.txt au montage'}).click();
  await page.waitForFunction(()=>!dirty&&!savePromise);
  console.log('Shared roles');await page.locator('#clearProject').click();await page.locator('#clearMedia').uncheck();await submit();
  await page.waitForFunction(()=>!ProjectUI.busy&&!p.contextMedia.length&&!p.documents.length&&p.media.length===1&&p.compositionDocuments.length===1);
  await page.locator('#undo').click();await page.waitForFunction(()=>p.contextMedia.length===1&&!document.getElementById('modal').open);
  await page.locator('#clearProject').click();await submit();
  await page.waitForFunction(()=>!ProjectUI.busy&&![...p.media,...p.contextMedia,...p.documents,...p.compositionDocuments].length);
  assert.equal(await page.evaluate(async()=>(await studio.call('media-list')).length),1);
  assert.equal(await page.evaluate(async()=>(await studio.call('document-list')).length),1);
  assert.ok(fs.existsSync(path.join(folder,'Papier.jpg')));assert.deepEqual(errors,[]);
  await page.screenshot({path:path.join(dir,'project-controls.png')});
  console.log('OK · local child termination, retry, save, new, open, shortcut, import, clear, undo and originals');
 }finally{
  if(app)await app.evaluate(({app})=>{setImmediate(()=>app.exit(0));return true;}).catch(()=>{});
  server.closeAllConnections();server.close();
 }
})().catch(err=>{console.error(err);process.exitCode=1;});
