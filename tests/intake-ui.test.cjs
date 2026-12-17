'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const app=fs.readFileSync(path.join(__dirname,'../ui/app.js'),'utf8'),documents=fs.readFileSync(path.join(__dirname,'../ui/documents-ui.js'),'utf8');
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
function harness(overrides={}){
 class Element{
  constructor(tag,cls='',text=''){this.tagName=tag;this.className=cls;this.text=text;this.children=[];this.parent=null;this.attributes={};this.dataset={};this.value='';this.open=false;}
  append(...nodes){for(const node of nodes){node.parent=this;this.children.push(node);}}prepend(node){node.parent=this;this.children.unshift(node);}
  replaceChildren(...nodes){for(const node of this.children)node.parent=null;this.children=[];this.append(...nodes);}
  setAttribute(n,v){this.attributes[n]=String(v);}getAttribute(n){return this.attributes[n]??null;}
  get textContent(){return this.text+this.children.map(n=>n.textContent).join('');}set textContent(v){this.text=String(v);this.replaceChildren();}
  get isConnected(){return this===document.body||!!this.parent?.isConnected;}contains(node){return this===node||this.children.some(n=>n.contains(node));}
 }
 const make=(tag,cls,text)=>new Element(tag,cls,text),nodes=new Map(),calls=[];
 const document={body:make('body'),createElement:make,createTextNode:text=>make('text','',text)};
 const get=id=>{if(!nodes.has(id)){const node=make(id==='modal'?'dialog':'div');nodes.set(id,node);document.body.append(node);}return nodes.get(id);};
 get('modal').append(get('modalBody'));document.activeElement=document.body;
 const context={window:null,document,$:get,el:make,structuredClone,Set,Map,JSON,clearTimeout(){},routeTimer:null,routeSerial:0,routePromise:Promise.resolve(),generation:1,editEpoch:0,
  p:{revision:7,brief:'Objet',media:[],documents:[],contextMedia:[],compositionDocuments:[],modules:[],moduleOverrides:{}},mediaMap:new Map(),routing:{required:[],optional:[]},jobs:{},modalKind:'',modalEpoch:0,dirty:false,
  display:id=>id,detail:id=>'Guide '+id,UI:{icon:()=>make('svg'),skillIcon:()=> 'box',info:(name,text)=>{const b=make('button');b.dataset.tip=text;return b;}},
  button:(text,fn,cls)=>{const b=make('button',cls,text);b.onclick=fn;return b;},
  message(){},changed(){context.dirty=true;},renderSelection(){},syncChecks(){},updateJobIndicator(){},refreshMedia:async()=>{},showJobs(){},
  api:{call:async(name,args)=>{calls.push({name,args});return overrides[name]?overrides[name](args):[];}}
 };
 context.window=context;context.modal=title=>{context.modalEpoch++;context.modalKind=title;get('modal').open=true;get('modalBody').replaceChildren();return get('modalBody');};
 vm.createContext(context);
 vm.runInContext(app.slice(app.indexOf('function resolveModules'),app.indexOf('async function refreshMedia')),context);
 context.renderSelection=context.syncChecks=()=>{};
 vm.runInContext(app.slice(app.indexOf('const importSeen'),app.indexOf('function updateJobIndicator')),context);
 vm.runInContext(documents,context);
 return {context,get,calls,all(node=get('documents')){return [node,...node.children.flatMap(n=>this.all(n))];}};
}
test('intake merges IDs before async inventory refresh without overwriting concurrent edits',async()=>{
 const h=harness(),gate=deferred();h.context.refreshMedia=()=>gate.promise;
 const pending=h.context.importUpdate({id:'intake-a',state:'running',completed:['image-a'],documents:['doc-a']},true);
 assert.deepEqual([...h.context.p.media],['image-a']);assert.deepEqual([...h.context.p.documents],['doc-a']);
 h.context.p.brief='Modification pendant la lecture';h.context.p.revision=8;gate.resolve();await pending;
 assert.equal(h.context.p.revision,8);assert.equal(h.context.p.brief,'Modification pendant la lecture');assert.equal(h.context.dirty,true);
});
test('later intake progress never reselects an explicitly removed document or regresses terminal state',async()=>{
 const h=harness(),job={id:'a',state:'running',completed:[],documents:['doc-a']};await h.context.importUpdate(job,true);h.context.p.documents=[];
 await h.context.importUpdate({...job,state:'done'},true);await h.context.importUpdate(job,true);
 assert.deepEqual([...h.context.p.documents],[]);assert.equal(h.context.jobs.import.state,'done');
});
test('a large import never invalidates the project or reschedules pending manual edits',async()=>{
 const h=harness(),ids=Array.from({length:1001},(_,i)=>'id-'+i);
 h.context.p.documents=['existing'];h.context.dirty=true;
 let resets=0;h.context.changed=()=>{resets++};
 await h.context.importUpdate({id:'lot',destination:'context',state:'running',sequence:10,documents:ids},true);
 assert.equal(h.context.p.documents.length,1000);assert.equal(h.context.p.documents[0],'existing');
 assert.equal(h.context.jobs.import.unattached,2);assert.equal(resets,0);
 await h.context.importUpdate({id:'lot',destination:'context',state:'running',sequence:2,documents:[]},true);
 assert.equal(h.context.jobs.import.sequence,10);
});
test('reloading the editor replays only the unsaved tail of a completed lot',async()=>{
 const h=harness(),job={id:'batch',destination:'context',state:'done',completed:['removed','new'],documents:['seen','next']};
 assert.equal(h.context.resumeImport(job,{id:'batch',media:1,documents:1}),true);
 await h.context.importUpdate(job,true);
 assert.deepEqual([...h.context.p.contextMedia],['new']);assert.deepEqual([...h.context.p.documents],['next']);
 assert.deepEqual({...h.context.importReceipt()},{id:'batch',media:2,documents:2});
});
test('underlying media progress cannot replace the unified intake job',async()=>{
 const h=harness();await h.context.importUpdate({id:'intake',state:'running',documents:[],completed:[]},true);
 await h.context.importUpdate({id:'media-child',state:'done',completed:['x']});assert.equal(h.context.jobs.import.id,'intake');assert.deepEqual(h.context.p.media,[]);
});
test('document selection retains stored originals and the preview displays plain extracted text',async()=>{
 const h=harness({'document-list':()=>[{id:'doc',name:'Brief.txt'}],'document-info':()=>({textContent:'<script>synthetic</script>\nTexte de travail.'})});h.context.p.documents=['doc'];
 await h.context.DocumentsUI.refresh();
 await h.all(h.get('contextDocuments')).find(n=>n.getAttribute('aria-label')==='Ouvrir Brief.txt').onclick();
 assert.match(h.get('modalBody').textContent,/<script>synthetic<\/script>/);assert.equal(h.get('modalBody').children[0].tagName,'pre');
 await h.all(h.get('contextDocuments')).find(n=>n.getAttribute('aria-label')==='Ajouter Brief.txt au montage').onclick();
 await h.all(h.get('contextDocuments')).find(n=>n.getAttribute('aria-label')==='Retirer Brief.txt du contexte').onclick();
 assert.deepEqual([...h.context.p.documents],[]);assert.equal(h.calls.some(x=>/delete|remove/.test(x.name)),false);
 await h.all().find(n=>n.getAttribute('aria-label')==='Ajouter Brief.txt au contexte').onclick();assert.deepEqual([...h.context.p.documents],['doc']);
});
test('a late document preview cannot replace a newer modal',async()=>{
 const gate=deferred(),h=harness({'document-list':()=>[{id:'doc',name:'Brief.txt'}],'document-info':()=>gate.promise});h.context.p.documents=['doc'];await h.context.DocumentsUI.refresh();
 const pending=h.all(h.get('contextDocuments')).find(n=>n.getAttribute('aria-label')==='Ouvrir Brief.txt').onclick();h.context.modal('Styles');gate.resolve({textContent:'late'});await pending;
 assert.equal(h.get('modalBody').textContent,'');assert.equal(h.context.modalKind,'Styles');
});

test('recommendations preserve both manual exclusions and additions, with labelled optional help',async()=>{
 const h=harness({plan:()=>({required:['paper','direction'],optional:['sound'],reasons:{sound:'Une voix peut compléter le scénario.'}})});
 h.context.p.moduleOverrides={paper:false,sound:true,custom:true};await h.context.calculate();
 assert.deepEqual([...h.context.p.modules],['direction','sound','custom']);const item=h.context.choice('sound','skill-choice');
 assert.match(item.textContent,/Optionnel/);assert.match(item.className,/skill-optional/);assert.equal(item.children[1].dataset.tip,'Une voix peut compléter le scénario.');
});
test('older routing replies cannot overwrite a newer route or a different project',async()=>{
 const first=deferred(),second=deferred();let count=0;const h=harness({plan:()=>++count===1?first.promise:second.promise});
 const a=h.context.calculate(),b=h.context.calculate();second.resolve({required:['current'],optional:[]});await b;first.resolve({required:['obsolete'],optional:[]});await a;
 assert.deepEqual([...h.context.p.modules],['current']);
 const gate=deferred();h.context.api.call=()=>gate.promise;const c=h.context.calculate();h.context.p={...h.context.p,modules:['new-project']};h.context.generation++;
 gate.resolve({required:['wrong'],optional:[]});await c;assert.deepEqual(h.context.p.modules,['new-project']);
});


test('document extraction status stays visible without exposing stored paths or inventing text',async()=>{
 const h=harness({'document-list':()=>[{id:'sealed',name:'Protected.pdf',format:'pdf',status:'encrypted',original:'original.pdf'}],'document-info':()=>({status:'encrypted',textContent:''})});
 h.context.p.documents=['sealed'];await h.context.DocumentsUI.refresh();assert.match(h.get('contextDocuments').textContent,/Chiffré/);
 await h.all(h.get('contextDocuments')).find(n=>n.getAttribute('aria-label')==='Ouvrir Protected.pdf').onclick();assert.equal(h.get('modalBody').textContent,'Document chiffré.');
});

test('a previous loadProject response cannot replace the routing of the newly loaded project',async()=>{
 const a=deferred(),b=deferred();let count=0;const h=harness({plan:()=>++count===1?a.promise:b.promise});
 Object.assign(h.context,{selected:0,t:0,length:()=>4,fields(){},renderScenes(){},renderTimeline(){},renderInspector(){},draw(){}});
 vm.runInContext(app.slice(app.indexOf('async function loadProject'),app.indexOf('function fields')),h.context);
 const first={...h.context.p,brief:'Ancien',fps:30,scenes:[{}]},next={...h.context.p,brief:'Nouveau',fps:30,scenes:[{}]};
 const loadingA=h.context.loadProject(first),loadingB=h.context.loadProject(next);b.resolve({required:['current'],optional:[]});await loadingB;a.resolve({required:['old'],optional:[]});await loadingA;
 assert.equal(h.context.p,next);assert.deepEqual([...h.context.p.modules],['current']);
});
