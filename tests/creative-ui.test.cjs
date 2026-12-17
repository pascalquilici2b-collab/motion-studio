'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const sources={app:fs.readFileSync(path.join(root,'ui/app.js'),'utf8'),creative:fs.readFileSync(path.join(root,'ui/creative-ui.js'),'utf8')};
const turn=()=>new Promise(setImmediate);
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no});return {promise,resolve,reject}}

// Small DOM double for navigation and event routing, not layout or native key
// activation. The real scripts install their own listeners and manage state.
function documentDouble(){
  const listeners=new Map(),nodes=new Map();let document;
  class Element {
    constructor(tag){this.tagName=tag.toLowerCase();this.children=[];this.parentElement=null;this.attributes={};this.dataset={};this.style={};this.className='';this.textContent='';this.value='';this.disabled=false;this.hidden=false;this.open=false;this.listeners=new Map();this.classList={toggle:(name,on)=>{const classes=new Set(this.className.split(/\s+/).filter(Boolean));if(on??!classes.has(name))classes.add(name);else classes.delete(name);this.className=[...classes].join(' ')}};}
    append(...children){for(const child of children){child.parentElement=this;this.children.push(child)}}
    prepend(...children){for(const child of children)child.parentElement=this;this.children.unshift(...children)}
    replaceChildren(...children){for(const child of this.children)child.parentElement=null;this.children=[];this.append(...children)}
    setAttribute(name,value){this.attributes[name]=String(value)}
    getAttribute(name){return this.attributes[name]??(name==='type'?this.type:null)}
    removeAttribute(name){delete this.attributes[name]}
    matches(selectors){return selectors.split(',').some(selector=>{
      selector=selector.trim();
      if(selector.startsWith('.'))return this.className.split(/\s+/).includes(selector.slice(1));
      const m=/^([\w-]+)?(?:\[([\w-]+)(?:=["']?([^"'\]]+)["']?)?\])?$/.exec(selector);
      assert.ok(m,'Unsupported fixture selector: '+selector);
      return (!m[1]||this.tagName===m[1])&&(!m[2]||(m[3]===undefined?this.getAttribute(m[2])!==null:this.getAttribute(m[2])===m[3]));
    })}
    closest(selectors){for(let node=this;node;node=node.parentElement)if(node.matches(selectors))return node;return null}
    querySelectorAll(selectors){return this.children.flatMap(child=>[...(child.matches(selectors)?[child]:[]),...child.querySelectorAll(selectors)])}
    querySelector(selectors){return this.querySelectorAll(selectors)[0]||null}
    contains(child){for(let node=child;node;node=node.parentElement)if(node===this)return true;return false}
    get isConnected(){return document.body.contains(this)}
    get childElementCount(){return this.children.length}
    focus(){document.activeElement=this}
    addEventListener(type,fn){if(!this.listeners.has(type))this.listeners.set(type,[]);this.listeners.get(type).push(fn)}
    showModal(){this.returnFocus=document.activeElement;this.open=true;this.focus()}
    close(){if(!this.open)return;this.open=false;this.returnFocus?.focus();queueMicrotask(()=>{for(const fn of this.listeners.get('close')||[])fn({target:this})})}
    getContext(){return Object.fromEntries(['beginPath','roundRect','fill','arc','moveTo','lineTo','stroke','fillText','save','translate','rotate','restore','closePath','ellipse'].map(name=>[name,()=>{}]))}
  }
  document={body:new Element('body'),activeElement:null,fonts:{load:async()=>{}},
    createElement:tag=>new Element(tag),createTextNode:text=>Object.assign(new Element('text'),{textContent:text}),
    getElementById(id){if(!nodes.has(id)){const node=new Element(id==='modal'?'dialog':id==='creativeBtn'?'button':'div');nodes.set(id,node);document.body.append(node)}return nodes.get(id)},
    addEventListener(type,fn){if(!listeners.has(type))listeners.set(type,[]);listeners.get(type).push(fn)},
    querySelectorAll:selectors=>document.body.querySelectorAll(selectors),
    key(code,target=document.activeElement){const event={code,target,defaultPrevented:false,preventDefault(){this.defaultPrevented=true}};for(const fn of listeners.get('keydown')||[])fn(event);return event}
  };
  document.activeElement=document.body;
  const modal=document.getElementById('modal');
  for(const id of ['modalTitle','modalBody','modalActions','closeModal']){
    const node=new Element(id==='closeModal'?'button':'div');nodes.set(id,node);modal.append(node);
  }
  const caption=new Element('span');caption.className='creative-current';document.getElementById('creativeBtn').append(caption);
  return document;
}

async function harness(){
  const document=documentDouble(),calls=[],holds=new Map(),errors=[],timers=new Map();let timerId=0;
  let project={revision:1,name:'Fixture',brief:'',fps:30,format:'16:9',resolution:720,accent:'#f49bb0',background:'#14151a',media:[],audio:[],layers:[],modules:[],moduleOverrides:{},scenes:[{id:'one',title:'Fixture',duration:4}],creativeDirection:{styleId:'auto',notes:''}};
  const api={async call(name,args){
    calls.push({name,args});
    const hold=holds.get(name);if(hold){holds.delete(name);hold.entered.resolve();await hold.promise;}
    switch(name){
      case 'get':return {project:structuredClone(project),labels:{}};
      case 'catalog':case 'media-list':return [];
      case 'intake-job':return null;
      case 'plan':return {required:[],optional:[]};
      case 'creative-catalog':return {styles:[],references:[],recommended:'auto'};
      case 'save':assert.equal(args.revision,project.revision);project={...structuredClone(args.project),revision:project.revision+1};return structuredClone(project);
      default:throw Error('Unexpected API call: '+name);
    }
  },on(){}};
  const sandbox={document,structuredClone,queueMicrotask,performance:{now:()=>0},
    setTimeout:fn=>{timers.set(++timerId,fn);return timerId},clearTimeout:id=>timers.delete(id),requestAnimationFrame:()=>1,
    MediaPlayer:class {setAssets(){} stop(){} async syncAudio(){}},Composition:{total:p=>p.scenes.reduce((n,s)=>n+s.duration,0)},
    UI:{hideTooltip(){},setIcon(){},icon:()=>document.createElement('span'),info:()=>document.createElement('button')},
    setupProductionUI(){},studio:api,reportError:e=>errors.push(e.message||String(e))
  };
  sandbox.window=sandbox;const context=vm.createContext(sandbox);
  vm.runInContext(sources.creative,context,{filename:'ui/creative-ui.js'});
  vm.runInContext(sources.app,context,{filename:'ui/app.js'});
  // Skip unrelated painting/inspectors before async init resumes. Keep init,
  // loadProject, flush, modal, CreativeUI and every event handler unchanged.
  vm.runInContext('renderLibrary=renderScenes=renderTimeline=renderSelection=renderInspector=draw=()=>{}; fail=reportError;',context);
  const get=id=>document.getElementById(id);
  for(let i=0;i<30&&typeof get('creativeBtn').onclick!=='function';i++)await turn();
  assert.deepEqual(errors,[]);assert.equal(typeof get('creativeBtn').onclick,'function','real app init completed');
  return {document,get,calls,errors,
    hold(name){assert.ok(!holds.has(name));const gate=deferred();gate.entered=deferred();holds.set(name,gate);return gate},
    open:()=>get('creativeBtn').onclick(),
    navigate(title){sandbox.nextTitle=title;vm.runInContext('modal(nextTitle)',context);const input=document.createElement('input');get('modalBody').append(input);input.focus();return input},
    editName(){get('projectName').value='Pending name';get('projectName').oninput()},
    state:()=>vm.runInContext('({playing,t,dirty,revision:p.revision})',context),
    project:()=>structuredClone(project)
  };
}

test('ordinary deferred opening flushes edits, opens Styles and focuses its search',{timeout:3000},async()=>{
  const h=await harness(),save=h.hold('save');h.editName();
  const pending=h.open();await save.entered.promise;
  assert.equal(h.get('modal').open,false);assert.equal(h.calls.filter(c=>c.name==='creative-catalog').length,0);
  save.resolve();await pending;
  assert.equal(h.project().name,'Pending name');assert.equal(h.state().dirty,false);
  assert.equal(h.get('modalTitle').textContent,'Styles');assert.equal(h.get('modal').open,true);
  assert.equal(h.document.activeElement.getAttribute('aria-label'),'Filtrer les styles');
  assert.equal(h.get('modalBody').querySelectorAll('input[type=radio]').length,9);assert.deepEqual(h.errors,[]);
});

for(const phase of ['save','creative-catalog'])for(const navigation of ['replace','close']){
  test(`pending ${phase}: ${navigation} prevents stale opening and focus theft`,{timeout:3000},async()=>{
    const h=await harness();
    // Calling the handler with an existing dialog isolates the close listener:
    // no modal() call after request start can mask a missing close invalidation.
    const previous=navigation==='close'?h.navigate('Dialogue initial'):null;
    const gate=h.hold(phase);if(phase==='save')h.editName();
    const pending=h.open();await gate.entered.promise;
    let focus;
    if(navigation==='replace')focus=h.navigate('Choix plus récent');
    else {assert.equal(h.document.activeElement,previous);h.get('closeModal').onclick();await turn();h.get('creativeBtn').focus();focus=h.document.activeElement;}
    gate.resolve();await pending;
    assert.equal(h.get('modal').open,navigation==='replace');
    assert.equal(h.get('modalTitle').textContent,navigation==='replace'?'Choix plus récent':'Dialogue initial');
    assert.equal(h.document.activeElement,focus);assert.equal(h.get('modalBody').querySelector('.creative-panel'),null);
    assert.equal(h.calls.filter(c=>c.name==='creative-catalog').length,phase==='save'?0:1);
    if(phase==='save'){assert.equal(h.project().name,'Pending name');assert.equal(h.state().dirty,false);}
    assert.deepEqual(h.errors,[]);
    // The obsolete request must release its opening guard for the next click.
    h.get('modal').close();await turn();await h.open();
    assert.equal(h.get('modalTitle').textContent,'Styles');assert.equal(h.get('modal').open,true);
  });
}

test('opening then closing another dialog also invalidates a delayed catalog',{timeout:3000},async()=>{
  const h=await harness(),gate=h.hold('creative-catalog'),pending=h.open();await gate.entered.promise;
  h.navigate('Autre dialogue');h.get('modal').close();await turn();
  const focus=h.document.activeElement;gate.resolve();await pending;
  assert.equal(h.get('modal').open,false);assert.equal(h.document.activeElement,focus);
  assert.equal(h.get('modalBody').querySelector('.creative-panel'),null);assert.deepEqual(h.errors,[]);
});

test('Space on focused Style visuel leaves native activation and focus intact',{timeout:3000},async()=>{
  const h=await harness(),button=h.get('creativeBtn');button.focus();
  const event=h.document.key('Space');
  assert.equal(event.defaultPrevented,false);assert.equal(h.state().playing,false);assert.equal(h.document.activeElement,button);
  // Simulate the native activation allowed by the unprevented key, not browser
  // key synthesis: actual native button activation remains an e2e responsibility.
  await button.onclick();assert.equal(h.get('modalTitle').textContent,'Styles');assert.deepEqual(h.errors,[]);
});

test('Space and arrows ignore interactive controls and their descendants',{timeout:3000},async()=>{
  const h=await harness();
  for(const [tag,attrs] of [['input',{}],['textarea',{}],['select',{}],['button',{}],['a',{href:'https://example.invalid'}],['summary',{}],['div',{contenteditable:'true'}],['div',{role:'button'}],['div',{role:'slider'}]]){
    const control=h.document.createElement(tag);for(const [k,v] of Object.entries(attrs))control.setAttribute(k,v);
    h.document.body.append(control);control.focus();
    const targets=[control];
    if(!['input','textarea','select'].includes(tag)){const child=h.document.createElement('span');control.append(child);targets.push(child);}
    for(const target of targets)for(const code of ['Space','ArrowLeft','ArrowRight']){
      const event=h.document.key(code,target);
      assert.equal(event.defaultPrevented,false,`${tag} ${JSON.stringify(attrs)} ${code}`);
      assert.equal(h.state().playing,false);assert.equal(h.state().t,0);assert.equal(h.document.activeElement,control);
    }
  }
  assert.deepEqual(h.errors,[]);
});

test('transport shortcuts still work on the background and pause inside a dialog',{timeout:3000},async()=>{
  const h=await harness();h.document.body.focus();
  assert.equal(h.document.key('Space').defaultPrevented,true);assert.equal(h.state().playing,true);
  assert.equal(h.document.key('Space').defaultPrevented,true);assert.equal(h.state().playing,false);
  assert.equal(h.document.key('ArrowRight').defaultPrevented,true);assert.equal(h.state().t,1/30);
  assert.equal(h.document.key('ArrowLeft').defaultPrevented,true);assert.equal(h.state().t,0);
  h.navigate('Dialogue');
  for(const code of ['Space','ArrowLeft','ArrowRight'])assert.equal(h.document.key(code,h.document.body).defaultPrevented,false);
  assert.equal(h.state().playing,false);assert.equal(h.state().t,0);assert.deepEqual(h.errors,[]);
});
