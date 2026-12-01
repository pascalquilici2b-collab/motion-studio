const { _electron:electron }=require('playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{spawnSync,spawn}=require('node:child_process');
const root=path.resolve(__dirname,'..'),data=process.env.MOTION_QA_DIR||path.join(root,'qa',String(Date.now()));fs.mkdirSync(data,{recursive:true});
async function main(){
 const env={...process.env,MOTION_TEST_HOME:data,MOTION_TEST_HIDE:'1'};delete env.ELECTRON_RUN_AS_NODE;
 const app=await electron.launch({executablePath:process.env.MOTION_EXE||require('electron'),args:process.env.MOTION_EXE?[]:[root],env,timeout:60000});
 const page=await app.firstWindow(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 const shot=async name=>{const b=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));fs.writeFileSync(path.join(data,name),Buffer.from(b,'base64'))};
 const call=(name,data)=>page.evaluate(({name,data})=>window.studio.call(name,data),{name,data});
 try{
  await page.locator('#projectName').waitFor();await page.waitForFunction(()=>document.querySelectorAll('#scenes button').length===1);
  await shot('atelier.png');
  assert.equal(await page.evaluate(()=>typeof require),'undefined');
  await page.locator('#title').fill('Une idée\nqui prend forme.');await page.waitForFunction(()=>document.getElementById('saved').dataset.state==='saved');
  let state=await call('get');assert.equal(state.project.scenes[0].title,'Une idée\nqui prend forme.');
  const cfg=JSON.parse(fs.readFileSync(path.join(data,'bridge.json'))),url=`http://127.0.0.1:${cfg.port}/call`;
  const api=async(name,data,headers={})=>{const res=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+cfg.token,'Content-Type':'application/json',...headers},body:JSON.stringify({name,data})});return {status:res.status,body:await res.json()}};
  assert.equal((await api('get',{}, {Authorization:'Bearer wrong'})).status,403);
  assert.equal((await api('get',{}, {Origin:'https://example.com'})).status,403);
  assert.equal((await api('install',{id:'blender'})).status,400);
  const original=structuredClone(state.project);const next=structuredClone(original);next.scenes[0].subtitle='Mis à jour par le connecteur';
  const update=await api('save',{project:next,revision:original.revision});assert.equal(update.status,200);
  await page.waitForFunction(()=>document.getElementById('subtitle').value==='Mis à jour par le connecteur');
  assert.equal((await api('save',{project:original,revision:original.revision})).status,400);
  assert.equal((await call('get')).project.scenes[0].subtitle,'Mis à jour par le connecteur');
  assert.equal(fs.readdirSync(path.join(data,'conflicts')).length,1);
  await page.locator('#prompt').fill('Une animation en papier avec voix et sous-titres');
  await page.waitForFunction(()=>document.querySelectorAll('#routing input:checked').length===6);assert.match(await page.locator('#routing').innerText(),/Papier/);
  const catalog=await call('catalog');for(const id of ['direction','timing','quality','papercraft','blender','remotion','materials','captions'])assert.ok(catalog.find(x=>x.id===id),id);
  assert.ok((await call('skill',{id:'papercraft'})).text.length>500);
  
  // Automatic selection, persistent overrides, complete catalogue, accessible tooltips.
  assert.ok(await page.locator('#routing input[data-module="sound"]').isChecked());
  await page.locator('#routing input[data-module="sound"]').uncheck();
  await page.locator('#skillsBtn').click();await page.getByRole('searchbox').fill('Animation web');
  await page.locator('#modal input[data-module="gsap-core"]').check();
  await page.locator('#modal').getByRole('button',{name:'À propos de Animation web',exact:true}).click();
  assert.match(await page.locator('#tooltip').innerText(),/GSAP/);assert.equal(await page.locator('#tooltip').evaluate(e=>e.matches(':popover-open')),true);
  await shot('competences.png');await page.keyboard.press('Escape');
  assert.equal(await page.locator('#tooltip').evaluate(e=>e.matches(':popover-open')),false);
  assert.equal(await page.locator('#modal').evaluate(e=>e.open),true);
  await page.getByRole('button',{name:'Terminé',exact:true}).click();
  await page.locator('#prompt').fill('Une animation en papier avec voix, sous-titres et logo');
  await page.waitForFunction(()=>document.querySelector('#routing input[data-module="brand"]')?.checked);
  assert.equal(await page.locator('#routing input[data-module="sound"]').isChecked(),false);
  assert.equal(await page.locator('#routing input[data-module="gsap-core"]').isChecked(),true);
  assert.equal(await page.evaluate(()=>document.fonts.check('600 16px "Source Sans 3"')),true);
  assert.match(await page.evaluate(()=>getComputedStyle(document.body).fontFamily),/Source Sans 3/);
  await page.locator('#briefInfo').focus();await page.keyboard.press('Escape');
await page.waitForFunction(()=>document.getElementById('saved').dataset.state==='saved');
  assert.ok((await call('get')).project.modules.length>4);
  const savedSelection=(await call('get')).project;assert.equal(savedSelection.moduleOverrides.sound,false);assert.equal(savedSelection.moduleOverrides['gsap-core'],true);
  await page.reload();await page.waitForFunction(()=>document.querySelector('#routing input[data-module="gsap-core"]')?.checked);
  assert.equal(await page.locator('#routing input[data-module="sound"]').isChecked(),false);

  const seek=await page.evaluate(()=>{const canvas=document.createElement('canvas');canvas.width=640;canvas.height=360;MotionFilm.draw(canvas,p,2);const a=canvas.toDataURL();MotionFilm.draw(canvas,p,1.9666667);MotionFilm.draw(canvas,p,2);return a===canvas.toDataURL()});assert.equal(seek,true);
  await page.locator('#settingsBtn').click();assert.match(await page.locator('#modalBody').innerText(),/Blender/);assert.ok(!(await page.locator('#modalBody').innerText()).includes('Scènes et objets 3D'));
  await page.getByRole('button',{name:'À propos de Blender',exact:true}).click();await shot('outils.png');await page.keyboard.press('Escape');await page.locator('#closeModal').click();
  await page.locator('#connectBtn').click();await page.locator('#modal summary').click();assert.match(await page.locator('#modalBody').innerText(),/motion-studio/);await page.locator('#closeModal').click();
  await page.locator('#projectName').focus();await shot('atelier-prepare.png');
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1050,720));
  await page.waitForTimeout(200);await shot('compact.png');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1440,920));
  // MCP framing and a real tool call against this app, not a mocked endpoint.
  const bridge=process.env.MOTION_EXE?path.join(path.dirname(process.env.MOTION_EXE),'resources','bridge.cjs'):path.join(root,'bridge.cjs');
  const child=spawn(process.env.MOTION_EXE||process.execPath,[bridge],{env:{...env,...(process.env.MOTION_EXE?{ELECTRON_RUN_AS_NODE:'1'}:{})},windowsHide:true});let buf='';
  const responses=new Promise((resolve,reject)=>{const timer=setTimeout(()=>{child.kill();reject(Error('MCP timeout'))},15000);child.stdout.on('data',d=>{buf+=d;if(buf.trim().split('\n').length>=3){clearTimeout(timer);child.kill();resolve(buf.trim().split('\n').map(l=>JSON.parse(l)))}});child.on('error',reject)});
  for(const req of [{id:1,method:'initialize',params:{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'test',version:'1'}}},{id:2,method:'tools/list'},{id:3,method:'tools/call',params:{name:'studio_get_project',arguments:{}}}])child.stdin.write(JSON.stringify({jsonrpc:'2.0',...req})+'\n');
  const mcp=await responses;assert.equal(mcp.find(x=>x.id===2).result.tools.length,16);assert.ok(!mcp.find(x=>x.id===3).result.isError);
  // All three styles, 3 seconds/72 frames; captures exercise the packaged encoder.
  state=await call('get');const film=state.project;film.scenes=['editorial','paper','orbit'].map((style,i)=>({...structuredClone(film.scenes[0]),id:'style-'+i,duration:1,style}));film.fps=24;film.resolution=720;await call('save',{project:film,revision:film.revision});
  const job=await call('render');const deadline=Date.now()+120000;while(Date.now()<deadline){const check=(await call('get')).job;if(['done','error'].includes(check?.state))break;await new Promise(r=>setTimeout(r,200))}
  const finished=(await call('get')).job;assert.equal(finished.state,'done',finished.error);fs.copyFileSync(finished.output,path.join(data,'demo.mp4'));
  const ff=process.env.MOTION_EXE?path.join(path.dirname(process.env.MOTION_EXE),'resources','app.asar.unpacked','node_modules','ffmpeg-static','ffmpeg.exe'):require('ffmpeg-static');
  const decode=spawnSync(ff,['-v','error','-i',finished.output,'-f','null','-'],{encoding:'utf8'});assert.equal(decode.status,0,decode.stderr);
  const info=spawnSync(ff,['-i',finished.output],{encoding:'utf8'}).stderr;assert.match(info,/1280x720/);assert.match(info,/24 fps/);assert.match(info,/Duration: 00:00:03.00/);
  assert.deepEqual(errors,[]);fs.writeFileSync(path.join(data,'result.json'),JSON.stringify({ok:true,catalog:catalog.length,seek:true,auth:true,conflict:true,mcp:true,render:finished,errors,checks:['édition sauvegardée','mise à jour via connecteur','conflit conservé','origine et jeton vérifiés','routage et options','seek déterministe','MCP réel','MP4 3 secondes, 72 frames, 1280x720'],info},null,2));
  if(await page.locator('#modal').evaluate(e=>e.open))await page.locator('#closeModal').click();await page.locator('#title').fill('Sauvegarde avant fermeture');await app.close();
  assert.equal(JSON.parse(fs.readFileSync(path.join(data,'project.json'))).scenes[0].title,'Sauvegarde avant fermeture');console.log(JSON.stringify({ok:true,data}));
 }catch(e){console.error(e);await shot('failure.png').catch(()=>{});await app.evaluate(({app})=>app.exit(1)).catch(()=>{});process.exitCode=1}
}main().catch(e=>{console.error(e);process.exitCode=1});
