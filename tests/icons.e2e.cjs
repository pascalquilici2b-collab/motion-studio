'use strict';
// Standalone renderer check: headless browser, synthetic data and mocked IPC.
// Never starts Motion Studio, reads user projects, runs engines or installs tools.
const {chromium}=require('playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http');
const Core=require('../core.cjs'),Creative=require('../creative.cjs');
const root=path.resolve(__dirname,'..'),ui=path.join(root,'ui');
const output=fs.mkdtempSync(path.join(os.tmpdir(),'motion-icons-'));
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
const sprite=fs.readFileSync(path.join(ui,'icons.svg'),'utf8'),symbols=[...sprite.matchAll(/<symbol\b[^>]*id="([^"]+)"/g)].map(m=>m[1]);
const project=Core.initial();project.name='Vérification interface';project.resolution=720;project.brief='Animation de données';
const sample='data:image/svg+xml;base64,'+Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#234150"/><circle cx="160" cy="90" r="45" fill="#f49bb0"/></svg>').toString('base64');
const media=[{id:'a'.repeat(64),name:'Image de test',kind:'image',width:320,height:180,url:sample,thumbnailUrl:sample},{id:'b'.repeat(64),name:'Audio de test',kind:'audio',duration:4}];
project.media=media.map(a=>a.id);
const catalog=[{id:'direction',displayName:'Direction',file:'direction',description:'Plans et récit.'},{id:'timing',displayName:'Rythme',file:'timing',description:'Timing des plans.'},{id:'sound',displayName:'Audio',file:'sound',description:'Pistes et fondus.'}];
const toolItems=[{id:'blender',name:'Blender',installed:true,kind:'engine',detail:'Moteur de test.'},{id:'rembg',name:'rembg',installed:false,kind:'engine',detail:'Absent dans la fixture.'},{id:'mg-styles',name:'mg-styles',installed:true,kind:'guide',detail:'Guide de test.'}];
const report={cpu:{name:'Processeur de test',logicalCores:8},memory:{totalBytes:16*1024**3,freeBytes:8*1024**3},storage:{freeBytes:100*1024**3},gpus:[{name:'Carte de test',dedicatedMemoryBytes:4*1024**3,driverVersion:'fixture'}],graphics:{webgl:'hardware'},settings:{comfyMode:'auto'},recommendations:[],warnings:[]};

(async()=>{
 const server=http.createServer((req,res)=>{
  const name=decodeURIComponent(new URL(req.url,'http://localhost').pathname),file=path.resolve(ui,'.'+(name==='/'?'/index.html':name));
  if(!file.startsWith(ui+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);res.end();return;}
  res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream'});fs.createReadStream(file).pipe(res);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let browser,page;const origin='http://127.0.0.1:'+server.address().port,errors=[];
 try{
  const executablePath=process.env.MOTION_UI_BROWSER||['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',chromium.executablePath()].find(file=>fs.existsSync(file));
  if(!executablePath)throw Error('Navigateur absent : définir MOTION_UI_BROWSER ou installer le navigateur de test séparément.');
  browser=await chromium.launch({executablePath,headless:true});
  const context=await browser.newContext({viewport:{width:1440,height:1000},reducedMotion:'reduce'});
  await context.route('**/*',route=>route.request().url().startsWith(origin+'/')||route.request().url().startsWith('data:')?route.continue():route.abort());
  await context.addInitScript(({project,media,catalog,toolItems,creative,report,mediaScene})=>{
   let state=structuredClone(project);try{state=JSON.parse(localStorage.getItem('icon-fixture-project'))||state;}catch{}window.__calls=[];window.__emit=null;
   window.__project=()=>structuredClone(state);
   window.studio={on:fn=>{window.__emit=fn;},async call(name,args){
    window.__calls.push({name,args});
    switch(name){
     case 'get':return {project:structuredClone(state),labels:{direction:'Direction',timing:'Rythme',sound:'Audio'}};
     case 'catalog':return structuredClone(catalog);
     case 'plan':return {required:['direction','timing'],optional:['sound']};
     case 'media-list':return structuredClone(media);
     case 'media-scene':return {...structuredClone(mediaScene),id:crypto.randomUUID()};
     case 'creative-catalog':return structuredClone(creative);
     case 'tools':return structuredClone(toolItems);
     case 'hardware-status':return structuredClone(report);
     case 'doctor':return toolItems.map(item=>({...item,state:item.installed?'ready':'missing',checks:{fixture:true}}));
     case 'production-list':return [{id:'fixture-film',name:'Film de test',timing:{frames:60,fps:30},state:'rendered',report:{checks:{decode:{status:'pass',detail:'Fixture'}}}}];
     case 'history':return [{name:'Version de test',revision:0,scenes:1}];
     case 'save':if(args.revision!==state.revision)throw Error('Revision fixture incorrecte');state={...structuredClone(args.project),revision:state.revision+1};localStorage.setItem('icon-fixture-project',JSON.stringify(state));return structuredClone(state);
     case 'reference-open':return true;
     default:throw Error('Appel non prévu dans la fixture : '+name);
    }
   }};
  },{project,media,catalog,toolItems,creative:Creative.catalog(project.brief),report,mediaScene:Core.sceneFromMedia(media[0])});
  page=await context.newPage();page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin,{waitUntil:'domcontentloaded',timeout:45000});await page.waitForFunction(()=>typeof document.getElementById('creativeBtn').onclick==='function',{},{timeout:30000});
  const glyph=async(locator,name)=>{
   assert.equal(await locator.locator(':scope > svg.icon').count(),1);
   if(name)assert.equal(await locator.locator(':scope > svg.icon > use').getAttribute('href'),'icons.svg#'+name);
  };
  const inspectIcons=async()=>{
   const invalid=await page.locator('svg.icon').evaluateAll((icons,ids)=>icons.filter(svg=>svg.getAttribute('aria-hidden')!=='true'||svg.getAttribute('focusable')!=='false'||!ids.includes(svg.querySelector('use')?.getAttribute('href')?.split('#')[1])).map(svg=>svg.outerHTML),symbols);
   assert.deepEqual(invalid,[]);
  };
  const close=async()=>{await page.getByRole('button',{name:'Fermer',exact:true}).click();await page.waitForFunction(()=>!document.getElementById('modal').open);};
  for(const [id,icon] of Object.entries({settingsBtn:'wrench',exportBtn:'download',skillsBtn:'book-plus',creativeBtn:'palette',filmsBtn:'film',addLayer:'layers',mediaTab:'images',scenesTab:'film'}))await glyph(page.locator('#'+id),icon);
  assert.equal(await page.getByRole('button',{name:'Ajouter des compétences',exact:true}).count(),1);
  assert.equal(await page.getByRole('img',{name:'Aperçu du montage',exact:true}).count(),1);

  // Tabs work with arrows/Home/End and never seek or modify the project.
  const before=await page.evaluate(()=>({project:__project(),time:t}));
  await page.getByRole('tab',{name:'Médias',exact:true}).focus();await page.keyboard.press('ArrowRight');
  assert.equal(await page.getByRole('tab',{name:'Plans',exact:true}).getAttribute('aria-selected'),'true');
  assert.equal(await page.getByRole('tabpanel',{name:'Plans',exact:true}).isVisible(),true);
  await page.keyboard.press('Home');assert.equal(await page.locator('#mediaTab').evaluate(e=>e===document.activeElement),true);
  await page.keyboard.press('End');await page.keyboard.press('ArrowLeft');
  assert.deepEqual(await page.evaluate(()=>({project:__project(),time:t})),before);

  // Double-clicking an asset's help must not also insert it in the montage.
  await page.getByRole('button',{name:'À propos de Image de test',exact:true}).dblclick();
  assert.equal(await page.evaluate(()=>__calls.filter(c=>c.name==='media-scene').length),0);
  await page.keyboard.press('Escape');

  // Icon-only tooltips preserve other descriptions and are dismissible by Escape.
  await page.locator('#play').evaluate(e=>e.setAttribute('aria-describedby','existing-description'));
  await page.getByRole('button',{name:'Lire',exact:true}).focus();
  assert.equal(await page.getByRole('tooltip').innerText(),'Lire');
  assert.equal(await page.locator('#play').getAttribute('aria-describedby'),'existing-description tooltip');
  await page.keyboard.press('Escape');assert.equal(await page.locator('#play').getAttribute('aria-describedby'),'existing-description');
  await page.locator('#play').evaluate(e=>e.removeAttribute('aria-describedby'));

  await page.getByRole('button',{name:/^Style visuel/}).focus();await page.keyboard.press('Space');
  assert.equal(await page.getByRole('dialog',{name:'Styles',exact:true}).isVisible(),true);
  assert.equal(await page.getByRole('radio').count(),9);
  await glyph(page.locator('.creative-card-caption').first());await inspectIcons();
  await page.screenshot({path:path.join(output,'styles.png')});
  await page.getByRole('button',{name:'À propos de Éditorial',exact:true}).focus();
  assert.equal(await page.getByRole('tooltip').isVisible(),true);await page.keyboard.press('Escape');
  assert.equal(await page.getByRole('dialog',{name:'Styles',exact:true}).isVisible(),true);
  await page.getByRole('button',{name:'Références',exact:true}).click();
  assert.equal(await page.getByRole('region',{name:'Références',exact:true}).getByRole('button',{name:/^Ouvrir /}).count(),8);
  await glyph(page.getByRole('button',{name:/^Ouvrir /}).first(),'external-link');
  await page.getByRole('button',{name:/^Ouvrir /}).first().click();
  assert.equal(await page.evaluate(()=>__calls.filter(c=>c.name==='reference-open').length),1);
  await page.getByRole('button',{name:'Styles',exact:true}).click();await glyph(page.getByRole('button',{name:'Références',exact:true}),'book-open');
  await page.getByRole('radio',{name:'Schéma technique',exact:true}).check();
  await page.getByLabel('Consignes visuelles',{exact:true}).fill('Traits lisibles.');
  await page.getByRole('button',{name:'Choisir',exact:true}).click();await page.waitForFunction(()=>!document.getElementById('modal').open);
  const chosen=await page.evaluate(()=>__project());assert.deepEqual(chosen.scenes,before.project.scenes);assert.deepEqual(chosen.moduleOverrides,before.project.moduleOverrides);assert.equal(chosen.accent,before.project.accent);
  await page.reload({waitUntil:'domcontentloaded',timeout:45000});await page.getByRole('button',{name:'Style visuel : Schéma technique',exact:true}).waitFor({timeout:30000});

  // The host hook is used when available; the V4 fallback remains callable.
  await page.getByRole('button',{name:'Atelier',exact:true}).click();
  assert.equal(await page.getByRole('button',{name:'Configuration',exact:true}).isVisible(),true);
  await page.getByRole('button',{name:'Configuration',exact:true}).click();
  await page.getByRole('combobox',{name:'Calcul ComfyUI',exact:true}).waitFor();
  assert.equal(await page.locator('#modal').evaluate(dialog=>dialog.contains(document.activeElement)),true,'dialog navigation retains focus inside the modal');
  await inspectIcons();await close();
  await page.evaluate(()=>{window.__hardwareTools=hardwareTools;hardwareTools=undefined;});
  await page.getByRole('button',{name:'Atelier',exact:true}).click();await page.getByRole('button',{name:'Installer',exact:true}).waitFor();
  await glyph(page.locator('.tool-title').first(),'box');await glyph(page.getByRole('button',{name:'Installer',exact:true}),'download');
  await page.getByRole('button',{name:'Vérifier',exact:true}).click();await page.getByRole('dialog',{name:'Disponibilité',exact:true}).waitFor();await inspectIcons();await close();
  await page.evaluate(()=>{hardwareTools=window.__hardwareTools;});

  await page.getByRole('button',{name:'Ajouter des compétences',exact:true}).click();await page.getByRole('dialog',{name:'Compétences',exact:true}).getByRole('checkbox',{name:'Direction',exact:true}).waitFor();
  await glyph(page.locator('.skill-option .check-label').first());await inspectIcons();await close();
  await page.getByRole('button',{name:'Réglages de production',exact:true}).click();await page.getByRole('dialog',{name:'Production',exact:true}).waitFor();
  assert.equal(await page.getByRole('spinbutton',{name:'Durée du film',exact:true}).count(),1);await inspectIcons();await close();
  await page.getByRole('button',{name:'Films',exact:true}).click();await page.getByRole('button',{name:'Rendre',exact:true}).waitFor();
  await glyph(page.getByRole('button',{name:'Rendre',exact:true}),'clapperboard');await page.getByRole('button',{name:'Contrôles',exact:true}).click();await inspectIcons();await close();
  await page.getByRole('button',{name:'Exporter',exact:true}).click();for(const name of ['MP4','MP4 · son normalisé','GIF'])await glyph(page.getByRole('button',{name,exact:true}));await close();
  await page.getByRole('button',{name:'Historique',exact:true}).click();await page.getByRole('button',{name:'Restaurer',exact:true}).waitFor();await inspectIcons();await close();

  // Native UI additions exercise layers, audio and image/effect inspectors.
  await page.getByRole('button',{name:'Calque',exact:true}).click();await page.getByRole('button',{name:'Texte',exact:true}).click();
  await glyph(page.locator('#inspectorTitle'),'layers');assert.equal(await page.getByRole('textbox',{name:'Texte',exact:true}).count(),1);
  const opacity=page.getByRole('slider',{name:'Opacité',exact:true});await opacity.focus();await page.keyboard.press('ArrowLeft');assert.equal(await opacity.getAttribute('aria-valuetext'),'99 %');
  await page.getByRole('button',{name:'Ajouter Audio de test',exact:true}).click();await glyph(page.locator('#inspectorTitle'),'music-2');
  assert.equal(await page.getByRole('slider',{name:'Volume',exact:true}).getAttribute('aria-valuetext'),'100 %');
  await page.getByRole('button',{name:'Ajouter Image de test',exact:true}).click();await glyph(page.locator('#inspectorTitle'),'film');
  await page.locator('.inspector-section > summary').filter({hasText:/^Image$/}).click();
  await glyph(page.locator('.inspector-section > summary').filter({hasText:/^Image$/}),'image');
  assert.equal(await page.getByRole('slider',{name:'Rotation',exact:true}).getAttribute('aria-valuetext'),'0°');
  assert.equal(await page.locator('#layerTracks svg.icon').count(),1);assert.equal(await page.locator('#audioTracks svg.icon').count(),1);await inspectIcons();
  await page.screenshot({path:path.join(output,'editor-1440.png')});
  await page.setViewportSize({width:1050,height:760});
  const overflow=await page.locator('header,.stage-toolbar,.brief-heading').evaluateAll(nodes=>nodes.filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.className||e.tagName));assert.deepEqual(overflow,[]);
  await page.screenshot({path:path.join(output,'editor-1050.png')});
  await page.evaluate(()=>__emit({type:'work',job:{state:'running',progress:25,current:'Test synthétique'}}));
  await page.getByRole('button',{name:'Opérations',exact:true}).click();assert.equal(await page.getByRole('progressbar',{name:'Progression : Traitement',exact:true}).count(),1);await inspectIcons();await close();
  assert.deepEqual(errors,[]);assert.equal(await page.locator('#status').isVisible(),false);
  console.log(JSON.stringify({ok:true,output,browser:executablePath,checks:['icons','accessible names','keyboard tabs','tooltip descriptions','styles and references','hardware hook and fallback','production/export','layers/audio/effects','1050px layout'],limitations:'Mocked IPC; no engine, application profile or screen reader validation.'}));
 }catch(error){console.error(error);if(page)await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});console.error('Artifacts: '+output);throw error;}
 finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
