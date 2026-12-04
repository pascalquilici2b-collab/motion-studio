'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),source=fs.readFileSync(path.join(root,'ui/updates-ui.js'),'utf8');
const value=(state,extra={})=>({state,currentVersion:'0.7.0',version:['available','downloading','ready','installing'].includes(state)?'0.7.1':null,progress:0,error:null,checkedAt:null,...extra});
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const turn=()=>new Promise(setImmediate);

// Small DOM with removal/disabled/inert focus behavior. No app, profile, engine
// or installer is launched; the real update UI owns all request/state handling.
function harness(initial=value('idle'),handlers={}){
 let document;
 class Element{
  constructor(tag,cls='',text=''){this.tagName=tag;this.className=cls;this.text=text;this.children=[];this.parentElement=null;this.attributes={};this.dataset={};this.listeners=new Map();this.open=false;this.value='';this._hidden=false;this._disabled=false;this._inert=false;this.tabIndex=tag==='button'?0:-1;this.classList={add:name=>this.className+=' '+name};}
  contains(node){return this===node||this.children.some(child=>child.contains(node));}
  get isConnected(){return document.body.contains(this);}
  get hidden(){return this._hidden;}set hidden(v){this._hidden=v;if(v&&this.contains(document.activeElement))document.activeElement=document.body;}
  get disabled(){return this._disabled;}set disabled(v){this._disabled=v;if(v&&document.activeElement===this)document.activeElement=document.body;}
  get inert(){return this._inert;}set inert(v){this._inert=v;if(v&&this.contains(document.activeElement))document.activeElement=document.body;}
  append(...nodes){for(const node of nodes){node.parentElement=this;this.children.push(node);}}
  prepend(node){node.parentElement=this;this.children.unshift(node);}
  replaceChildren(...nodes){if(this.children.some(child=>child.contains(document.activeElement)))document.activeElement=document.body;for(const child of this.children)child.parentElement=null;this.children=[];this.append(...nodes);}
  remove(){if(!this.parentElement)return;if(this.contains(document.activeElement))document.activeElement=document.body;this.parentElement.children.splice(this.parentElement.children.indexOf(this),1);this.parentElement=null;}
  get textContent(){return this.text+this.children.map(node=>node.textContent).join('');}set textContent(text){this.text=String(text);this.replaceChildren();}
  setAttribute(name,text){this.attributes[name]=String(text);}getAttribute(name){return this.attributes[name]??null;}removeAttribute(name){delete this.attributes[name];}
  focus(){if(!this.isConnected||this.disabled)return;for(let node=this;node;node=node.parentElement)if(node.hidden||node.inert)return;document.activeElement=this;}
  addEventListener(name,fn){if(!this.listeners.has(name))this.listeners.set(name,new Set());this.listeners.get(name).add(fn);}
  removeEventListener(name,fn){this.listeners.get(name)?.delete(fn);}
  dispatch(name){const event={defaultPrevented:false,preventDefault(){this.defaultPrevented=true;}};for(const fn of this.listeners.get(name)||[])fn(event);return event;}
 }
 const all=node=>[node,...node.children.flatMap(all)],make=(tag,cls,text)=>new Element(tag,cls,text);
 document={body:make('body'),createElement:tag=>make(tag),getElementById:id=>all(document.body).find(node=>node.id===id)||null,querySelector:tag=>all(document.body).find(node=>node.tagName===tag)||null};document.activeElement=document.body;
 const get=id=>document.getElementById(id),header=make('header'),main=make('main');document.body.append(header,main);
 for(const [id,tag] of [['updatesBtn','button'],['updatesBadge','span'],['updatesNotice','span']]){const node=make(tag);node.id=id;header.append(node);}
 const editor=make('input');editor.id='editor';main.append(editor);
 const dialog=make('dialog');dialog.id='modal';document.body.append(dialog);const head=make('div');dialog.append(head);
 for(const [id,tag] of [['modalTitle','h2'],['modalActions','div'],['closeModal','button']]){const node=make(tag);node.id=id;head.append(node);}
 const body=make('div');body.id='modalBody';dialog.append(body);
 const calls=[],listeners=[],errors=[];
 const context={window:{},document,modalEpoch:0,modalKind:'',p:{revision:7,name:'Projet inchangé'},generation:1,dirty:false,savePromise:null,
  UI:{icon:()=>make('svg'),setIcon(){},hideTooltip(){},info:(name,text)=>{const node=make('button');node.setAttribute('aria-label','À propos de '+name);node.dataset.tip=text;return node;}},
  $:get,api:{on:fn=>listeners.push(fn),call:async(name,args)=>{calls.push({name,args});if(handlers[name])return handlers[name](args,context);if(name==='update-status')return initial;throw Error('Unexpected API: '+name);}},
  flush:async()=>{},fail:e=>errors.push(e),setTimeout,clearTimeout
 };
 context.window=context;
 context.modal=title=>{context.modalEpoch++;context.modalKind=title;get('modalTitle').textContent=title;body.replaceChildren();get('modalActions').replaceChildren();dialog.open=true;get('closeModal').focus();return body;};
 vm.createContext(context);vm.runInContext(source,context,{filename:'ui/updates-ui.js'});
 return {context,get,document,calls,listeners,errors,all:()=>all(document.body),
  setup:()=>context.setupUpdatesUI(),open:()=>context.updatesView(),
  button:text=>all(body).find(node=>node.tagName==='button'&&node.text===text),
  emit:update=>listeners.forEach(fn=>fn({type:'app-update',update})),
  navigate:title=>{context.modal(title);editor.focus();},
  close:()=>{dialog.open=false;context.modalEpoch++;},
  errorsInPanel:()=>all(body).filter(node=>node.getAttribute('role')==='alert'&&!node.hidden).map(node=>node.textContent)
 };
}

test('setup is idempotent and status/automatic errors never open, notify or focus a dialog',async()=>{
 const h=harness(value('idle'),{'update-status':async()=>{throw Error('Unknown method');}});h.get('editor').focus();
 await h.setup();await h.setup();assert.equal(h.listeners.length,1);assert.deepEqual(h.calls.map(c=>c.name),['update-status']);
 h.emit(value('error',{error:'Erreur réseau'}));assert.equal(h.get('modal').open,false);assert.equal(h.document.activeElement,h.get('editor'));assert.equal(h.get('updatesNotice').textContent,'');assert.doesNotMatch(h.get('updatesBtn').dataset.tip,/Erreur réseau|Unknown/);assert.deepEqual(h.errors,[]);
 h.open();assert.deepEqual(h.errorsInPanel(),['Erreur réseau']);
});

test('available version stays on the badge; events never replace another modal',async()=>{
 const h=harness();await h.setup();h.context.modal('Styles');const epoch=h.context.modalEpoch,focus=h.document.activeElement;
 h.emit(value('available'));assert.equal(h.get('updatesBadge').textContent,'0.7.1');assert.equal(h.get('updatesBadge').hidden,false);assert.match(h.get('updatesBtn').getAttribute('aria-label'),/^Mises à jour.*0\.7\.1/);
 assert.equal(h.context.modalEpoch,epoch);assert.equal(h.get('modalTitle').textContent,'Styles');assert.equal(h.document.activeElement,focus);
 h.emit(value('error',{version:'0.7.1',error:'Hors connexion'}));assert.equal(h.get('updatesNotice').textContent,'');assert.equal(h.get('updatesBadge').textContent,'0.7.1');assert.equal(h.get('modalTitle').textContent,'Styles');
});

test('a late startup snapshot cannot replace a newer event or manual check',async()=>{
 const gate=deferred(),h=harness(value('idle'),{'update-status':()=>gate.promise});const setup=h.setup();h.emit(value('ready'));gate.resolve(value('idle'));await setup;h.open();assert.equal(h.button('Enregistrer et redémarrer').hidden,false);
});

test('manual check errors stay inside the panel and unsafe strings remain plain text',async()=>{
 const h=harness(value('idle'),{'update-check':async()=>{throw Error('<img src=x onerror=alert(1)>');}});await h.setup();h.open();await h.button('Vérifier').onclick();
 assert.deepEqual(h.errorsInPanel(),['<img src=x onerror=alert(1)>']);assert.equal(h.all().filter(node=>node.tagName==='img').length,0);assert.equal(h.get('modal').open,true);assert.equal(h.get('updatesNotice').textContent,'');
});

test('download can be cancelled while its IPC is pending; cancellation waits for confirmation',async()=>{
 const download=deferred();const h=harness(value('available'),{'update-download':()=>download.promise,'update-cancel':async()=>value('downloading',{progress:42})});await h.setup();h.open();
 const pending=h.button('Télécharger').onclick();h.emit(value('downloading',{progress:42.4}));assert.equal(h.button('Annuler').disabled,false);
 const progress=h.all().find(node=>node.tagName==='progress');assert.equal(progress.value,42.4);assert.equal(progress.getAttribute('aria-valuetext'),'42 %');
 await h.button('Annuler').onclick();assert.equal(h.button('Annuler').disabled,true);assert.match(h.get('modalBody').textContent,/Annulation/);
 h.emit(value('available'));download.reject(Error('Cancelled'));await pending;
 assert.equal(h.button('Télécharger').disabled,false);assert.deepEqual(h.errorsInPanel(),[]);assert.equal(h.get('updatesBadge').textContent,'0.7.1');
});

test('progress updates preserve focus; completion moves focus only from a disappearing action',async()=>{
 const h=harness(value('downloading'));await h.setup();h.open();const cancel=h.button('Annuler');cancel.focus();
 h.emit(value('downloading',{progress:150}));assert.equal(h.document.activeElement,cancel);assert.equal(h.all().find(node=>node.tagName==='progress').value,100);
 h.emit(value('ready'));assert.equal(h.document.activeElement,h.button('Enregistrer et redémarrer'));
 h.get('closeModal').focus();h.emit(value('error',{error:'Échec'}));assert.equal(h.document.activeElement,h.get('closeModal'));
});

test('installation awaits flush, sends the new revision once and blocks editing/Escape',async()=>{
 const saved=deferred(),installed=deferred(),h=harness(value('ready'),{'update-install':()=>installed.promise});await h.setup();h.open();h.context.dirty=true;
 h.context.flush=async()=>{await saved.promise;h.context.p.revision=8;h.context.dirty=false;};
 const before=JSON.stringify(h.context.p),pending=h.button('Enregistrer et redémarrer').onclick();await turn();
 assert.equal(h.calls.some(c=>c.name==='update-install'),false);assert.equal(JSON.stringify(h.context.p),before);
 for(const node of [h.document.querySelector('main'),h.document.querySelector('header'),h.get('modalBody'),h.get('modalActions')])assert.equal(node.inert,true);
 assert.equal(h.get('closeModal').disabled,true);assert.equal(h.get('modal').dispatch('cancel').defaultPrevented,true);
 await h.button('Enregistrer et redémarrer').onclick();saved.resolve();await turn();
 assert.equal(h.calls.filter(c=>c.name==='update-install').length,1);assert.equal(h.calls.find(c=>c.name==='update-install').args.revision,8);
 installed.resolve(value('installing'));await pending;assert.equal(h.document.querySelector('main').inert,true);assert.equal(h.get('modal').open,true);
 h.emit(value('error',{error:'Installation impossible'}));assert.equal(h.document.querySelector('main').inert,false);assert.equal(h.get('closeModal').disabled,false);assert.deepEqual(h.errorsInPanel(),['Installation impossible']);
});

for(const failure of ['throw','reload','dirty'])test(`flush ${failure}: no install, exact inert state restored`,async()=>{
 const h=harness(value('ready'));await h.setup();h.open();h.document.querySelector('header').inert=true;
 h.context.flush=async()=>{if(failure==='throw')throw Error('Échec enregistrement');if(failure==='reload'){h.context.p={revision:8};h.context.generation++;}if(failure==='dirty')h.context.dirty=true;};
 await h.button('Enregistrer et redémarrer').onclick();assert.equal(h.calls.some(c=>c.name==='update-install'),false);assert.equal(h.document.querySelector('main').inert,false);assert.equal(h.document.querySelector('header').inert,true);assert.equal(h.get('modal').open,true);assert.equal(h.errorsInPanel().length,1);assert.equal(h.document.activeElement,h.button('Enregistrer et redémarrer'));
});

for(const outcome of ['reject','error'])test(`install ${outcome}: rejection is shown and the editor is unlocked`,async()=>{
 const h=harness(value('ready'),{'update-install':async()=>{if(outcome==='reject')throw Error('Attendez la fin des opérations');return value('error',{error:'Installateur indisponible'});}});await h.setup();h.open();await h.button('Enregistrer et redémarrer').onclick();
 assert.equal(h.document.querySelector('main').inert,false);assert.equal(h.get('closeModal').disabled,false);assert.equal(h.get('modal').open,true);assert.equal(h.errorsInPanel().length,1);assert.equal(h.get('modal').dispatch('cancel').defaultPrevented,false);
});

test('modal replacement during flush cancels installation and never rewrites the new dialog',async()=>{
 const gate=deferred(),h=harness(value('ready'));await h.setup();h.open();h.context.flush=()=>gate.promise;
 const pending=h.button('Enregistrer et redémarrer').onclick();h.context.modal('Opérations');gate.resolve();await pending;
 assert.equal(h.calls.some(c=>c.name==='update-install'),false);assert.equal(h.get('modalTitle').textContent,'Opérations');assert.equal(h.get('modalBody').children.length,0);assert.equal(h.document.querySelector('main').inert,false);
});

test('late action errors after closing the panel do not reopen it or steal focus',async()=>{
 const gate=deferred(),h=harness(value('idle'),{'update-check':()=>gate.promise});await h.setup();h.open();const pending=h.button('Vérifier').onclick();h.close();h.get('editor').focus();gate.reject(Error('Connexion interrompue'));await pending;
 assert.equal(h.get('modal').open,false);assert.equal(h.document.activeElement,h.get('editor'));assert.equal(h.get('updatesNotice').textContent,'');
});

test('unsupported state cannot check, download or install; integration assets precede app.js',async()=>{
 const h=harness(value('unsupported'));await h.setup();h.open();for(const name of ['Vérifier','Télécharger','Annuler','Enregistrer et redémarrer'])assert.equal(h.button(name).hidden,true);
 const html=fs.readFileSync(path.join(root,'ui/index.html'),'utf8'),hardware=fs.readFileSync(path.join(root,'ui/hardware-ui.js'),'utf8');
 assert.match(html,/href="updates.css"/);assert.ok(html.indexOf('src="updates-ui.js"')<html.indexOf('src="app.js"'));assert.match(hardware,/button\('Mises à jour',updatesView/);
 assert.deepEqual(h.calls.map(c=>c.name),['update-status']);
});

test('update install waits for pending storyboard copies to be persisted',async()=>{
 const saved=deferred(),order=[],h=harness(value('ready'),{'update-install':async()=>{order.push('install');return value('installing');}});await h.setup();h.open();
 h.context.StoryboardUI={beforeClose:async()=>{order.push('storyboard');await saved.promise;order.push('saved');}};
 const pending=h.button('Enregistrer et redémarrer').onclick();await turn();assert.deepEqual(order,['storyboard']);assert.equal(h.calls.some(c=>c.name==='update-install'),false);assert.equal(h.document.querySelector('main').inert,true);
 saved.resolve();await pending;assert.deepEqual(order,['storyboard','saved','install']);h.emit(value('error',{error:'Fin du test'}));
});

test('unresolved storyboard edits block update installation and restore editing',async()=>{
 const h=harness(value('ready'));await h.setup();h.open();h.context.StoryboardUI={beforeClose:async()=>{throw Error('Modifications de scénario périmées');}};
 await h.button('Enregistrer et redémarrer').onclick();assert.equal(h.calls.some(c=>c.name==='update-install'),false);assert.equal(h.document.querySelector('main').inert,false);assert.equal(h.get('modal').open,true);assert.deepEqual(h.errorsInPanel(),['Modifications de scénario périmées']);
});
