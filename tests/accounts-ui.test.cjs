'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),source=fs.readFileSync(path.join(root,'ui/accounts-ui.js'),'utf8');
const snapshot=(selected='claude',providers={},extra={})=>({selected,providers:{claude:{state:'disconnected'},codex:{state:'disconnected'},local:{state:'unknown',models:[]},...providers},local:{engine:'ollama',url:'http://127.0.0.1:11434',model:''},busy:false,...extra});
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const turn=()=>new Promise(setImmediate);
function harness(initial=snapshot(),handlers={}){
 let document;
 class Element{
  constructor(tag){this.tagName=tag;this.children=[];this.attributes={};this.dataset={};this.listeners={};this.text='';this._value='';this.hidden=false;this.disabled=false;this.open=false;}
  append(...nodes){for(const node of nodes){node.parentElement=this;this.children.push(node);}}prepend(n){n.parentElement=this;this.children.unshift(n);}
  replaceChildren(...nodes){this.children=[];this.append(...nodes);}get textContent(){return this.text+this.children.map(n=>n.textContent).join('');}set textContent(v){this.text=String(v);this.replaceChildren();}
  get value(){return this._value;}set value(v){if(this.tagName==='progress'&&!Number.isFinite(Number(v)))throw TypeError('Progress must be finite');this._value=v;if(this.tagName==='progress')this.attributes.value=String(v);}
  setAttribute(n,v){this.attributes[n]=String(v);}getAttribute(n){return this.attributes[n]??null;}removeAttribute(n){delete this.attributes[n];}
  contains(n){return this===n||this.children.some(c=>c.contains(n));}focus(){if(!this.disabled&&!this.hidden)document.activeElement=this;}
  addEventListener(name,fn){(this.listeners[name]??=[]).push(fn);}dispatch(name,extra={}){const event={target:this,preventDefault(){},stopPropagation(){},...extra};for(const fn of this.listeners[name]||[])fn(event);}
  matches(selector){return selector===':popover-open'&&this.open;}showPopover(){this.open=true;this.dispatch('toggle',{newState:'open'});}hidePopover(){this.open=false;this.dispatch('toggle',{newState:'closed'});}
 }
 const all=n=>[n,...n.children.flatMap(all)],make=tag=>new Element(tag);document={body:make('body'),createElement:make};document.activeElement=document.body;
 const get=id=>all(document.body).find(n=>n.id===id);
 for(const [id,tag] of [['accountsBtn','button'],['accountsName','span'],['accountsState','span'],['provider','select'],['editor','input'],['modal','dialog']]){const n=make(tag);n.id=id;document.body.append(n);}get('provider').value='claude';
 const calls=[],listeners=[],storage=new Map();let configured=0;
 const context={window:null,document,$:get,localStorage:{setItem:(k,v)=>storage.set(k,v)},p:{revision:7,brief:'Conserver',scenes:[{title:'Intact'}]},generation:3,dirty:false,
  UI:{icon:name=>{const n=make('svg');n.dataset.icon=name;n.setAttribute('aria-hidden','true');return n;},setIcon:(n,name)=>{n.dataset.icon=name;},hideTooltip(){},info:(name,text)=>{const n=make('button');n.setAttribute('aria-label','À propos de '+name);n.dataset.tip=text;return n;}},
  api:{on:fn=>listeners.push(fn),call:async(name,args)=>{calls.push({name,args:name==='account-code'?{provider:args.provider,redacted:true}:structuredClone(args)});if(handlers[name])return handlers[name](args);if(name==='account-status')return initial;throw Error('Unexpected API '+name);}},connect:async()=>{configured++;}
 };context.window=context;vm.runInNewContext(source,context);
 return {context,get,document,calls,storage,listeners,configured:()=>configured,setup:()=>context.setupAccountsUI(),open:()=>context.AccountsUI.open(),close:()=>context.AccountsUI.close(true),emit:value=>listeners.forEach(fn=>fn({type:'accounts',status:value})),all:()=>all(document.body),field:label=>all(document.body).find(n=>n.getAttribute('aria-label')===label),button:label=>all(document.body).find(n=>n.tagName==='button'&&n.text===label),async choose(label){const radio=this.field(label);radio.checked=true;radio.onchange();await context.AccountsUI.ready();}};
}
test('startup is optional, idempotent and does not open, focus or mutate the project',async()=>{
 const h=harness(null,{'account-status':()=>{throw Error('Unknown action');}}),before=structuredClone(h.context.p);h.get('editor').focus();await h.setup();await h.setup();
 assert.deepEqual(h.calls.map(x=>x.name),['account-status']);assert.equal(h.listeners.length,1);assert.equal(h.get('accountsMenu').open,false);assert.equal(h.document.activeElement,h.get('editor'));assert.deepEqual(h.context.p,before);
 await h.choose('ChatGPT');assert.equal(h.get('provider').value,'codex');assert.equal(h.get('accountsState').textContent,'Non vérifié');
});
test('provider switching syncs the legacy select and leaves project, revision and modal intact',async()=>{
 const h=harness(snapshot(),{'account-select':({provider})=>snapshot(provider)});await h.setup();const before=structuredClone(h.context.p);h.get('modal').open=true;await h.choose('ChatGPT');
 assert.equal(h.get('provider').value,'codex');assert.equal(h.storage.get('studio-provider'),'codex');assert.equal(h.get('modal').open,true);assert.deepEqual(h.context.p,before);assert.equal(h.context.dirty,false);assert.equal(h.context.generation,3);
 assert.deepEqual(h.calls.map(x=>x.name),['account-status','account-select']);
});
test('login URL is not success; only connected status confirms login and never opens a menu',async()=>{
 const h=harness(snapshot(),{'account-login':()=>snapshot('claude',{claude:{state:'connecting',loginUrl:'https://example.invalid/login'}},{busy:true})});await h.setup();h.open();await h.button('Se connecter').onclick();
 assert.equal(h.get('accountsState').textContent,'Connexion en cours…');assert.equal(h.button('Ouvrir la connexion').hidden,false);h.close();h.get('editor').focus();h.emit(snapshot('claude',{claude:{state:'connected'}}));
 assert.equal(h.get('accountsState').textContent,'Connexion réussie');assert.equal(h.get('accountsMenu').open,false);assert.equal(h.document.activeElement,h.get('editor'));
});
test('a late initial response cannot overwrite a newer account event',async()=>{
 const gate=deferred(),h=harness(null,{'account-status':()=>gate.promise});const setup=h.setup();h.emit(snapshot('codex',{codex:{state:'connected'}}));gate.resolve(snapshot());await setup;assert.equal(h.get('provider').value,'codex');assert.equal(h.get('accountsState').textContent,'Connexion réussie');
});
test('failed selection restores the actual provider and renders errors as plain text',async()=>{
 const h=harness(snapshot(),{'account-select':()=>{throw Error('<img src=x>');}});await h.setup();h.get('provider').value='codex';h.get('provider').dispatch('change');await h.context.AccountsUI.ready();
 assert.equal(h.get('provider').value,'claude');assert.equal(h.all().find(n=>n.getAttribute('role')==='alert').textContent,'<img src=x>');assert.equal(h.all().some(n=>n.tagName==='img'),false);
});
test('cancel remains available while login IPC is pending and its result wins',async()=>{
 const gate=deferred(),h=harness(snapshot(),{'account-login':()=>gate.promise,'account-cancel':()=>snapshot()});await h.setup();const login=h.button('Se connecter').onclick();await turn();assert.equal(h.button('Annuler').hidden,false);await h.button('Annuler').onclick();gate.resolve(snapshot('claude',{claude:{state:'connected'}}));await login;assert.equal(h.get('accountsState').textContent,'Non connecté');
});
test('missing CLI installation is explicit with measured or indeterminate progress',async()=>{
 const h=harness(snapshot('codex',{codex:{state:'missing'}}),{'account-install':()=>snapshot('codex',{codex:{state:'installing',progress:null}},{busy:true})});await h.setup();assert.equal(h.calls.length,1);await h.button('Installer et se connecter').onclick();const progress=h.field('Installation de l’assistant');assert.equal(progress.hidden,false);assert.equal(progress.getAttribute('value'),null);assert.equal(h.field('Claude').disabled,true);
 h.emit(snapshot('codex',{codex:{state:'installing',progress:42}},{busy:true}));assert.equal(progress.value,42);assert.equal(h.button('Annuler').hidden,false);
});
test('manual browser reopening only invokes the allowed backend action',async()=>{
 const h=harness(snapshot('claude',{claude:{state:'connecting',loginUrl:'https://example.invalid/login'}}),{'account-open-login':()=>true});await h.setup();await h.button('Ouvrir la connexion').onclick();assert.deepEqual(h.calls.at(-1),{name:'account-open-login',args:{provider:'claude'}});
});
test('authentication codes are masked, immediately cleared and never stored',async()=>{
 let submitted=false;const h=harness(snapshot('claude',{claude:{state:'connecting',needsCode:true}}),{'account-code':args=>{assert.equal(args.code,'synthetic-code');submitted=true;return snapshot('claude',{claude:{state:'connected'}});}});await h.setup();h.open();const input=h.field('Code de connexion');assert.equal(input.type,'password');assert.equal(input.autocomplete,'off');input.value='synthetic-code';const sending=h.button('Valider le code').onclick();assert.equal(input.value,'');await sending;assert.equal(submitted,true);assert.equal([...h.storage.values()].includes('synthetic-code'),false);
 h.emit(snapshot('claude',{claude:{state:'connecting',needsCode:true}}));input.value='discard';h.close();assert.equal(input.value,'');assert.equal(h.document.activeElement,h.get('accountsBtn'));
});
test('local settings use only detected models and are saved explicitly without downloading',async()=>{
 const initial=snapshot('local',{local:{state:'connected',models:[{id:'qwen-fixture',label:'Modèle synthétique'}]}}),h=harness(initial,{'account-local':local=>({...initial,local}),'account-models':()=>initial});await h.setup();const before=structuredClone(h.context.p);
 const model=h.field('Modèle local');assert.equal(model.children.some(n=>n.value==='qwen-fixture'),true);model.value='qwen-fixture';model.onchange();assert.equal(h.calls.length,1);await h.button('Appliquer').onclick();assert.equal(h.calls.at(-1).args.model,'qwen-fixture');assert.deepEqual(h.context.p,before);
 h.field('Adresse du moteur').value='http://127.0.0.1:5678';h.field('Adresse du moteur').oninput();h.emit(initial);assert.equal(h.field('Adresse du moteur').value,'http://127.0.0.1:5678');assert.equal(h.field('Modèle local').value,'qwen-fixture');
});
test('folder configuration stays a secondary action; close restores keyboard focus',async()=>{
 const h=harness();await h.setup();h.open();assert.equal(h.get('accountsBtn').getAttribute('aria-expanded'),'true');await h.button('Configurer un dossier').onclick();assert.equal(h.configured(),1);assert.equal(h.get('accountsMenu').open,false);h.open();h.get('accountsMenu').dispatch('keydown',{key:'Escape'});assert.equal(h.document.activeElement,h.get('accountsBtn'));
});
test('assistant start and finish refresh cached busy state without probes or progress polling',async()=>{
 let current=snapshot();const h=harness(null,{'account-status':()=>current});await h.setup();
 current=snapshot('claude',{}, {busy:true});h.listeners.forEach(fn=>fn({type:'assistant',job:{state:'running'}}));await turn();assert.equal(h.field('ChatGPT').disabled,true);
 const count=h.calls.length;h.listeners.forEach(fn=>fn({type:'assistant',job:{state:'running',progress:30}}));await turn();assert.equal(h.calls.length,count);
 current=snapshot();h.listeners.forEach(fn=>fn({type:'assistant',job:{state:'done'}}));await turn();assert.equal(h.field('ChatGPT').disabled,false);assert.equal(h.calls.at(-1).args,undefined);
});
test('static assets and boot keep hidden legacy choices and no remote brand resources',()=>{
 const html=fs.readFileSync(path.join(root,'ui/index.html'),'utf8'),app=fs.readFileSync(path.join(root,'ui/app.js'),'utf8');assert.match(html,/<select id="provider" hidden/);assert.match(html,/<option value="local">IA locale/);assert.ok(html.indexOf('src="accounts-ui.js"')<html.indexOf('src="app.js"'));assert.match(app,/setupAccountsUI/);assert.doesNotMatch(source,/fetch\(|window\.open\(|innerHTML|https:\/\//);
});
