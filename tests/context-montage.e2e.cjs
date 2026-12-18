'use strict';
const fs=require('node:fs'),path=require('node:path'),root=path.resolve(__dirname,'..');
if(process.versions.electron&&process.type==='browser'&&process.argv.includes('--context-source-host')){
 require('node:module').Module._initPaths();const {app}=require('electron');app.getAppPath=()=>root;app.getVersion=()=>require('../package.json').version;require('../main.cjs');
}else{
 const {_electron}=require('playwright'),assert=require('node:assert/strict'),{ZipFile}=require('yazl');
 const poll=async(read,ready,label)=>{const end=Date.now()+90000;let value;do{value=await read();if(ready(value))return value;await new Promise(r=>setTimeout(r,80));}while(Date.now()<end);throw Error(label+': '+JSON.stringify(value));};
 function pdf(){
  const stream='BT /F1 14 Tf 50 750 Td (MOTION CONTEXT PDF) Tj ET',objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`];
  let result='%PDF-1.4\n',offsets=[0];for(let i=0;i<objects.length;i++){offsets.push(Buffer.byteLength(result));result+=`${i+1} 0 obj\n${objects[i]}\nendobj\n`;}const start=Buffer.byteLength(result);
  return Buffer.from(result+`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
 }
 (async()=>{
  const data=path.join(process.env.MOTION_QA_ROOT||path.join(root,'qa'),'context-montage-'+Date.now()),profile=path.join(data,'profile'),contextFolder=path.join(data,'references'),compositionFolder=path.join(data,'composition');
  fs.mkdirSync(contextFolder,{recursive:true});fs.mkdirSync(compositionFolder,{recursive:true});
  fs.writeFileSync(path.join(contextFolder,'Brief.txt'),'Titre du document\nExtrait original de référence.');fs.copyFileSync(path.join(root,'tests/fixtures/media/pattern-alpha.png'),path.join(contextFolder,'Reference.png'));
  const zip=new ZipFile();zip.addBuffer(Buffer.from('Note de contexte uniquement.'),'Note.md');zip.addFile(path.join(root,'tests/fixtures/media/pattern.jpg'),'Reference-zip.jpg');
  await new Promise((resolve,reject)=>{const out=fs.createWriteStream(path.join(contextFolder,'References.zip'));out.on('close',resolve);out.on('error',reject);zip.outputStream.on('error',reject);zip.outputStream.pipe(out);zip.end();});
  fs.writeFileSync(path.join(compositionFolder,'Texte.txt'),'Texte de montage\nÀ afficher uniquement sur demande.');fs.writeFileSync(path.join(compositionFolder,'Pages.pdf'),pdf());fs.copyFileSync(path.join(root,'tests/fixtures/media/pattern-alpha.webp'),path.join(compositionFolder,'Montage.webp'));
  const env={...process.env,MOTION_TEST_HOME:profile,MOTION_TEST_HIDE:'1'};delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.MOTION_EXE||require('electron'),args:process.env.MOTION_EXE?[]:[__filename,'--context-source-host'],env,timeout:180000});
  let page;const errors=[];
  try{
   page=await app.firstWindow();page.setDefaultTimeout(45000);page.on('pageerror',e=>errors.push(e.message));await page.waitForFunction(()=>typeof document.getElementById('contextAdd').onclick==='function');
   const call=(name,data)=>page.evaluate(({name,data})=>studio.call(name,data),{name,data}),project=async()=>(await call('get')).project;
   const close=async()=>{if(await page.locator('#modal').evaluate(d=>d.open))await page.locator('#closeModal').click();};
   const save=()=>page.waitForFunction(()=>document.getElementById('saved').dataset.state==='saved');
   const pickFolder=async(section,folder)=>{
    const before=(await call('intake-job'))?.id;
    await app.evaluate(({dialog},folder)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[folder]});},folder);
    await page.locator(section==='context'?'#contextAdd':'#compositionAdd').click();await page.getByRole('button',{name:'Dossier',exact:true}).click();
    const job=await poll(()=>call('intake-job'),j=>j&&j.id!==before&&j.state!=='running','folder import');assert.equal(job.state,'done',JSON.stringify(job.errors));assert.equal(job.destination,section);await close();await save();return job;
   };
   console.log('Context UI ready');const initial=await project(),contextJob=await pickFolder('context',contextFolder);
   console.log('Context folder imported');assert.equal(contextJob.completed.length,2);assert.equal(contextJob.documents.length,2);
   let p=await poll(project,p=>p.contextMedia.length===2&&p.documents.length===2,'context saved');
   assert.deepEqual(p.media,initial.media);assert.equal(p.compositionDocuments.length,0);assert.deepEqual(p.scenes,require('../core.cjs').validate(initial).scenes);
   assert.equal(await page.locator('#contextCount').textContent(),'2 documents · 2 médias');assert.equal(await page.locator('#library .asset-card').count(),0);
   const docs=await call('document-list'),assets=await call('media-list'),brief=docs.find(d=>d.name==='Brief.txt'),note=docs.find(d=>d.name==='Note.md'),ref=assets.find(a=>a.name==='Reference.png'),zipRef=assets.find(a=>a.name==='Reference-zip.jpg');
   fs.writeFileSync(path.join(contextFolder,'Brief.txt'),'Changed on disk after snapshot.');assert.match((await call('document-info',{id:brief.id})).textContent,/Extrait original/);
   await page.getByRole('button',{name:'À propos du contexte',exact:true}).click();assert.match(await page.locator('#tooltip').textContent(),/sans suivi automatique/);await page.keyboard.press('Escape');
   await page.locator('#contextDocuments').getByRole('button',{name:'Ajouter Brief.txt au montage',exact:true}).click();
   await page.locator('#contextMedia').getByRole('button',{name:'Ajouter Reference.png au montage',exact:true}).click();await save();p=await project();
   assert.ok(p.contextMedia.includes(ref.id)&&p.media.includes(ref.id));assert.ok(p.documents.includes(brief.id)&&p.compositionDocuments.includes(brief.id));assert.equal(p.scenes.length,initial.scenes.length);
   await page.locator('#contextDocuments').getByRole('button',{name:'Retirer Brief.txt du contexte',exact:true}).click();await page.locator('#contextMedia').getByRole('button',{name:'Retirer Reference.png du contexte',exact:true}).click();await save();
   p=await project();assert.ok(!p.documents.includes(brief.id)&&p.compositionDocuments.includes(brief.id));assert.ok(!p.contextMedia.includes(ref.id)&&p.media.includes(ref.id));assert.ok((await call('media-list')).some(a=>a.id===ref.id));assert.match((await call('document-info',{id:brief.id})).textContent,/Extrait original/);
   await page.getByRole('tab',{name:'Documents',exact:true}).click();await page.locator('#documents').getByRole('button',{name:'Ajouter Brief.txt au contexte',exact:true}).click();await save();
   console.log('Context role transfer checked');const compositionJob=await pickFolder('composition',compositionFolder);assert.equal(compositionJob.completed.length,1);assert.equal(compositionJob.documents.length,2);
   p=await poll(project,p=>compositionJob.documents.every(id=>p.compositionDocuments.includes(id)),'composition saved');assert.equal(p.documents.length,2);assert.deepEqual(p.contextMedia,[zipRef.id]);assert.equal(p.scenes.length,initial.scenes.length);
   const allDocs=await call('document-list'),visual=allDocs.find(d=>d.name==='Texte.txt'),pdfDoc=allDocs.find(d=>d.name==='Pages.pdf');
   await page.getByRole('tab',{name:'Documents',exact:true}).click();await page.locator('#documents').getByRole('button',{name:'Ajouter Texte.txt au contexte',exact:true}).click();await page.locator('#documents').getByRole('button',{name:'Retirer Texte.txt du montage',exact:true}).click();await save();
   p=await project();assert.ok(p.documents.includes(visual.id)&&!p.compositionDocuments.includes(visual.id));
   await page.locator('#contextDocuments').getByRole('button',{name:'Retirer Note.md du contexte',exact:true}).click();await save();assert.equal(await page.locator('#contextDocuments').getByRole('button',{name:'Ouvrir Note.md',exact:true}).count(),0);assert.ok((await call('document-list')).some(d=>d.id===note.id));
   await page.locator('#documents').getByRole('button',{name:'Ouvrir Brief.txt',exact:true}).click();const modal=page.locator('#modal');await modal.getByLabel('Titre',{exact:true}).fill('Titre modifiable');await modal.getByLabel('Extrait',{exact:true}).fill('Extrait choisi explicitement.');await modal.getByRole('button',{name:'Insérer le texte',exact:true}).click();await save();
   p=await project();assert.equal(p.scenes.length,initial.scenes.length+1);assert.equal(p.scenes.at(-1).title,'Titre modifiable');assert.equal(p.scenes.at(-1).subtitle,'Extrait choisi explicitement.');
   await page.locator('#inspector').getByLabel('Titre',{exact:true}).fill('Titre corrigé après insertion');await save();assert.equal((await project()).scenes.at(-1).title,'Titre corrigé après insertion');
   await page.getByRole('tab',{name:'Documents',exact:true}).click();await page.locator('#documents').getByRole('button',{name:'Ouvrir Pages.pdf',exact:true}).click();await modal.getByLabel('Page PDF',{exact:true}).fill('1.5');await modal.getByRole('button',{name:'Ajouter la page',exact:true}).click();await modal.getByText('Choisissez un numéro de page entier valide.',{exact:true}).waitFor();assert.equal((await project()).scenes.length,initial.scenes.length+1);
   await modal.getByLabel('Page PDF',{exact:true}).fill('1');await modal.getByRole('button',{name:'Ajouter la page',exact:true}).click();await poll(project,p=>p.scenes.length===initial.scenes.length+2,'PDF page insertion');await page.waitForFunction(()=>!document.getElementById('modal').open);await save();
   p=await project();assert.equal(p.scenes.at(-1).kind,'media');assert.ok(p.media.includes(p.scenes.at(-1).sourceId));assert.ok(p.compositionDocuments.includes(pdfDoc.id));assert.ok(!p.documents.includes(pdfDoc.id));
   console.log('Text and PDF added');
   // Native role-tab keyboard behavior stays independent from the context section.
   await page.locator('#mediaTab').focus();await page.keyboard.press('ArrowRight');assert.equal(await page.locator('#documentsTab').getAttribute('aria-selected'),'true');await page.keyboard.press('End');assert.equal(await page.locator('#scenesTab').getAttribute('aria-selected'),'true');await page.keyboard.press('Home');assert.equal(await page.locator('#mediaTab').getAttribute('aria-selected'),'true');
   // A real dropped file goes to the section under the pointer, not the current tab.
   const dropPath=path.join(data,'Drop.txt');fs.writeFileSync(dropPath,'Document déposé dans le contexte.');await page.evaluate(()=>{const input=document.createElement('input');input.type='file';input.id='dropFixture';input.hidden=true;document.body.append(input);});await page.locator('#dropFixture').setInputFiles(dropPath);
   await page.evaluate(()=>{const transfer=new DataTransfer();transfer.items.add(document.getElementById('dropFixture').files[0]);document.getElementById('contextPanel').dispatchEvent(new DragEvent('drop',{dataTransfer:transfer,bubbles:true,cancelable:true}));});
   await poll(project,p=>p.documents.length===3,'context drop saved');await close();const dropped=(await call('document-list')).find(d=>d.name==='Drop.txt');assert.ok((await project()).documents.includes(dropped.id));assert.ok(!(await project()).compositionDocuments.includes(dropped.id));
   console.log('Context drop checked');
   // Share and restore every role, including context-only media and visual-only documents.
   const pack=path.join(data,'shared.motionpack');await save();const before=await project();await app.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file});},pack);await page.locator('#shareBtn').click();await poll(async()=>fs.existsSync(pack)&&fs.statSync(pack).size,n=>n>1000,'archive');
   await page.locator('#contextMedia').getByRole('button',{name:'Retirer Reference-zip.jpg du contexte',exact:true}).click();await page.locator('#projectName').fill('Après partage');await save();await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},pack);await page.locator('#importBtn').click();
   await poll(project,p=>p.name===before.name&&p.contextMedia.includes(zipRef.id),'restored archive');await page.waitForFunction(()=>document.getElementById('projectName').value==='Nouveau projet');p=await project();for(const key of ['media','documents','contextMedia','compositionDocuments','scenes'])assert.deepEqual(p[key],before[key],key+' restored');
   for(const id of before.documents.concat(before.compositionDocuments))assert.ok((await call('document-info',{id})).textContent.length>0);const originals=await call('media-list');for(const id of [...before.media,...before.contextMedia])assert.ok(originals.some(a=>a.id===id));
   await page.locator('#contextDocuments').getByRole('button',{name:'Retirer Drop.txt du contexte',exact:true}).click();await save();await page.locator('#timeline button').nth(1).click();await page.locator('#scrub').fill('5.5');await page.locator('#scrub').dispatchEvent('input');await page.getByRole('tab',{name:'Documents',exact:true}).click();await app.evaluate(({BrowserWindow})=>{const win=BrowserWindow.getAllWindows()[0];win.setSize(1380,960);win.show();});await page.waitForTimeout(250);const png=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));fs.writeFileSync(path.join(data,'sidebar.png'),Buffer.from(png,'base64'));
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1050,720));await page.waitForTimeout(150);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   // The dialog may close, but the same real folder import must stay reachable.
   const lot=path.join(data,'long-folder');fs.mkdirSync(lot);
   const lotSize=400; // Allow time for the background round trip on faster machines.
   for(let i=0;i<lotSize;i++)fs.writeFileSync(path.join(lot,i+'.txt'),'Essai de progression '+i);
   fs.writeFileSync(path.join(lot,'unsupported.xyz'),'');
   await app.evaluate(({dialog},folder)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[folder]});},lot);
   await page.locator('#contextAdd').click();await page.getByRole('button',{name:'Dossier',exact:true}).click();
   const stop=modal.getByRole('button',{name:'Arrêter l’import'}),background=modal.getByRole('button',{name:'Continuer en arrière-plan'});
   await stop.waitFor();const firstJob=await call('intake-job');
   await background.click();await page.locator('#importTrack').waitFor();
   await page.locator('#projectName').fill('Montage en cours');
   await page.locator('#generateBtn').click();await stop.waitFor();
   assert.match(await modal.textContent(),/avant de préparer le scénario/);
   await close();await page.locator('#compositionAdd').click();await stop.waitFor();
   assert.match(await modal.textContent(),/Contexte/);await background.click();
   await page.locator('#pickMedia').click();await stop.waitFor();
   await page.waitForFunction(()=>Number(document.querySelector('.import-track[role=progressbar]')?.getAttribute('aria-valuenow'))>0);
   const beforeStop=await call('intake-job');assert.equal(beforeStop.id,firstJob.id);assert.ok(beforeStop.documents.length>0);
   assert.doesNotMatch(await modal.textContent(),/ignoré|unsupported\.xyz/i);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   assert.equal(await page.locator('.import-track[role=progressbar] span').evaluate(e=>e.clientWidth>0&&getComputedStyle(e).backgroundColor!==getComputedStyle(e.parentElement).backgroundColor),true);
   await page.screenshot({path:path.join(data,'import.png')});
   await stop.click();
   const stopped=await poll(()=>call('intake-job'),j=>j?.state!=='running','stop import');
   assert.equal(stopped.state,'cancelled');assert.equal(stopped.id,firstJob.id);
   assert.ok(stopped.documents.length<lotSize);assert.equal(fs.readdirSync(lot).length,lotSize+1);
   assert.doesNotMatch(await modal.textContent(),/ignoré|unsupported\.xyz/i);
   await page.locator('#importTrack').waitFor({state:'hidden'});await close();await save();
   const afterStop=await project();assert.equal(afterStop.name,'Montage en cours');
   assert.ok(stopped.documents.every(id=>afterStop.documents.includes(id)&&!afterStop.compositionDocuments.includes(id)));
   const retry=await pickFolder('composition',compositionFolder);assert.notEqual(retry.id,stopped.id);
   assert.deepEqual(errors,[]);const result={ok:true,data,screenshot:path.join(data,'sidebar.png'),checks:['context-mixed-folder-zip','snapshot-not-live','composition-mixed-folder','explicit-role-transfers','selection-keeps-originals','project-membership-only','editable-document-text','integer-pdf-page','role-tab-keyboard','context-drop','shared-archive-roles','small-window','background-import','cancel-and-retry'],modelsCalled:false};fs.writeFileSync(path.join(data,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
  }catch(e){console.error(e.stack||e);console.error('Context QA artifacts: '+data);fs.writeFileSync(path.join(data,'failure.json'),JSON.stringify({error:e.stack||String(e)},null,2));if(page)await page.screenshot({path:path.join(data,'failure.png'),timeout:5000}).catch(()=>{});throw e;}
  finally{const child=app.process();let timeout;const cleanup=(async()=>{await app.evaluate(({app})=>{setImmediate(()=>app.exit(0));return true;}).catch(()=>{});await app.close().catch(()=>{});})();await Promise.race([cleanup,new Promise(r=>{timeout=setTimeout(r,10000);})]);clearTimeout(timeout);if(child.exitCode===null&&!child.killed)child.kill();}
 })().catch(e=>{console.error(e);process.exitCode=1;});
}
