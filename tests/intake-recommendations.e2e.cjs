'use strict';
// Real intake, project persistence, recommendations and renderer; synthetic files/proposal only.
const fs=require('node:fs'),path=require('node:path'),root=path.resolve(__dirname,'..');
if(process.versions.electron&&process.type==='browser'&&process.argv.includes('--intake-source-host')){
 require('node:module').Module._initPaths();const {app}=require('electron');app.getAppPath=()=>root;app.getVersion=()=>require('../package.json').version;require('../main.cjs');
}else{
 const {_electron}=require('playwright'),assert=require('node:assert/strict'),{ZipFile}=require('yazl');
 // Standalone copy of the real PDF fixture generator in documents.test.cjs.
 // Do not require that test module: extraction must happen in the packaged app.
 function pdf(text=''){
  const stream=`BT /F1 14 Tf 50 750 Td (${text.replace(/[\\()]/g,'\\$&')}) Tj ET`;
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`];
  let result='%PDF-1.4\n',offsets=[0];for(let i=0;i<objects.length;i++){offsets.push(Buffer.byteLength(result));result+=`${i+1} 0 obj\n${objects[i]}\nendobj\n`}const start=Buffer.byteLength(result);
  result+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(result);
 }
 const poll=async(read,ready,label)=>{const end=Date.now()+90000;let value;do{value=await read();if(ready(value))return value;}while(Date.now()<end);throw Error(label+': '+JSON.stringify(value));};
 (async()=>{
  const data=path.join(root,'qa','intake-recommendations-'+Date.now()),profile=path.join(data,'profile'),folder=path.join(data,'files','folder'),zipPath=path.join(data,'files','documents.zip');
  fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,'Scenario.txt'),'DOCUMENT SYNTHÉTIQUE QA\nUn personnage de papier présente deux plans.');
  const pdfMarker='MOTION_STUDIO_PACKAGED_PDF_09';fs.writeFileSync(path.join(folder,'Reference.pdf'),pdf(pdfMarker));
  fs.copyFileSync(path.join(root,'tests','fixtures','media','pattern-alpha.png'),path.join(folder,'pattern-alpha.png'));fs.writeFileSync(path.join(folder,'ignored.xyz'),'fichier sans intérêt');
  const zip=new ZipFile();zip.addBuffer(Buffer.from('DOCUMENT ARCHIVÉ QA\nUne voix accompagne le personnage.'),'Archive.txt');zip.addBuffer(Buffer.from('ignoré'),'irrelevant.xyz');
  await new Promise((resolve,reject)=>{const out=fs.createWriteStream(zipPath);out.on('close',resolve);out.on('error',reject);zip.outputStream.on('error',reject);zip.outputStream.pipe(out);zip.end();});
  const env={...process.env,MOTION_TEST_HOME:profile,MOTION_TEST_HIDE:'1'};delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.MOTION_EXE||require('electron'),args:process.env.MOTION_EXE?[]:[__filename,'--intake-source-host'],env,timeout:180000});
  try{
   const page=await app.firstWindow();page.setDefaultTimeout(90000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.waitForFunction(()=>typeof document.getElementById('generateBtn').onclick==='function');
   const call=(name,data)=>page.evaluate(({name,data})=>studio.call(name,data),{name,data});
   const project=async()=>(await call('get')).project;
   await page.getByRole('button',{name:'Importer',exact:true}).first().click();
   assert.equal(await page.getByRole('button',{name:'Fichiers',exact:true}).isVisible(),true);assert.equal(await page.getByRole('button',{name:'Dossier',exact:true}).isVisible(),true);await page.locator('#closeModal').click();
   const started=await call('media-import',{paths:[folder,zipPath],destination:'composition'});
   const imported=await poll(()=>call('intake-job'),j=>j?.id===started.id&&j.state!=='running','intake completion');
   assert.equal(imported.state,'done',JSON.stringify(imported.errors));assert.ok(imported.completed.length>=1);assert.ok(imported.documents.length>=3);assert.ok(imported.skipped>=2);
   await poll(project,p=>imported.completed.every(id=>p.media.includes(id))&&imported.documents.every(id=>p.compositionDocuments.includes(id)),'persisted attachments');
   const documents=await call('document-list'),doc=documents.find(d=>d.name==='Scenario.txt');assert.ok(doc,'stored folder document');
   const pdfDocument=documents.find(d=>d.name==='Reference.pdf');assert.ok(pdfDocument,'PDF imported by packaged worker');assert.ok(imported.documents.includes(pdfDocument.id));
   const pdfInfo=await call('document-info',{id:pdfDocument.id});assert.equal(pdfInfo.format,'pdf');assert.equal(pdfInfo.status,'ready');assert.equal(pdfInfo.readable,true);assert.ok(pdfInfo.textContent.includes(pdfMarker),'packaged PDF extraction must return its unique marker');
   await page.getByRole('tab',{name:'Documents',exact:true}).click();await page.getByRole('button',{name:'Ouvrir Scenario.txt',exact:true}).click();
   await page.getByLabel('Texte extrait de Scenario.txt',{exact:true}).waitFor();assert.match(await page.getByLabel('Texte extrait de Scenario.txt',{exact:true}).textContent(),/DOCUMENT SYNTHÉTIQUE QA/);await page.locator('#closeModal').click();
   await page.locator('#documents').getByRole('button',{name:'Ajouter Scenario.txt au contexte',exact:true}).click();await poll(project,p=>p.documents.includes(doc.id),'explicit document context selection');
   await page.locator('#contextDocuments').getByRole('button',{name:'Retirer Scenario.txt du contexte',exact:true}).click();await poll(project,p=>!p.documents.includes(doc.id),'document deselection');
   assert.ok((await call('document-list')).some(d=>d.id===doc.id));assert.match((await call('document-info',{id:doc.id})).textContent,/DOCUMENT SYNTHÉTIQUE QA/);
   await page.locator('#documents').getByRole('button',{name:'Ajouter Scenario.txt au contexte',exact:true}).click();await poll(project,p=>p.documents.includes(doc.id),'document reselection');
   await page.locator('#prompt').fill('Présenter une idée en deux plans.');await poll(project,p=>p.brief==='Présenter une idée en deux plans.','brief save');
   const current=await project(),content={reformulation:'Un personnage en papier présente une idée avec une voix.',direction:'Papier découpé, fond sombre, silhouette lisible.',audio:'Une voix claire accompagne les plans.',scenes:[
    {title:'Présentation',description:'Un personnage en papier salue.',motion:'Le bras se lève puis revient.',duration:3,screenText:'Une idée',audio:'Une voix présente le personnage.',sourceIds:[imported.completed[0]]},
    {title:'Conclusion',description:'Le personnage présente un titre.',motion:'Le titre apparaît progressivement.',duration:3,screenText:'Prenons le temps',audio:'La voix conclut.',sourceIds:[]}
   ]};
   const proposal=await call('storyboard-propose',{revision:current.revision,content,options:{provider:'codex',mode:'edit',effort:'medium'}});
   await page.getByRole('button',{name:'Scénario',exact:true}).waitFor();assert.equal(await page.locator('#modal').evaluate(d=>d.open),false);
   await page.getByRole('button',{name:'Scénario',exact:true}).click();const panel=()=>page.getByRole('dialog',{name:'Scénario',exact:true});
   const paper=()=>panel().locator('.storyboard-recommended input[data-module="papercraft"]'),captions=()=>panel().locator('.storyboard-recommended input[data-module="captions"]');
   await paper().waitFor();await page.waitForFunction(()=>!document.querySelector('.storyboard-skills').disabled);
   assert.equal(await paper().isChecked(),true);assert.equal(await captions().isChecked(),false);
   const optional=panel().locator('.storyboard-recommended .skill-optional').filter({has:page.locator('input[data-module="captions"]')});
   assert.match(await optional.textContent(),/Optionnel/);assert.ok((await optional.locator('button[data-tip]').getAttribute('data-tip')).length>10);
   assert.equal((await call('storyboard-get',{id:proposal.id})).stale,false);
   const edited='Une mascotte en papier explique précisément une idée avec sa voix.';
   await panel().getByLabel('Reformulation complète',{exact:true}).fill(edited);await paper().uncheck();await captions().check();
   await poll(project,p=>p.moduleOverrides.papercraft===false&&p.moduleOverrides.captions===true&&!p.modules.includes('papercraft')&&p.modules.includes('captions'),'manual selection save');
   await page.evaluate(()=>StoryboardUI.refreshRouting());
   assert.equal(await panel().getByLabel('Reformulation complète',{exact:true}).inputValue(),edited);assert.equal(await paper().isChecked(),false);assert.equal(await captions().isChecked(),true);
   assert.equal((await call('storyboard-get',{id:proposal.id})).stale,false);
   if(process.env.MOTION_QA_CAPTURE==='1'){
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].show());
    const png=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));fs.writeFileSync(path.join(data,'recommendations.png'),Buffer.from(png,'base64'));
   }
   await page.locator('#closeModal').click();await poll(()=>call('storyboard-get',{id:proposal.id}),r=>r.draft.content.reformulation===edited,'edited proposal save');
   await page.getByRole('button',{name:'Scénario',exact:true}).click();await page.waitForFunction(()=>{const b=[...document.querySelectorAll('#modalBody button')].find(x=>x.textContent==='Créer la vidéo');return b&&!b.disabled;});
   assert.equal(await paper().isChecked(),false);assert.equal(await captions().isChecked(),true);await page.locator('#closeModal').click();
   await page.locator('#contextDocuments').getByRole('button',{name:'Retirer Scenario.txt du contexte',exact:true}).click();await poll(project,p=>!p.documents.includes(doc.id),'semantic document change');
   await page.getByRole('button',{name:'Scénario',exact:true}).click();await panel().getByText('Le projet a changé. Régénérez le scénario avant de créer la vidéo.',{exact:true}).waitFor();
   assert.equal(await panel().getByRole('button',{name:'Créer la vidéo',exact:true}).isDisabled(),true);assert.equal(await call('assistant-job'),null);assert.deepEqual(errors,[]);
   const result={ok:true,data,checks:['composition-destination','document-role-transfer','folder+zip','real-text-pdf-packaged-worker','quiet-skips','document-preview','selection-preserves-original','scenario-auto-routing','labelled-optionals','manual-priority','edited-copy-preserved','semantic-staleness'],modelsCalled:false};
   fs.writeFileSync(path.join(data,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
  }catch(e){console.error(e.stack||e);console.error('Intake QA artifacts: '+data);fs.writeFileSync(path.join(data,'failure.json'),JSON.stringify({error:e.stack||String(e)},null,2));throw e;}
  finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
 })().catch(e=>{console.error(e);process.exitCode=1;});
}
