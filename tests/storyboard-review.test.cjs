'use strict';

// Review regressions: run actual UI code with a minimal in-memory DOM and IPC.
// No Electron, browser, file writes, account or model is launched.
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const base=path.resolve(__dirname,'..');
const source=fs.readFileSync(path.join(base,'ui/storyboard-ui.js'),'utf8');
const appSource=fs.readFileSync(path.join(base,'ui/app.js'),'utf8').replace(/\r\n/g,'\n');
const clone=value=>structuredClone(value);
class Element {
 constructor(tag){this.tagName=tag;this.children=[];this.attributes={};this.dataset={};this.parent=null;this.value='';this._text='';this.open=false;this.listeners={};}
 get isConnected(){return !!this.connected||!!this.parent?.isConnected;}
 get textContent(){return this._text+this.children.map(n=>n.textContent).join('');}
 set textContent(value){this._text=String(value);this.replaceChildren();}
 append(...nodes){for(const node of nodes){node.parent=this;this.children.push(node);}}
 prepend(...nodes){for(const node of nodes)node.parent=this;this.children.unshift(...nodes);}
 replaceChildren(...nodes){for(const node of this.children)node.parent=null;this.children=[];this.append(...nodes);}
 setAttribute(key,value){this.attributes[key]=String(value);}
 removeAttribute(key){delete this.attributes[key];}
 addEventListener(name,fn){(this.listeners[name]??=[]).push(fn);}
 close(){this.open=false;}
 focus(){}
}
function harness(){
 const elements=new Map(),calls=[];
 const get=id=>{if(!elements.has(id)){const node=new Element(id);node.connected=true;elements.set(id,node);}return elements.get(id);};
 get('provider').value='claude';get('creationMode').value='html';get('effort').value='high';
 const p={revision:7,brief:'Présenter un atelier',fps:30,media:[],production:{seconds:2}};
 let packet={stale:false,history:[{id:'draft-a',version:1,reformulation:'Montrer un atelier.'}],draft:{id:'draft-a',version:1,baseRevision:7,content:{reformulation:'Montrer un atelier.',direction:'Fond sombre.',audio:'Silence.',scenes:[{title:'Ouverture',description:'Un titre apparaît.',motion:'Fondu.',duration:2,screenText:'ORIGINAL',audio:'Silence.',sourceIds:[]}]}}};
 const api={call:async(name,data)=>{
  calls.push({name,data:clone(data)});
  if(name==='storyboard-get')return clone(packet);
  if(name==='storyboard-save'){
   assert.equal(data.revision,7);assert.equal(data.version,packet.draft.version);
   packet.draft={...packet.draft,version:packet.draft.version+1,content:clone(data.content)};return clone(packet.draft);
  }
  if(name==='close-ready')return true;
  throw Error('Unexpected IPC: '+name);
 }};
 const context=vm.createContext({window:{},document:{createElement:tag=>new Element(tag)},structuredClone,$:get,api,p,jobs:{},
  generation:0,dirty:false,savePromise:null,modalEpoch:0,modalKind:'',mediaMap:new Map(),
  UI:{icon:()=>new Element('svg'),setIcon(){},info:()=>new Element('button')},flush:async()=>{},updateJobIndicator(){},playback(){},
  fail(error){throw error;},showJobs(){throw Error('Unexpected creation');},
  modal(title){context.modalEpoch++;context.modalKind=title;get('modal').open=true;get('modalBody').replaceChildren();get('modal').append(get('modalBody'));return get('modalBody');}
 });
 context.window=context;
 vm.runInContext(source,context,{filename:'storyboard-ui.js',timeout:10000});
 const first=appSource.indexOf(' api.on(')+' api.on('.length,last=appSource.indexOf(');\n if(typeof setupUpdatesUI',first);
 assert.ok(first>0&&last>first,'App event handler must be isolated without booting UI');
 context.receive=vm.runInContext('('+appSource.slice(first,last)+')',context,{filename:'app.js (event handler)',timeout:10000});
 const nodes=()=>{const result=[],visit=node=>{result.push(node);node.children.forEach(visit);};visit(get('modalBody'));return result;};
 return {context,calls,ui:context.window.StoryboardUI,get packet(){return clone(packet);},
  input(label,value){const node=nodes().find(n=>n.attributes['aria-label']===label);assert.ok(node,'Missing field '+label);node.value=value;node.oninput();},
  button(text){const node=nodes().find(n=>n.tagName==='button'&&n.textContent===text);assert.ok(node,'Missing button '+text);return node;}
 };
}

test('review: assistant job arriving before the storyboard panel opens has no unhandled rejection',async()=>{
 for(const mode of ['html','storyboard']){
  const h=harness(),job={mode,state:'running',id:'running-job'};h.context.jobs.assistant=job;
  await assert.doesNotReject(h.ui.onJob(job));
 }
});

test('review control: closing the scenario panel saves manual changes before closing it',async()=>{
 const h=harness();await h.ui.open();h.input('Texte à l’écran · plan 1','MODIFICATION UTILISATEUR');
 await h.button('Fermer').onclick();
 assert.equal(h.packet.draft.content.scenes[0].screenText,'MODIFICATION UTILISATEUR');
 assert.equal(h.calls.filter(c=>c.name==='storyboard-save').length,1);
});

test('review: closing the app must persist or block unsaved storyboard edits before close-ready',async()=>{
 const h=harness();await h.ui.open();h.input('Texte à l’écran · plan 1','MODIFICATION UTILISATEUR');
 await h.context.receive({type:'closing'});
 const closed=h.calls.some(c=>c.name==='close-ready');
 assert.ok(!closed||h.packet.draft.content.scenes[0].screenText==='MODIFICATION UTILISATEUR','close-ready was sent while manual storyboard edits still existed only in renderer memory');
});
