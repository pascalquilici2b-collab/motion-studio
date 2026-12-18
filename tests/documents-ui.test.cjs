'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const app=fs.readFileSync(path.join(__dirname,'../ui/app.js'),'utf8'),documents=fs.readFileSync(path.join(__dirname,'../ui/documents-ui.js'),'utf8');
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const turn=()=>new Promise(setImmediate);
async function harness({project={},docs=[],media=[],handlers={}}={}){
 const nodes=new Map(),listeners=new Map(),calls=[],errors=[];let document;
 class Element{
  constructor(tag,cls='',text=''){this.tagName=tag;this.className=cls;this.text=text;this.children=[];this.parent=null;this.attributes={};this.dataset={};this.style={};this.value='';this.open=false;this.listeners={};this.classList={toggle(){}};}
  append(...nodes){for(const node of nodes){node.parent=this;this.children.push(node);}}prepend(node){node.parent=this;this.children.unshift(node);}
  replaceChildren(...nodes){for(const node of this.children)node.parent=null;this.children=[];this.text='';this.append(...nodes);}
  get firstElementChild(){return this.children[0]} removeAttribute(n){delete this.attributes[n];}
  setAttribute(n,v){this.attributes[n]=String(v);}getAttribute(n){return this.attributes[n]??null;}
  get textContent(){return this.text+this.children.map(n=>n.textContent).join('');}set textContent(v){this.replaceChildren();this.text=String(v);}
  get isConnected(){return this===document.body||!!this.parent?.isConnected;}contains(node){return this===node||this.children.some(n=>n.contains(node));}
  querySelector(selector){return all(this).slice(1).find(n=>selector.startsWith('[data-reference-action=')?n.dataset.referenceAction===selector.slice(24,-2):false)||null;}
  closest(selector){if(selector==='[data-import-destination]')return this.dataset.importDestination?this:this.parent?.closest(selector);return null;}
  addEventListener(type,fn){(this.listeners[type]??=[]).push(fn);}focus(){document.activeElement=this;}
  showModal(){this.open=true;}close(){this.open=false;for(const fn of this.listeners.close||[])fn({target:this});}
 }
 const make=(tag,cls,text)=>new Element(tag,cls,text),get=id=>{if(!nodes.has(id)){const node=make(id==='modal'?'dialog':'div');nodes.set(id,node);document.body.append(node);}return nodes.get(id);};
 const all=node=>[node,...node.children.flatMap(all)];
 document={body:make('body'),createElement:make,createTextNode:text=>make('text','',text),getElementById:get,fonts:{load:async()=>{}},
  querySelector:s=>document.body.querySelector(s),querySelectorAll:()=>[],addEventListener:(type,fn)=>{if(!listeners.has(type))listeners.set(type,[]);listeners.get(type).push(fn);}};
 document.activeElement=document.body;get('importTrack').append(make('span'));get('modal').append(get('modalBody'));get('contextPanel').dataset.importDestination='context';get('compositionPanel').dataset.importDestination='composition';
 let saved={revision:7,name:'Projet',brief:'Objet',fps:30,format:'16:9',resolution:720,media:[],documents:[],contextMedia:[],compositionDocuments:[],scenes:[{id:'one',title:'Initial',duration:4}],audio:[],layers:[],modules:[],moduleOverrides:{},...project};
 let event;
 const api={filePath:f=>f.path,on:fn=>event=fn,call:async(name,args)=>{
  calls.push({name,args});if(handlers[name])return handlers[name](args);
  if(name==='intake-job')return null;
  if(name==='get')return {project:structuredClone(saved),labels:{}};
  if(name==='save'){assert.equal(args.revision,saved.revision);saved={...structuredClone(args.project),revision:saved.revision+1};return saved;}
  if(name==='plan')return {required:[],optional:[]};if(name==='catalog')return [];
  if(name==='document-list')return docs;if(name==='media-list')return media;
  if(name==='document-info')return docs.find(d=>d.id===args.id);
  throw Error('Unexpected API call '+name);
 }};
 const context={window:null,document,structuredClone,crypto:require('node:crypto'),CSS:{escape:s=>s},performance:{now:()=>0},setTimeout:()=>1,clearTimeout(){},requestAnimationFrame(){},
  MediaPlayer:class{setAssets(){} stop(){}},Composition:{total:p=>p.scenes.reduce((n,s)=>n+s.duration,0)},
  UI:{icon:()=>make('svg'),info:(name,text)=>{const b=make('button');b.dataset.tip=text;return b;},setIcon(){},hideTooltip(){}},CreativeUI:{init(){},refresh(){}},setupProductionUI(){},studio:api,report:e=>errors.push(e.message||String(e))};
 context.window=context;vm.createContext(context);vm.runInContext(documents,context);vm.runInContext(app,context);
 // Keep actual initialization, imports, tabs, document controls, save and project loads.
 vm.runInContext('renderScenes=renderTimeline=renderSelection=renderInspector=draw=()=>{}; select=()=>{}; fail=report;',context);
 for(let i=0;i<50&&!get('contextAdd').onclick;i++)await turn();assert.equal(typeof get('contextAdd').onclick,'function');assert.deepEqual(errors,[]);
 return {context,get,calls,errors,all:(id='modalBody')=>all(get(id)),run:s=>vm.runInContext(s,context),state:()=>vm.runInContext('p',context),saved:()=>saved,
  button(label,id='modalBody'){const b=all(get(id)).find(n=>n.tagName==='button'&&(n.getAttribute('aria-label')===label||n.textContent===label));assert.ok(b,label);return b;},
  input(label){const i=all(get('modalBody')).find(n=>n.getAttribute('aria-label')===label);assert.ok(i,label);return i;},
  async send(type,value){for(const fn of listeners.get(type)||[])await fn(value);},event:ev=>event(ev),flush:()=>vm.runInContext('flush()',context)};
}
const textDoc={id:'txt',name:'Brief.txt',format:'txt',textContent:'Titre extrait\nUn extrait modifiable.',status:'ready'};
const image={id:'img',name:'Image.png',kind:'image',url:'studio-media://asset/img/preview',width:320,height:180};

test('import shows progress and real errors without skipped files, counts or review prompts',async()=>{
 const h=await harness(),job={id:'lot',destination:'context',phase:'scan',state:'running',scanned:95,current:'hidden.xyz',skipped:91,ignored:[{name:'hidden.xyz',reason:'unsupported-format'}],completed:[],documents:[]};
 const update=properties=>h.event({type:'intake',job:{...job,...properties}});
 const clean=()=>assert.doesNotMatch(h.get('modalBody').textContent,/ignoré|91|hidden.xyz|unsupported-format/i);
 await update({});h.run('showJobs()');clean();
 await update({phase:'import',current:'image.png',total:4,processed:2,progress:50});clean();
 assert.match(h.get('modalBody').textContent,/50 %/);assert.match(h.get('modalBody').textContent,/image.png/);
 await update({state:'partial',current:'',errors:[{name:'image.png',error:'Conversion impossible'}]});clean();
 assert.match(h.get('modalBody').textContent,/Conversion impossible/);
 h.get('modal').close();
 const silent={...job,id:'empty',current:''};
 await h.event({type:'intake',job:silent});await h.event({type:'intake',job:{...silent,state:'done'}});
 assert.doesNotMatch(h.get('status').textContent,/Opérations|ignoré|élément/);
});

test('progress only reads the new items and keeps previously mounted document and media cards',async()=>{
 const h=await harness({handlers:{
  'document-list':({ids}={})=>(ids||[]).map(id=>({...textDoc,id,name:id+'.txt'})),
  'media-list':({ids}={})=>(ids||[]).map(id=>({...image,id,name:id+'.png'}))
 }});
 const update=(documents,completed=[])=>h.event({type:'intake',job:{id:'growing',state:'running',destination:'composition',documents,completed}});
 h.calls.length=0;
 await update(['a']);const first=h.get('documents').firstElementChild;
 await update(['a','b']);await update(['a','b']);
 assert.equal(h.get('documents').firstElementChild,first);
 assert.equal(h.calls.some(c=>c.name==='media-list'),false);
 await update(['a','b'],['x']);const thumb=h.get('library').firstElementChild;
 await update(['a','b'],['x','y']);
 assert.equal(h.get('library').firstElementChild,thumb);assert.equal(h.get('library').children.length,2);
 assert.equal(h.get('documents').firstElementChild,first);
 assert.deepEqual(h.calls.filter(c=>c.name.endsWith('-list')).map(c=>[...c.args.ids]),[['a'],['b'],['x'],['y']]);
 await h.flush();h.calls.length=0;
 await h.event({type:'project',revision:h.state().revision});
 assert.ok(!h.calls.some(c=>c.name==='get'));assert.deepEqual(h.errors,[]);
});

test('only project memberships appear, counts update, transfers preserve both originals and context',async()=>{
 const h=await harness({project:{documents:['txt'],contextMedia:['img']},docs:[textDoc,{id:'global',name:'Hors projet.txt'}],media:[image]});
 assert.match(h.get('contextCount').textContent,/1 document · 1 média/);assert.doesNotMatch(h.get('contextDocuments').textContent,/Hors projet/);assert.equal(h.get('documents').textContent,'');
 await h.button('Ajouter Brief.txt au montage','contextDocuments').onclick();await h.button('Ajouter Image.png au montage','contextMedia').onclick();
 assert.deepEqual([...h.state().documents],['txt']);assert.deepEqual([...h.state().contextMedia],['img']);assert.deepEqual([...h.state().compositionDocuments],['txt']);assert.deepEqual([...h.state().media],['img']);assert.equal(h.state().scenes.length,1);
 await h.button('Retirer Brief.txt du contexte','contextDocuments').onclick();await h.button('Retirer Image.png du contexte','contextMedia').onclick();
 assert.equal(h.get('contextCount').textContent,'0 document · 0 média');assert.deepEqual([...h.state().compositionDocuments],['txt']);assert.deepEqual([...h.state().media],['img']);
 await h.button('Ajouter Brief.txt au contexte','documents').onclick();assert.deepEqual([...h.state().documents],['txt']);assert.equal(h.calls.some(c=>/remove|delete/.test(c.name)),false);
 await h.flush();assert.deepEqual(h.saved().documents,['txt']);assert.deepEqual(h.saved().contextMedia,[]);
});
for(const destination of ['context','composition',undefined])test('mixed intake routing: '+(destination||'legacy'),async()=>{
 const h=await harness(),job={id:'job',state:'running',completed:['img'],documents:['txt'],...(destination?{destination}:{})};h.context.nextJob=job;
 await h.run('importUpdate(nextJob,true)');
 const m=destination==='context'?'contextMedia':'media',d=destination==='composition'?'compositionDocuments':'documents';
 assert.deepEqual([...h.state()[m]],['img']);assert.deepEqual([...h.state()[d]],['txt']);assert.equal(h.state().scenes.length,1);
 assert.equal(h.state()[m==='media'?'contextMedia':'media'].length,0);assert.equal(h.state()[d==='documents'?'compositionDocuments':'documents'].length,0);
 h.state()[d]=[];h.state()[m]=[];h.run("showTab('documents')");h.context.nextJob={...job,state:'done'};await h.run('importUpdate(nextJob,true)');assert.equal(h.state()[d].length,0);assert.equal(h.state()[m].length,0);
});
test('file picker holds its destination during asynchronous selection and tab changes',async()=>{
 const gate=deferred(),h=await harness({handlers:{'pick-folder':()=>gate.promise}});await h.get('contextAdd').onclick();const picking=h.button('Dossier').onclick();await turn();
 h.run("showTab('documents')");gate.resolve({id:'pick',destination:'context',state:'done',completed:['img'],documents:['txt']});await picking;
 assert.equal(h.calls.find(c=>c.name==='pick-folder').args.destination,'context');assert.deepEqual([...h.state().contextMedia],['img']);assert.deepEqual([...h.state().documents],['txt']);assert.equal(h.state().media.length,0);
 await h.get('compositionAdd').onclick();assert.equal(h.run('modalKind'),'Ajouter au montage');await h.get('pickMedia').onclick();assert.equal(h.run('modalKind'),'Ajouter au montage');
});
test('drops capture the section before awaiting save, outside drops explicitly use composition',async()=>{
 const gate=deferred(),h=await harness({handlers:{'media-import':args=>({id:args.paths[0],state:'done',destination:args.destination,completed:[args.paths[0]],documents:[]})}});
 h.context.waitSave=gate.promise;h.run('flush=()=>waitSave');const drop=target=>({target,dataTransfer:{files:[{path:target===h.get('contextPanel')?'context.png':'composition.png'}]},preventDefault(){}});
 const pending=h.send('drop',drop(h.get('contextPanel')));h.run("showTab('scenes')");gate.resolve();await pending;await h.send('drop',drop(h.context.document.body));
 assert.deepEqual(h.calls.filter(c=>c.name==='media-import').map(c=>c.args.destination),['context','composition']);assert.deepEqual([...h.state().contextMedia],['context.png']);assert.deepEqual([...h.state().media],['composition.png']);
});
test('new projects default both memberships and document previews never cross project or modal changes',async()=>{
 const gate=deferred(),h=await harness({project:{documents:['txt'],contextMedia:undefined,compositionDocuments:undefined},docs:[textDoc],handlers:{'document-info':()=>gate.promise}});
 assert.deepEqual([...h.state().contextMedia],[]);assert.deepEqual([...h.state().compositionDocuments],[]);
 const pending=h.button('Ouvrir Brief.txt','contextDocuments').onclick();await turn();h.run("modal('Styles')");gate.resolve(textDoc);await pending;assert.equal(h.get('modalBody').textContent,'');
 const pending2=h.button('Ouvrir Brief.txt','contextDocuments').onclick();h.run('p={...p,documents:[]};generation++');await pending2;assert.match(h.get('modalBody').textContent,/Le projet a changé/);
});
test('text preview is inert and insertion is explicit, editable and bounded to 500/1500',async()=>{
 const doc={...textDoc,textContent:'T'.repeat(650)+'\n'+'E'.repeat(1800)},h=await harness({project:{compositionDocuments:['txt']},docs:[doc]});
 await h.button('Ouvrir Brief.txt','documents').onclick();assert.equal(h.state().scenes.length,1);assert.equal(h.input('Titre').value.length,500);assert.equal(h.input('Extrait').value.length,1500);assert.equal(h.input('Titre').maxLength,500);
 h.input('Titre').value='T'.repeat(501);await h.button('Insérer le texte').onclick();assert.equal(h.state().scenes.length,1);assert.match(h.get('modalBody').textContent,/500 caractères/);
 h.input('Titre').value='Titre édité';h.input('Extrait').value='Extrait édité';await h.button('Insérer le texte').onclick();
 assert.equal(h.state().scenes.length,2);assert.equal(h.state().scenes[1].title,'Titre édité');assert.equal(h.state().scenes[1].subtitle,'Extrait édité');assert.equal(h.state().documents.length,0);await h.flush();assert.equal(h.saved().scenes[1].kind,'title');
});
test('PDF page validates integers then flushes and sends current expectedRevision',async()=>{
 const pdf={id:'pdf',name:'Ref.pdf',format:'pdf',status:'no-extracted-text',textContent:''},h=await harness({project:{compositionDocuments:['pdf']},docs:[pdf]});
 await h.button('Ouvrir Ref.pdf','documents').onclick();
 for(const value of ['','0','-1','1.5','NaN']){h.input('Page PDF').value=value;await h.button('Ajouter la page').onclick();}assert.equal(h.calls.some(c=>c.name==='document-page'),false);
 h.context.nextProject={...structuredClone(h.state()),revision:9,media:['page'],scenes:[...h.state().scenes,{id:'page-plan',kind:'media',sourceId:'page',title:'',duration:4}]};
 h.run("api.call=((original)=>async(name,args)=>name==='document-page'?(window.pageRequest=args,{project:nextProject,mediaId:'page',page:2,pages:3}):original(name,args))(api.call)");
 h.run("p.name='Édité';changed(false)");h.input('Page PDF').value='2';await h.button('Ajouter la page').onclick();
 assert.deepEqual(JSON.parse(JSON.stringify(h.context.pageRequest)),{id:'pdf',page:2,expectedRevision:8});assert.equal(h.state().revision,9);assert.equal(h.state().scenes.at(-1).sourceId,'page');assert.equal(h.get('modal').open,false);
});
test('PDF error remains visible; a late page result cannot overwrite concurrent project edits',async()=>{
 const gate=deferred(),pdf={id:'pdf',name:'Ref.pdf',format:'pdf',textContent:''},h=await harness({project:{compositionDocuments:['pdf']},docs:[pdf],handlers:{'document-page':()=>gate.promise}});
 await h.button('Ouvrir Ref.pdf','documents').onclick();const pending=h.button('Ajouter la page').onclick();await turn();const snapshot=structuredClone(h.state());h.run("p.brief='Modification conservée';changed(false)");gate.resolve({project:{...snapshot,revision:8},mediaId:'page'});await pending;
 assert.equal(h.state().brief,'Modification conservée');assert.equal(h.state().revision,7);assert.match(h.get('modalBody').textContent,/modifications sont conservées/);
});
test('role tabs retain arrow, home and end navigation with a single tab stop',async()=>{
 const h=await harness();for(const [id,key,next,panel] of [['mediaTab','ArrowRight','documentsTab','documents'],['documentsTab','End','scenesTab','scenes'],['scenesTab','Home','mediaTab','library'],['mediaTab','ArrowLeft','scenesTab','scenes']]){
  let prevented=false;for(const fn of h.get(id).listeners.keydown)fn({key,preventDefault(){prevented=true;}});
  assert.equal(prevented,true);assert.equal(h.context.document.activeElement,h.get(next));assert.equal(h.get(panel).hidden,false);
  for(const name of ['mediaTab','documentsTab','scenesTab']){assert.equal(h.get(name).tabIndex,name===next?0:-1);assert.equal(h.get(name).getAttribute('aria-selected'),String(name===next));}
 }
});

test('document-info and text insertion reject intervening revision or unsaved edits, and closed modals',async()=>{
 for(const phase of ['loading','ready'])for(const change of ['revision','edit','close']){
  const gate=deferred(),h=await harness({project:{compositionDocuments:['txt']},docs:[textDoc],handlers:{'document-info':()=>gate.promise}});
  const opening=h.button('Ouvrir Brief.txt','documents').onclick();await turn();
  if(phase==='ready'){gate.resolve(textDoc);await opening;}
  const insert=phase==='ready'?h.button('Insérer le texte'):null;
  if(change==='revision')h.run('p.revision++');else if(change==='edit')h.run("p.brief='Modification pendant la lecture';changed(false)");else h.get('modal').close();
  if(phase==='loading'){gate.resolve(textDoc);await opening;}else await insert.onclick();
  assert.equal(h.state().scenes.length,1,phase+' '+change);assert.equal(h.calls.some(c=>c.name==='save'),false);
  if(change==='edit')assert.equal(h.state().brief,'Modification pendant la lecture');
  if(change!=='close')assert.match(h.get('modalBody').textContent,/Le projet a changé/);
 }
});
test('document-page failure and cancellation keep the project and allow a retry',async()=>{
 const gate=deferred(),h=await harness({project:{compositionDocuments:['pdf']},docs:[{id:'pdf',name:'Ref.pdf',format:'pdf',textContent:''}],handlers:{'document-page':()=>gate.promise,'work-cancel':()=>{gate.reject(Error('Ajout annulé'));return true;}}});
 await h.button('Ouvrir Ref.pdf','documents').onclick();const inserting=h.button('Ajouter la page').onclick();await turn();await h.button('Annuler').onclick();await inserting;
 assert.equal(h.state().scenes.length,1);assert.match(h.get('modalBody').textContent,/Ajout annulé/);assert.equal(h.button('Ajouter la page').disabled,false);assert.equal(h.button('Annuler').hidden,true);
});
