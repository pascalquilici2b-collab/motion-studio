'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),source=fs.readFileSync(path.join(root,'ui/storyboard-ui.js'),'utf8'),app=fs.readFileSync(path.join(root,'ui/app.js'),'utf8');
const content=()=>({reformulation:'Présenter le produit sans modifier le brief.',direction:'Fond sombre, traits nets.',audio:'Silence.',scenes:[{title:'Ouverture',description:'Un cercle apparaît.',motion:'Apparition progressive.',duration:2,screenText:'Bonjour',audio:'Silence.',sourceIds:[]},{title:'Conclusion',description:'Un titre centré.',motion:'Le titre reste fixe.',duration:3,screenText:'À bientôt',audio:'Silence.',sourceIds:[]}]});
const draft=(id='draft-1',revision=4)=>({id,version:1,baseRevision:revision,fingerprint:'fixture',createdAt:'2026-12-04T10:00:00Z',content:content(),options:{provider:'codex',mode:'edit',effort:'high',settings:{seconds:5}}});
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const turn=()=>new Promise(setImmediate);
function harness(initial=null,overrides={}){
 let document;
 class Element{
  constructor(tag,cls='',text=''){this.tagName=tag;this.className=cls;this.text=text;this.children=[];this.parentElement=null;this.attributes={};this.listeners={};this.dataset={};this.hidden=false;this.disabled=false;this.open=false;this._value='';this.classList={add:n=>this.className+=' '+n,toggle:(n,on)=>{this.className=this.className.split(' ').filter(x=>x!==n).concat(on?[n]:[]).join(' ')}};}
  append(...nodes){for(const node of nodes){node.parentElement=this;this.children.push(node);}}
  prepend(node){node.parentElement=this;this.children.unshift(node);}
  replaceChildren(...nodes){for(const node of this.children)node.parentElement=null;this.children=[];this.append(...nodes);}
  get textContent(){return this.text+this.children.map(n=>n.textContent).join(' ');}set textContent(text){this.text=String(text);this.replaceChildren();}
  get value(){return this._value;}set value(v){this._value=v;if(this.tagName==='progress')this.attributes.value=String(v);}
  setAttribute(n,v){this.attributes[n]=String(v);}getAttribute(n){return this.attributes[n]??null;}removeAttribute(n){delete this.attributes[n];}
  contains(n){return n===this||this.children.some(child=>child.contains(n));}get isConnected(){return document.body.contains(this);}
  focus(){if(this.isConnected&&!this.disabled)document.activeElement=this;}
  addEventListener(name,fn){(this.listeners[name]??=[]).push(fn);}
  dispatch(name){const e={target:this,defaultPrevented:false,preventDefault(){this.defaultPrevented=true;},stopImmediatePropagation(){}};for(const fn of this.listeners[name]||[])fn(e);return e;}
  close(){this.open=false;context.modalEpoch++;this.dispatch('close');}
 }
 const all=node=>[node,...node.children.flatMap(all)],make=(tag,cls,text)=>new Element(tag,cls,text);
 document={body:make('body'),createElement:tag=>make(tag),getElementById:id=>all(document.body).find(n=>n.id===id)||null};document.activeElement=document.body;const get=id=>document.getElementById(id);
 for(const [id,tag] of [['modal','dialog'],['generateBtn','button'],['storyboardBtn','button'],['prompt','textarea'],['provider','select'],['creationMode','select'],['effort','select'],['jobsBtn','button'],['importBtn','button'],['exportBtn','button']]){const n=make(tag);n.id=id;document.body.append(n);}
 for(const [id,tag] of [['modalTitle','h2'],['modalBody','div'],['modalActions','div'],['closeModal','button']]){const n=make(tag);n.id=id;get('modal').append(n);}
 get('provider').value='codex';get('creationMode').value='edit';get('effort').value='high';
 const calls=[],items=initial?[structuredClone(initial)]:[],outside=[];
 const context={window:null,document,$:get,el:make,structuredClone,setTimeout:()=>1,clearTimeout(){},modalEpoch:0,modalKind:'',generation:1,dirty:false,savePromise:null,
  p:{revision:4,brief:'Une courte présentation.',fps:30,production:{seconds:5},media:[],modules:[],moduleOverrides:{},scenes:[{title:'Montage intact'}]},jobs:{},mediaMap:new Map(),
  UI:{icon:()=>make('svg'),setIcon(){},hideTooltip(){},info:()=>make('button'),featureIcon:()=> 'film'},
  flush:async()=>{},fail:e=>outside.push(e),message:text=>outside.push(text),updateJobIndicator(){},
  button:(text,fn,cls)=>{const b=make('button',cls,text);b.onclick=fn;return b;},films(){},qualityView(){},addMedia(){},
  api:{call:async(name,args={})=>{
   calls.push({name,args:structuredClone(args)});if(overrides[name])return overrides[name](args,context);
   if(name==='storyboard-get'){const d=args.id?items.find(d=>d.id===args.id):items[0];return {draft:d?structuredClone(d):null,history:items.map(x=>({id:x.id,version:x.version,createdAt:x.createdAt,reformulation:x.content.reformulation})),stale:!!d&&d.baseRevision!==context.p.revision};}
   if(name==='storyboard-save'){const i=items.findIndex(d=>d.id===args.id);assert.equal(items[i].version,args.version);assert.equal(args.revision,context.p.revision);items[i]={...items[i],version:items[i].version+1,content:structuredClone(args.content)};return structuredClone(items[i]);}
   if(name==='assistant-plan')return {id:'plan',mode:'storyboard',state:'running',stage:'preparation',progress:0};
   if(name==='assistant-run')return {id:'creation',mode:'edit',state:'running',progress:0};
   if(name==='assistant-cancel')return true;
   throw Error('Unexpected API '+name);
  }}
 };
 context.window=context;context.modal=title=>{context.modalKind=title;context.modalEpoch++;get('modalTitle').textContent=title;get('modalBody').replaceChildren();get('modalActions').replaceChildren();get('modal').open=true;return get('modalBody');};
 context.showJobs=()=>context.modal('Opérations');vm.createContext(context);vm.runInContext(source,context);
 return {context,get,items,calls,outside,all:()=>all(get('modalBody')),
  init:()=>context.StoryboardUI.init(),prepare:()=>context.StoryboardUI.prepare(),open:()=>context.StoryboardUI.open(),
  button:name=>all(get('modalBody')).find(n=>n.tagName==='button'&&n.text===name),
  field:name=>all(get('modalBody')).find(n=>n.getAttribute('aria-label')===name),
  edit(name,value){const n=this.field(name);assert.ok(n,name);n.value=value;n.oninput();},
  async job(job){context.jobs.assistant=job;await context.StoryboardUI.onJob(job);},
  async done(d=draft('draft-2')){items.unshift(d);await this.job({id:'plan',mode:'storyboard',state:'done',storyboardId:d.id,storyboardVersion:d.version});},
  progress:()=>all(get('modalBody')).filter(n=>n.tagName==='progress'&&!n.hidden),
  error:()=>all(get('modalBody')).find(n=>n.getAttribute('role')==='alert'&&!n.hidden)?.textContent,
  actualJobs(){vm.runInContext(app.slice(app.indexOf('function showJobs(){'),app.indexOf('\nfunction updateJobIndicator')),context);context.showJobs();}
 };
}

test('startup and connected assistant proposals are safe without any open modal',async()=>{
 const h=harness();await h.init();await h.job({mode:'storyboard',state:'running'});assert.equal(h.get('modal').open,false);
 h.context.modal('Styles');const epoch=h.context.modalEpoch;h.context.StoryboardUI.proposed('remote');assert.equal(h.get('storyboardBtn').hidden,false);assert.equal(h.context.modalEpoch,epoch);assert.equal(h.get('modalTitle').textContent,'Styles');assert.equal(h.calls.some(c=>c.name==='assistant-plan'||c.name==='assistant-run'),false);
});

test('first prepare only plans, keeps project unchanged and uses indeterminate progress',async()=>{
 const h=harness();await h.init();const before=structuredClone(h.context.p);await h.prepare();
 assert.deepEqual(h.context.p,before);assert.equal(h.calls.filter(c=>c.name==='assistant-plan').length,1);assert.equal(h.calls.filter(c=>c.name==='assistant-run').length,0);assert.equal(h.progress()[0].getAttribute('value'),null);
 await h.done();assert.equal(h.field('Reformulation complète').value,content().reformulation);assert.equal(h.button('Créer la vidéo').disabled,false);assert.equal(h.calls.filter(c=>c.name==='assistant-run').length,0);
});

test('valid draft reopens without another paid preparation',async()=>{
 const h=harness(draft());await h.init();await h.prepare();assert.equal(h.field('Direction visuelle').value,content().direction);assert.equal(h.calls.some(c=>c.name==='assistant-plan'),false);assert.equal(h.all().filter(n=>n.tagName==='li').length,2);
});

test('edited scenario is saved before creation with the returned version and stored options',async()=>{
 const h=harness(draft());await h.init();await h.open();h.edit('Reformulation complète','Reformulation entière revue.');h.edit('Titre du plan 1','Titre revu');h.edit('Durée du plan 1 · s','2.5');h.edit('Texte à l’écran · plan 1','Texte exact.');
 await h.button('Créer la vidéo').onclick();const save=h.calls.findIndex(c=>c.name==='storyboard-save'),run=h.calls.findIndex(c=>c.name==='assistant-run');assert.ok(save>=0&&run>save);assert.equal(h.items[0].content.scenes[0].screenText,'Texte exact.');assert.equal(h.items[0].content.scenes[0].duration,2.5);
 assert.deepEqual(h.calls[run].args,{revision:4,storyboardId:'draft-1',storyboardVersion:2,provider:'codex'});assert.equal(h.get('modalTitle').textContent,'Opérations');assert.equal(h.context.p.scenes[0].title,'Montage intact');
});

for(const state of ['error','cancelled'])test(`regeneration ${state} retains saved edits and never creates`,async()=>{
 const h=harness(draft());await h.init();await h.open();h.edit('Description du plan 1','Description conservée.');h.field('Modifications demandées').value='Ralentir les mouvements.';
 await h.button('Régénérer').onclick();const request=h.calls.find(c=>c.name==='assistant-plan').args;assert.equal(request.previousId,'draft-1');assert.equal(request.feedback,'Ralentir les mouvements.');assert.equal(request.provider,'codex');
 await h.job({id:'plan',mode:'storyboard',state,error:state==='error'?'Échec synthétique':null});assert.equal(h.field('Description du plan 1').value,'Description conservée.');assert.equal(h.calls.some(c=>c.name==='assistant-run'),false);assert.equal(h.button('Régénérer').disabled,false);
});

test('completion after close never reopens; the latest proposal remains accessible',async()=>{
 const h=harness(draft());await h.init();await h.open();await h.button('Régénérer').onclick();await h.button('Fermer').onclick();await h.done();assert.equal(h.get('modal').open,false);assert.equal(h.get('storyboardBtn').hidden,false);await h.open();assert.equal(h.field('Titre du plan 1').value,'Ouverture');assert.equal(h.button('Créer la vidéo').disabled,false);
});

test('late get after navigation cannot replace the new modal or start planning',async()=>{
 const gate=deferred(),h=harness(null,{'storyboard-get':()=>gate.promise});const pending=h.prepare();await turn();h.context.modal('Styles');gate.resolve({draft:null,history:[],stale:false});await pending;assert.equal(h.get('modalTitle').textContent,'Styles');assert.equal(h.calls.some(c=>c.name==='assistant-plan'),false);
});

for(const type of ['dirty','savePromise','generation'])test(`flush ${type} blocks all assistant requests`,async()=>{
 const h=harness(draft());await h.init();h.context.flush=async()=>{if(type==='generation')h.context.generation++;else h.context[type]=type==='dirty'?true:Promise.resolve();};await h.prepare();assert.equal(h.calls.some(c=>c.name.startsWith('assistant-')),false);assert.match(h.error(),/enregistré/);
});

test('stale is visible, cannot create, and regenerates from the stored draft',async()=>{
 const h=harness(draft('old',3));await h.init();await h.open();assert.equal(h.button('Créer la vidéo').disabled,true);assert.match(h.get('modalBody').textContent,/Le projet a changé/);await h.button('Régénérer').onclick();assert.equal(h.calls.find(c=>c.name==='assistant-plan').args.previousId,'old');assert.equal(h.calls.some(c=>c.name==='storyboard-save'||c.name==='assistant-run'),false);await h.done();assert.equal(h.button('Créer la vidéo').disabled,false);
});

test('edits becoming stale are retained with an explicit regeneration notice',async()=>{
 const h=harness(draft());await h.init();await h.open();h.edit('Description du plan 1','Modification locale');h.context.p.revision++;h.context.StoryboardUI.projectChanged();assert.match(h.get('modalBody').textContent,/modifications non enregistrées restent/);assert.equal(h.field('Description du plan 1').value,'Modification locale');await h.button('Régénérer').onclick();await h.job({mode:'storyboard',state:'cancelled'});assert.equal(h.field('Description du plan 1').value,'Modification locale');assert.equal(h.calls.some(c=>c.name==='storyboard-save'),false);
});

test('close saves local edits; save failure keeps the open proposal intact',async()=>{
 const h=harness(draft());await h.init();await h.open();h.edit('Son','Ambiance discrète.');await h.button('Fermer').onclick();assert.equal(h.get('modal').open,false);await h.open();assert.equal(h.field('Son').value,'Ambiance discrète.');
 const failed=harness(draft(),{'storyboard-save':async()=>{throw Error('Échec sauvegarde');}});await failed.init();await failed.open();failed.edit('Son','Conserver ce texte');await failed.button('Fermer').onclick();assert.equal(failed.get('modal').open,true);assert.equal(failed.field('Son').value,'Conserver ce texte');assert.equal(failed.error(),'Échec sauvegarde');
});

test('disabled fieldset does not bypass content validation before save/create',async()=>{
 const h=harness(draft());await h.init();await h.open();h.edit('Mouvement du plan 1','');await h.button('Créer la vidéo').onclick();assert.match(h.error(),/Mouvement/);assert.equal(h.calls.some(c=>c.name==='storyboard-save'||c.name==='assistant-run'),false);
});

test('jobs use measured installation progress, tool counts, bytes and folded logs',()=>{
 const h=harness();h.context.jobs={install:{state:'running',stageLabel:'Téléchargement',progress:null,completedComponents:2,totalComponents:8,transferred:1024,total:4096,log:'Journal conservé'}};h.actualJobs();assert.equal(h.progress()[0].getAttribute('value'),null);assert.match(h.get('modalBody').textContent,/Outils : 2\/8/);assert.match(h.get('modalBody').textContent,/1 Ko \/ 4 Ko/);assert.match(h.get('modalBody').textContent,/Journal conservé/);assert.equal(h.all().find(n=>n.tagName==='details').open,false);
 h.context.jobs.install.progress=37.5;h.context.showJobs();assert.equal(h.progress()[0].value,37.5);
 h.context.jobs={assistant:{mode:'storyboard',state:'running',progress:99}};h.context.showJobs();assert.equal(h.progress()[0].getAttribute('value'),null);
});

test('main create entry point delegates to preparation and routes proposal events',()=>{
 assert.doesNotMatch(app,/api\.call\('assistant-run'/);assert.match(app,/await StoryboardUI.prepare\(\)/);assert.match(app,/event.type==='storyboard'\)window.StoryboardUI\?\.proposed/);
 const html=fs.readFileSync(path.join(root,'ui/index.html'),'utf8');assert.match(html,/>Préparer<\/button>/);assert.match(html,/id="storyboardBtn"/);assert.ok(html.indexOf('src="storyboard-ui.js"')<html.indexOf('src="app.js"'));
});

test('beforeClose saves all edited copies even when another panel replaced Scénario',async()=>{
 const h=harness(draft());await h.init();await h.open();h.edit('Son','Premier son modifié');
 h.context.modal('Styles');h.items.unshift(draft('draft-2'));await h.open();h.edit('Son','Deuxième son modifié');h.context.modal('Mises à jour');
 await h.context.StoryboardUI.beforeClose();assert.equal(h.calls.filter(c=>c.name==='storyboard-save').length,2);
 assert.equal(h.items.find(d=>d.id==='draft-1').content.audio,'Premier son modifié');assert.equal(h.items.find(d=>d.id==='draft-2').content.audio,'Deuxième son modifié');assert.equal(h.get('modalTitle').textContent,'Mises à jour');
});

test('beforeClose blocks stale edits until explicit discard, with stored content preserved',async()=>{
 const h=harness(draft());await h.init();await h.open();h.edit('Son','À conserver localement');h.context.p.revision++;h.context.StoryboardUI.projectChanged();h.context.modal('Mises à jour');
 await assert.rejects(h.context.StoryboardUI.beforeClose(),/périmées ou en conflit/);assert.equal(h.calls.some(c=>c.name==='storyboard-save'),false);
 await h.open();assert.equal(h.field('Son').value,'À conserver localement');await h.button('Abandonner les modifications non enregistrées').onclick();await h.context.StoryboardUI.beforeClose();assert.equal(h.items[0].content.audio,'Silence.');assert.equal(h.field('Son').value,'Silence.');
});

test('beforeClose storage failure retains edits and stops closure instead of swallowing the error',async()=>{
 const h=harness(draft(),{'storyboard-save':async()=>{throw Error('Disque indisponible');}});await h.init();await h.open();h.edit('Son','Texte à ne pas perdre');h.context.modal('Atelier');
 await assert.rejects(h.context.StoryboardUI.beforeClose(),/Disque indisponible/);await h.open();assert.equal(h.field('Son').value,'Texte à ne pas perdre');assert.equal(h.button('Abandonner les modifications non enregistrées').disabled,false);
});

test('beforeClose during pending preparation prevents a late assistant start',async()=>{
 const gate=deferred(),h=harness();h.context.flush=()=>gate.promise;const prepare=h.prepare();await turn();const close=h.context.StoryboardUI.beforeClose();gate.resolve();await prepare;await close;assert.equal(h.calls.some(c=>c.name.startsWith('assistant-')),false);
});

test('duration validation uses ceil of the minimum frame count at 24 fps',async()=>{
 const d=draft();d.content.scenes=Array.from({length:4},()=>({...content().scenes[0],duration:.1}));const h=harness(d);h.context.p.fps=24;await h.init();await h.open();h.edit('Son','Silence conservé');await h.button('Créer la vidéo').onclick();assert.equal(h.calls.filter(c=>c.name==='assistant-run').length,1);assert.equal(h.error(),undefined);
});


test('semantic freshness keeps edits after a manual selection save, despite an older baseRevision',async()=>{
 let h;h=harness(draft(),{'storyboard-get':()=>({draft:structuredClone(h.items[0]),history:[],stale:false})});
 await h.init();await h.open();h.edit('Reformulation complète','Texte encore en cours.');
 h.context.p.moduleOverrides.sound=false;h.context.p.revision=5;await h.context.StoryboardUI.projectChanged();
 assert.equal(h.button('Créer la vidéo').disabled,false);assert.equal(h.field('Reformulation complète').value,'Texte encore en cours.');
 await h.button('Créer la vidéo').onclick();assert.equal(h.items[0].content.reformulation,'Texte encore en cours.');
 assert.equal(h.calls.find(x=>x.name==='assistant-run').args.revision,5);
});

test('creation awaits routing of the current edited scenario and flushes its selected modules',async()=>{
 let h;h=harness(draft(),{'storyboard-get':()=>({draft:structuredClone(h.items[0]),history:[],stale:false})});await h.init();await h.open();
 h.edit('Description du plan 1','Un personnage de papier tourne.');const gate=deferred(),queries=[];
 h.context.calculate=async(mark,content,guard)=>{queries.push(structuredClone(content));await gate.promise;if(guard()){h.context.p.modules=['papercraft'];h.context.dirty=true;}};
 h.context.flush=async()=>{if(h.context.dirty){h.context.p.revision++;h.context.dirty=false;}};
 const creating=h.button('Créer la vidéo').onclick();await turn();assert.equal(h.calls.some(x=>x.name==='assistant-run'),false);
 gate.resolve();await creating;assert.ok(queries.length>=2);assert.equal(queries[0].scenes[0].description,'Un personnage de papier tourne.');
 assert.equal(h.calls.find(x=>x.name==='assistant-run').args.revision,h.context.p.revision);assert.deepEqual(h.context.p.modules,['papercraft']);
});

test('a late recommendation cannot apply after editing again or navigating away',async()=>{
 const h=harness(draft());await h.init();await h.open();const gates=[],applied=[];
 h.context.calculate=async(mark,content,guard)=>{const gate=deferred();gates.push(gate);await gate.promise;if(guard())applied.push(content.reformulation);};
 const first=h.context.StoryboardUI.refreshRouting();h.edit('Reformulation complète','Nouvelle reformulation');gates[0].resolve();await first;assert.deepEqual(applied,[]);
 const second=h.context.StoryboardUI.refreshRouting();h.context.modal('Configuration');gates[1].resolve();await second;assert.deepEqual(applied,[]);
});

test('beforeClose trusts semantic freshness for all edited copies after a module-only revision',async()=>{
 let h;h=harness(draft(),{'storyboard-get':()=>({draft:structuredClone(h.items[0]),history:[],stale:false})});await h.init();await h.open();h.edit('Son','Voix relue.');
 h.context.modal('Mises à jour');h.context.p.revision=8;await h.context.StoryboardUI.beforeClose();
 assert.equal(h.items[0].content.audio,'Voix relue.');assert.equal(h.calls.find(x=>x.name==='storyboard-save').args.revision,8);
});


test('routing autosave validates freshness before enabling Create; its late project echo cannot disable it again',async()=>{
 let h;h=harness(draft(),{'storyboard-get':args=>({draft:structuredClone(h.items.find(d=>d.id===args.id)||h.items[0]),history:[],stale:false})});await h.init();await h.open();
 h.context.calculate=async()=>{if(!h.context.p.modules.includes('papercraft')){h.context.p.modules=['papercraft'];h.context.dirty=true;}};
 h.context.flush=async()=>{if(h.context.dirty){h.context.p.revision++;h.context.dirty=false;}};
 await h.done(draft('new-route',4));assert.equal(h.context.p.revision,5);assert.equal(h.button('Créer la vidéo').disabled,false);
 const echo=h.context.StoryboardUI.projectChanged();assert.equal(h.button('Créer la vidéo').disabled,false,'a validated routing save must not cause another disabled interval');await echo;
 assert.equal(h.button('Créer la vidéo').disabled,false);
});

test('freshness cached for a routing save never hides a later creative change',async()=>{
 let h,stale=false;h=harness(draft(),{'storyboard-get':args=>({draft:structuredClone(h.items.find(d=>d.id===args.id)||h.items[0]),history:[],stale})});await h.init();await h.open();h.edit('Reformulation complète','Copie manuelle conservée.');
 h.context.p.revision++;h.context.p.brief='Une autre vidéo';stale=true;const checking=h.context.StoryboardUI.projectChanged();assert.equal(h.button('Créer la vidéo').disabled,true);await checking;
 assert.equal(h.button('Créer la vidéo').disabled,true);assert.equal(h.field('Reformulation complète').value,'Copie manuelle conservée.');
});

test('creation awaits account selection and uses the live provider over the proposal provider',async()=>{
 const h=harness(draft()),gate=deferred();await h.init();await h.open();
 h.context.AccountsUI={ready:()=>gate.promise};const creating=h.button('Créer la vidéo').onclick();await turn();assert.equal(h.calls.some(c=>c.name==='assistant-run'),false);
 h.get('provider').value='local';gate.resolve();await creating;assert.equal(h.calls.find(c=>c.name==='assistant-run').args.provider,'local');assert.equal(h.items[0].options.provider,'codex');assert.equal(h.context.p.revision,4);
});
