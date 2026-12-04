'use strict';
// Packaged application, real updater/HTTP/checksum, isolated cache. The installer handoff is a spy.
const {_electron}=require('playwright'),fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto'),assert=require('node:assert/strict');
(async()=>{
 if(!process.env.MOTION_EXE)throw Error('MOTION_EXE must identify the packaged app');
 const root=path.resolve(__dirname,'..'),data=path.join(root,'qa','updates-'+Date.now());fs.mkdirSync(data,{recursive:true});
 const payload=Buffer.from('NON EXECUTABLE UPDATE TEST\n'.repeat(40000)),sha=crypto.createHash('sha512').update(payload).digest('base64');
 let badHash=false,holdDownload=true,requests=0,downloadRequests=0;
 const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://127.0.0.1');requests++;
  if(url.pathname==='/latest.yml'){res.setHeader('Content-Type','text/yaml');const sha512=badHash?Buffer.alloc(64).toString('base64'):sha;res.end(JSON.stringify({version:'99.0.0',files:[{url:'Motion-Studio-Setup.exe',sha512,size:payload.length}],path:'Motion-Studio-Setup.exe',sha512,releaseDate:new Date().toISOString()}));return;}
  if(url.pathname!=='/Motion-Studio-Setup.exe'){res.writeHead(404);res.end();return;}
  const hold=holdDownload;downloadRequests++;res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':payload.length});let offset=0;
  const timer=setInterval(()=>{if(hold&&offset>=16384)return;if(offset>=payload.length){clearInterval(timer);res.end();return;}res.write(payload.subarray(offset,offset+16384));offset+=16384},15);res.on('close',()=>clearInterval(timer));
 });await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const env={...process.env,MOTION_TEST_HOME:data,MOTION_TEST_HIDE:'1'};delete env.ELECTRON_RUN_AS_NODE;
 let app;
 try{
  app=await _electron.launch({executablePath:process.env.MOTION_EXE,args:[],env,timeout:180000});const page=await app.firstWindow();page.setDefaultTimeout(45000);
  await page.waitForFunction(()=>document.getElementById('projectName').value);
  const call=(name,data)=>page.evaluate(({name,data})=>studio.call(name,data),{name,data});
  await app.evaluate(({app},{data,url})=>{
   const require=process.getBuiltinModule('module').createRequire(app.getAppPath()+'/package.json');
   const engine=require(app.getAppPath()+'/node_modules/electron-updater').autoUpdater;
   Object.defineProperty(engine.app,'baseCachePath',{value:data+'/update-cache'});
   engine.setFeedURL({provider:'generic',url});
   engine.quitAndInstall=(...args)=>{require('node:fs').writeFileSync(data+'/install-request.json',JSON.stringify({args,project:JSON.parse(require('node:fs').readFileSync(data+'/project.json','utf8'))}));};
  },{data,url:'http://127.0.0.1:'+server.address().port+'/'});
  console.log('Update app ready');
  assert.equal(requests,0,'isolated tests must not start a background check');
  const cfg=JSON.parse(fs.readFileSync(path.join(data,'bridge.json'),'utf8'));
  for(const name of ['update-check','update-download','update-install']){const r=await fetch('http://127.0.0.1:'+cfg.port+'/call',{method:'POST',headers:{Authorization:'Bearer '+cfg.token,'Content-Type':'application/json'},body:JSON.stringify({name,data:{revision:0}})});assert.equal(r.status,400);}
  assert.equal(requests,0);
  assert.equal((await call('update-check')).state,'available');assert.equal(downloadRequests,0);
  await page.getByRole('button',{name:/Mises? à jour|Mise à jour disponible/}).first().click();
  await page.getByRole('button',{name:'Télécharger',exact:true}).click();
  for(let i=0;i<200&&downloadRequests===0;i++)await new Promise(r=>setTimeout(r,25));
  assert.ok(downloadRequests>0,'cancellation must interrupt a real response');
  await page.locator('#modal').getByRole('button',{name:'Annuler',exact:true}).click();
  await page.waitForFunction(async()=> (await studio.call('update-status')).state==='available');assert.equal(fs.existsSync(path.join(data,'install-request.json')),false);
  holdDownload=false;console.log('Cancellation passed');
  badHash=true;await call('update-check');assert.equal((await call('update-download')).state,'error');assert.equal(fs.existsSync(path.join(data,'install-request.json')),false);
  console.log('Checksum refusal passed');
  badHash=false;await call('update-check');assert.equal((await call('update-download')).state,'ready');
  assert.equal((await call('update-status')).version,'99.0.0');
  await page.getByRole('button',{name:'Fermer',exact:true}).click();
  await page.locator('#projectName').fill('Projet conservé après mise à jour');
  await page.getByRole('button',{name:/Mises? à jour|Mise à jour disponible/}).first().click();
  await call('hardware-status');
  await page.getByRole('button',{name:'Enregistrer et redémarrer',exact:true}).click();
  for(let i=0;i<100&&!fs.existsSync(path.join(data,'install-request.json'));i++)await new Promise(r=>setTimeout(r,50));
  const installed=JSON.parse(fs.readFileSync(path.join(data,'install-request.json'),'utf8'));assert.deepEqual(installed.args,[false,true]);assert.equal(installed.project.name,'Projet conservé après mise à jour');
  assert.equal((await call('update-status')).state,'installing');await assert.rejects(call('media-import',{paths:[]}));
  fs.writeFileSync(path.join(data,'report.json'),JSON.stringify({ok:true,requests,downloadRequests,checks:['manual-download','cancel','checksum-refusal','verified-download','save-before-install','restart-handoff-spy','http-blocked','mutations-blocked'],limitation:'Test installer never executed; handoff is mocked.'},null,2));console.log(JSON.stringify({ok:true,data}));
 }catch(error){console.error('Update scenario failed:',error);throw error;}finally{if(app){await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}server.closeAllConnections();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1});
