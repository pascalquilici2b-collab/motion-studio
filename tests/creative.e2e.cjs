'use strict';
const {_electron}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process'),readline=require('node:readline');
async function checkBridge(root,env){
 const file=process.env.MOTION_EXE?path.join(path.dirname(process.env.MOTION_EXE),'resources','bridge.cjs'):path.join(root,'bridge.cjs');
 const child=spawn(process.env.MOTION_EXE||process.execPath,[file],{env:{...env,ELECTRON_RUN_AS_NODE:'1'},windowsHide:true,stdio:['pipe','pipe','pipe']});
 const pending=new Map();let sequence=0,stopped=null;
 const rejectAll=e=>{stopped=e;for(const entry of pending.values()){clearTimeout(entry.timer);entry.reject(e);}pending.clear();};
 child.on('error',rejectAll);child.on('exit',code=>rejectAll(Error('MCP exited: '+code)));child.stdin.on('error',rejectAll);child.stderr.resume();
 const lines=readline.createInterface({input:child.stdout});lines.on('line',line=>{try{const m=JSON.parse(line),entry=pending.get(m.id);if(entry){clearTimeout(entry.timer);pending.delete(m.id);m.error?entry.reject(Error(m.error.message)):entry.resolve(m.result);}}catch(e){rejectAll(e);}});
 const rpc=(method,params)=>new Promise((resolve,reject)=>{if(stopped)return reject(stopped);const id=++sequence,timer=setTimeout(()=>{pending.delete(id);reject(Error('MCP timeout: '+method));},45000);pending.set(id,{resolve,reject,timer});child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');});
 try{
  const init=await rpc('initialize',{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'creative-check',version:'1'}});
  assert.equal(init.serverInfo.version,require('../package.json').version);
  const list=await rpc('tools/list',{});for(const name of ['studio_creative_catalog','studio_creative_direction'])assert.ok(list.tools.some(t=>t.name===name));
  const read=async name=>{const r=await rpc('tools/call',{name,arguments:{}});assert.ok(!r.isError,JSON.stringify(r));return JSON.parse(r.content[0].text);};
  assert.equal((await read('studio_creative_catalog')).styles.length,8);
  assert.equal((await read('studio_creative_direction')).style.id,'kinetic');
 }finally{rejectAll(Error('MCP test ended'));lines.close();child.kill();}
}
(async()=>{
 const root=path.resolve(__dirname,'..'),data=path.join(root,'qa','creative-'+Date.now());fs.mkdirSync(data,{recursive:true});
 const env={...process.env,MOTION_TEST_HOME:data,MOTION_TEST_HIDE:'1'};delete env.ELECTRON_RUN_AS_NODE;
 const app=await _electron.launch({executablePath:process.env.MOTION_EXE||require('electron'),args:process.env.MOTION_EXE?[]:[root],env,timeout:180000});
 let page;try{
  page=await app.firstWindow();page.setDefaultTimeout(20000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.waitForFunction(()=>document.getElementById('projectName').value);
  const call=(name,data)=>page.evaluate(({name,data})=>studio.call(name,data),{name,data});
  let project=(await call('get')).project;project.brief='Animation de données';project.moduleOverrides={'musical-motion':false};
  await call('save',{project,revision:project.revision});await page.waitForFunction(()=>document.querySelector('#prompt').value==='Animation de données');
  const before=structuredClone((await call('get')).project);
  await page.getByRole('button',{name:/^Style visuel/}).focus();await page.keyboard.press('Space');
  await page.getByRole('radio',{name:'Automatique',exact:true}).waitFor();
  assert.equal(await page.getByRole('radio').count(),9);
  await page.getByRole('radio',{name:'Schéma technique',exact:true}).check();
  await page.getByLabel('Consignes visuelles',{exact:true}).fill('Conserver les traits larges.');
  await page.getByRole('button',{name:'Choisir',exact:true}).click();
  await page.waitForFunction(()=>!document.getElementById('modal').open);
  project=(await call('get')).project;assert.equal(project.creativeDirection.styleId,'blueprint');assert.equal(project.creativeDirection.notes,'Conserver les traits larges.');
  assert.deepEqual(project.scenes,before.scenes);assert.deepEqual(project.moduleOverrides,before.moduleOverrides);assert.equal(project.accent,before.accent);
  await page.locator('#prompt').fill('Un personnage en papier');await page.locator('#prompt').press('Tab');
  await page.waitForFunction(()=>document.getElementById('saved').dataset.state==='saved');
  assert.equal((await call('creative-context')).style.id,'blueprint');
  await page.reload();await page.waitForFunction(()=>document.querySelector('#creativeBtn')?.getAttribute('aria-label')?.includes('Schéma technique'));
  const portable=path.join(data,'style.motionpack');
  await app.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file});dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},portable);
  assert.equal(await call('share'),true);project=(await call('get')).project;
  project.creativeDirection={styleId:'pixel',notes:''};await call('save',{project,revision:project.revision});
  project=(await call('get')).project;await call('import',{expectedRevision:project.revision});
  assert.equal((await call('get')).project.creativeDirection.styleId,'blueprint');
  await page.waitForFunction(()=>document.querySelector('#creativeBtn')?.getAttribute('aria-label')?.includes('Schéma technique'));
  await page.getByRole('button',{name:/^Style visuel/}).click();
  await page.getByRole('radio',{name:'Typographie cinétique',exact:true}).check();
  await page.getByLabel('Appliquer la palette',{exact:true}).check();
  await page.getByRole('button',{name:'Choisir',exact:true}).click();await page.waitForFunction(()=>!document.getElementById('modal').open);
  project=(await call('get')).project;const style=(await call('creative-catalog')).styles.find(s=>s.id==='kinetic');assert.equal(project.accent,style.palette.accent);
  await page.getByRole('button',{name:/^Style visuel/}).click();
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].show());
  await page.waitForTimeout(100);
  const png=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
  fs.writeFileSync(path.join(data,'styles.png'),Buffer.from(png,'base64'));
  await page.getByRole('button',{name:'Références',exact:true}).click();const referenceButtons=page.getByRole('region',{name:'Références',exact:true}).getByRole('button',{name:/^Ouvrir /});assert.equal(await referenceButtons.count(),8);
  // Capture navigation, never launch a real browser in the test.
  await app.evaluate(({shell})=>{globalThis.creativeOpened=[];shell.openExternal=async url=>globalThis.creativeOpened.push(url);});
  await referenceButtons.first().click();
  await app.evaluate(async()=>{for(let i=0;i<100&&!globalThis.creativeOpened.length;i++)await new Promise(r=>setTimeout(r,20));});
  assert.deepEqual(await app.evaluate(()=>globalThis.creativeOpened),['https://github.com/yihui-dev/awesome-opus5-5-videos']);
  await assert.rejects(call('reference-open',{id:'file:///secret'}),/Référence inconnue/);
  await page.getByRole('button',{name:'Fermer',exact:true}).click();
  // A concurrent edit must not be overwritten by a stale style modal.
  await page.getByRole('button',{name:/^Style visuel/}).click();await page.getByRole('radio',{name:'Pixel',exact:true}).check();
  project=(await call('get')).project;project.name='Modifié ailleurs';await call('save',{project,revision:project.revision});
  await page.getByRole('button',{name:'Choisir',exact:true}).click();await page.getByText('Le projet a changé. Fermez puis rouvrez Styles avant de choisir.',{exact:true}).waitFor();
  assert.equal((await call('get')).project.creativeDirection.styleId,'kinetic');await page.getByRole('button',{name:'Fermer',exact:true}).click();
  const contract=await call('render-contract',{settings:{seconds:2,heroMinWidth:0}});assert.equal(contract.creativeDirection.style.id,'kinetic');assert.match(contract.instructions,/beatPulse/);
  project=(await call('get')).project;project.fps=24;project.resolution=720;await call('save',{project,revision:project.revision});project=(await call('get')).project;
  const html=`<!doctype html><html><head><style>body{margin:0;overflow:hidden}canvas{display:block}</style></head><body><canvas id="c"></canvas><script src="vendor/motion-math.js"></script><script>
const c=document.getElementById('c'),x=c.getContext('2d');c.width=innerWidth;c.height=innerHeight;
window.renderAt=t=>{const pulse=MotionMath.beatPulse(t,120,0,6),gain=MotionMath.envelope(t,[[0,.3],[1,1],[2,.3]]),cue=MotionMath.cue(t,.25,1.75);x.fillStyle='#19191e';x.fillRect(0,0,c.width,c.height);x.fillStyle='#e5ff55';x.beginPath();x.arc(c.width/2,c.height/2,80+pulse*45,0,7);x.fill();x.fillStyle='#f7f5ef';x.fillRect(c.width*.15,c.height*.8,c.width*.7*gain,12);if(cue.active){x.fillStyle='#f7f5ef';x.fillRect(c.width*.15,c.height*.15,c.width*.7*cue.progress,20)}};window.__ready=true;
</script></body></html>`;
  const film=await call('production-create',{revision:project.revision,name:'Rythme original',html,settings:{seconds:2,bpm:120,heroMinWidth:0},score:[0,12,24,36].map((frame,i)=>({frame,midi:60+i*2,durationFrames:8,gain:.15}))});
  await call('production-render',{id:film.id});let job;
  for(let i=0;i<1200;i++){job=await call('production-job');if(job.state!=='running')break;await page.waitForTimeout(250);}
  assert.equal(job.state,'done',job.error);assert.equal(job.report.seek.match,true);
  const {probe}=require('../media.cjs'),info=await probe(job.output);assert.equal(info.streams.find(s=>s.codec_type==='video').nb_frames,'48');assert.equal(info.streams.find(s=>s.codec_type==='audio').codec_name,'aac');
  const library=await call('catalog');for(const id of ['character-direction','musical-motion'])assert.ok(library.some(s=>s.id===id));
  for(const id of ['character-direction','musical-motion'])assert.ok((await call('skill',{id})).text.length>100);
  await checkBridge(root,env);
  assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(data,'result.json'),JSON.stringify({ok:true,styles:8,references:8,portable:true,conflictProtected:true,frames:48,audio:'aac',seek:true,mcp:true},null,2));
  await app.close();console.log(JSON.stringify({ok:true,data}));
 }catch(e){if(page){const image=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64')).catch(()=>null);if(image)fs.writeFileSync(path.join(data,'failure.png'),Buffer.from(image,'base64'));}await app.evaluate(({app})=>app.exit(1)).catch(()=>{});throw e;}
})().catch(e=>{console.error(e);process.exitCode=1;});
