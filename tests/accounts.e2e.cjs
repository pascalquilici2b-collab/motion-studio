'use strict';
// Real renderer/IPC, isolated profile. All account, installation and local-model
// operations are synthetic; no credentials, external browser or model is used.
const fs=require('node:fs'),path=require('node:path'),root=path.resolve(__dirname,'..');
if(process.versions.electron&&process.type==='browser'&&process.argv.includes('--accounts-source-host')){
 require('node:module').Module._initPaths();const {app}=require('electron');app.getAppPath=()=>root;app.getVersion=()=>require('../package.json').version;require('../main.cjs');
}else{
 const {_electron}=require('playwright'),assert=require('node:assert/strict');
 (async()=>{
  const data=path.join(root,'qa','accounts-'+Date.now());fs.mkdirSync(data,{recursive:true});const env={...process.env,MOTION_TEST_HOME:data,MOTION_TEST_HIDE:'1'};delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.MOTION_EXE||require('electron'),args:process.env.MOTION_EXE?[]:[__filename,'--accounts-source-host'],env,timeout:180000});
  try{
   const page=await app.firstWindow();page.setDefaultTimeout(45000);const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.waitForFunction(()=>document.getElementById('projectName').value);
   await app.evaluate(({app,BrowserWindow,shell})=>{
    const requireApp=process.getBuiltinModule('module').createRequire(app.getAppPath()+'/package.json'),{Connections}=requireApp('./connections.cjs');
    const fixture=globalThis.accountFixture={calls:[],opens:[],external:[],codeReceived:false,state:{selected:'claude',providers:{claude:{state:'disconnected'},codex:{state:'missing'},local:{state:'unknown',models:[]}},local:{engine:'ollama',url:'http://127.0.0.1:11434',model:''},busy:false}};
    const copy=()=>structuredClone(fixture.state),emit=()=>{const status=copy();for(const window of BrowserWindow.getAllWindows())window.webContents.send('update',{type:'accounts',status});return status;},record=(name,args)=>fixture.calls.push({name,args});
    fixture.emit=emit;shell.openExternal=async url=>{fixture.external.push(url);throw Error('Real browser opening forbidden in account UI test');};
    Connections.prototype.status=async function(){record('status');return copy();};
    Connections.prototype.select=function(id){record('select',{provider:id});if(fixture.state.busy)throw Error('Connexion en cours');fixture.state.selected=id;return emit();};
    Connections.prototype.login=async function(id){record('login',{provider:id});fixture.state.providers[id]={state:'connecting',loginUrl:'https://auth.example.invalid/'+id};fixture.state.busy=true;fixture.opens.push(id);return emit();};
    Connections.prototype.reopen=async function(id){record('reopen',{provider:id});fixture.opens.push(id);return true;};
    Connections.prototype.cancel=async function(id){record('cancel',{provider:id});fixture.state.providers[id||fixture.state.selected]={state:'disconnected'};fixture.state.busy=false;return emit();};
    Connections.prototype.install=async function(id){record('install',{provider:id});fixture.state.providers[id]={state:'installing',progress:null};fixture.state.busy=true;return emit();};
    Connections.prototype.submitCode=async function(id,code){record('code',{provider:id});if(code!=='synthetic-code')throw Error('Synthetic code refused');fixture.codeReceived=true;fixture.state.providers[id]={state:'connected'};fixture.state.busy=false;return emit();};
    Connections.prototype.configureLocal=async function(config){record('local',config);fixture.state.local=structuredClone(config);fixture.state.providers.local={state:config.model?'connected':'disconnected',models:[{id:'fixture-small',label:'Modèle synthétique'}]};return emit();};
    Connections.prototype.refreshLocal=async function(){record('models');fixture.state.providers.local={state:fixture.state.local.model?'connected':'disconnected',models:[{id:'fixture-small',label:'Modèle synthétique'}]};return emit();};
    Connections.prototype.ready=async function(){throw Error('No assistant may run in account UI test');};
   });
   await page.reload();await page.waitForFunction(()=>document.getElementById('projectName').value);
   const call=(name,data)=>page.evaluate(({name,data})=>studio.call(name,data),{name,data});
   const poll=async(read,predicate,label)=>{const deadline=Date.now()+45000;let last;do{last=await read();if(predicate(last))return last;}while(Date.now()<deadline);throw Error(label+' timed out: '+JSON.stringify(last));};
   const state=()=>call('account-status'),menu=page.getByRole('dialog',{name:'Comptes IA',exact:true});
   await page.locator('#projectName').fill('Projet conservé · comptes synthétiques');await page.evaluate(()=>flush());const project=(await call('get')).project;
   await page.locator('#accountsBtn').click();await menu.waitFor();assert.equal(await page.getByLabel('Claude',{exact:true}).isChecked(),true);
   await menu.getByRole('button',{name:'Se connecter',exact:true}).click();await poll(state,s=>s.providers.claude.state==='connecting','login started');
   await page.waitForFunction(()=>document.getElementById('accountsState').textContent==='Connexion en cours…');assert.equal(await menu.getByLabel('ChatGPT',{exact:true}).isDisabled(),true);
   await menu.getByRole('button',{name:'Ouvrir la connexion',exact:true}).click();
   await app.evaluate(()=>{const f=globalThis.accountFixture;f.state.providers.claude.needsCode=true;f.emit();});
   const code=menu.getByLabel('Code de connexion',{exact:true});await code.fill('synthetic-code');assert.equal(await code.getAttribute('type'),'password');await menu.getByRole('button',{name:'Valider le code',exact:true}).click();
   await poll(state,s=>s.providers.claude.state==='connected','login confirmed');await page.waitForFunction(()=>document.getElementById('accountsState').textContent==='Connexion réussie');assert.equal(await code.inputValue(),'');
   await menu.getByLabel('ChatGPT',{exact:true}).check();await poll(state,s=>s.selected==='codex','ChatGPT selected');await menu.getByRole('button',{name:'Installer et se connecter',exact:true}).click();
   const progress=menu.getByRole('progressbar',{name:'Installation de l’assistant'});await progress.waitFor();assert.equal(await progress.getAttribute('value'),null);
   await app.evaluate(()=>{const f=globalThis.accountFixture;f.state.providers.codex.progress=42;f.emit();});await page.waitForFunction(()=>document.querySelector('#accountsMenu progress').value===42);
   await menu.getByRole('button',{name:'Annuler',exact:true}).click();await poll(state,s=>!s.busy&&s.providers.codex.state==='disconnected','install cancelled');
   await menu.getByLabel('IA locale',{exact:true}).check();await poll(state,s=>s.selected==='local','local selected');await menu.getByRole('button',{name:'Actualiser',exact:true}).click();
   await menu.getByLabel('Modèle local',{exact:true}).selectOption('fixture-small');await menu.getByRole('button',{name:'Appliquer',exact:true}).click();await poll(state,s=>s.local.model==='fixture-small','model saved');
   assert.equal(await page.locator('#provider').inputValue(),'local');assert.deepEqual((await call('get')).project,project);
   await menu.getByRole('button',{name:'Fermer les comptes IA',exact:true}).click();assert.equal(await page.locator('#accountsBtn').evaluate(n=>n===document.activeElement),true);
   await page.reload();await page.waitForFunction(()=>document.getElementById('provider').value==='local');assert.deepEqual((await call('get')).project,project);
   await page.getByRole('button',{name:'Style visuel : Automatique',exact:true}).click();const title=await page.locator('#modalTitle').textContent();
   await app.evaluate(()=>{const f=globalThis.accountFixture;f.state.providers.local={state:'error',error:'Moteur synthétique indisponible',models:[]};f.emit();});
   assert.equal(await page.locator('#modalTitle').textContent(),title);assert.equal(await menu.isVisible(),false);await page.locator('#closeModal').click();
   await page.locator('#accountsBtn').click();await menu.getByRole('alert').filter({hasText:'Moteur synthétique indisponible'}).waitFor();
   await menu.getByLabel('Claude',{exact:true}).check();await poll(state,s=>s.selected==='claude','Claude restored');assert.deepEqual((await call('get')).project,project);
   if(process.env.MOTION_QA_CAPTURE==='1'){
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].show());
    const png=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));fs.writeFileSync(path.join(data,'accounts.png'),Buffer.from(png,'base64'));
   }
   const evidence=await app.evaluate(()=>{const {calls,opens,external,codeReceived}=globalThis.accountFixture;return {calls,opens,external,codeReceived};});
   assert.deepEqual(evidence.external,[]);assert.equal(evidence.codeReceived,true);assert.equal(evidence.opens.length,2);assert.equal(evidence.calls.filter(c=>c.name==='install').length,1);assert.deepEqual(errors,[]);
   const result={ok:true,checks:['provider-menu','browser-handoff-spy','masked-code','confirmed-login','explicit-install','measured-progress','cancel','local-model-choice','project-preserved','selection-reload','background-error-modal-guard','keyboard-focus'],limitation:'Account/authentication/installation/model services simulated. No real account, download or model call.',...evidence};fs.writeFileSync(path.join(data,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({ok:true,data,checks:result.checks}));
  }catch(error){console.error(error.stack||error);fs.writeFileSync(path.join(data,'failure.json'),JSON.stringify({error:error.stack||String(error)},null,2));console.error('Account QA artifacts: '+data);throw error;}
  finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
 })().catch(error=>{console.error(error);process.exitCode=1;});
}
