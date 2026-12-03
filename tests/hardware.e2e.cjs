'use strict';
const {_electron}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{
 const root=path.resolve(__dirname,'..'),data=path.join(root,'qa','hardware-'+Date.now());fs.mkdirSync(data,{recursive:true});
 const env={...process.env,MOTION_TEST_HOME:data,MOTION_TEST_HIDE:'1'};delete env.ELECTRON_RUN_AS_NODE;
 const app=await _electron.launch({executablePath:process.env.MOTION_EXE||require('electron'),args:process.env.MOTION_EXE?[]:[root],env,timeout:180000});
 try{
  const page=await app.firstWindow();page.setDefaultTimeout(180000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.waitForFunction(()=>document.getElementById('projectName').value);
  const call=(name,data)=>page.evaluate(({name,data})=>studio.call(name,data),{name,data});
  const before=structuredClone((await call('get')).project);
  await page.getByRole('button',{name:'Atelier',exact:true}).click();
  await page.getByRole('button',{name:'Configuration',exact:true}).click();
  const select=page.getByRole('combobox',{name:'Calcul ComfyUI',exact:true});await select.waitFor();
  const report=await call('hardware-status');assert.ok(report.cpu.logicalCores>0);assert.ok(report.memory.totalBytes>0);assert.ok(['auto','cpu'].includes(report.settings.comfyMode));
  assert.ok(await page.getByText('Stockage libre',{exact:true}).isVisible());assert.ok(await page.getByText('Processeur',{exact:true}).first().isVisible());
  await select.selectOption('cpu');await page.waitForFunction(()=>document.getElementById('machineMode')?.value==='cpu'&&!document.getElementById('machineMode').disabled);
  assert.equal((await call('hardware-status')).profile.comfyBackend,'cpu');
  assert.equal(JSON.parse(fs.readFileSync(path.join(data,'hardware-settings.json'),'utf8')).comfyMode,'cpu');
  assert.deepEqual((await call('get')).project,before);
  await page.getByRole('button',{name:'Actualiser',exact:true}).click();await page.getByRole('button',{name:'Fermer',exact:true}).click();
  await page.getByRole('button',{name:/^Style visuel/}).click();await page.getByRole('radio',{name:'Automatique',exact:true}).waitFor();
  await call('hardware-status');assert.equal(await page.locator('#modalTitle').innerText(),'Styles');
  await page.getByRole('button',{name:'Fermer',exact:true}).click();
  const cfg=JSON.parse(fs.readFileSync(path.join(data,'bridge.json'),'utf8'));
  const response=await fetch('http://127.0.0.1:'+cfg.port+'/call',{method:'POST',headers:{Authorization:'Bearer '+cfg.token,'Content-Type':'application/json'},body:JSON.stringify({name:'hardware-settings',data:{comfyMode:'auto'}})});
  assert.equal(response.status,400);assert.equal((await call('hardware-status')).settings.comfyMode,'cpu');
  await page.getByRole('button',{name:'Atelier',exact:true}).click();await page.getByRole('button',{name:'Configuration',exact:true}).click();await select.waitFor();await select.selectOption('auto');
  await page.waitForFunction(()=>document.getElementById('machineMode')?.value==='auto'&&!document.getElementById('machineMode').disabled);
  assert.equal((await call('hardware-status')).settings.comfyMode,'auto');assert.deepEqual((await call('get')).project,before);
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].show());
  await page.waitForFunction(()=>document.getElementById('modalTitle')?.textContent==='Configuration');
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const screenshot=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));fs.writeFileSync(path.join(data,'configuration.png'),Buffer.from(screenshot,'base64'));
  assert.deepEqual(errors,[]);fs.writeFileSync(path.join(data,'report.json'),JSON.stringify({ok:true,hardware:report,checks:['machine','settings','project-preservation','stale-modal','bridge-read-only','ui']},null,2));
  console.log(JSON.stringify({ok:true,folder:data,graphics:report.gpus.map(x=>x.name),backend:report.profile.comfyBackend}));
 }finally{await app.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
