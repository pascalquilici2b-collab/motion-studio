'use strict';

// Execute main's actual dispatcher/save and the actual storyboard Store in a VM.
// No app boot, Electron, real writes, account, renderer or subprocess is exposed.
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),vm=require('node:vm');
const core=require('../core.cjs'),Timing=require('../timing.cjs');
const base=path.resolve(__dirname,'..'),mainSource=fs.readFileSync(path.join(base,'main.cjs'),'utf8');
const storeSource=fs.readFileSync(path.join(base,'storyboard.cjs'),'utf8');
const clone=value=>structuredClone(value);
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};}
function section(start,end){const first=mainSource.indexOf(start),last=mainSource.indexOf(end,first);assert.ok(first>=0&&last>first);return mainSource.slice(first,last);}
function proposal(duration=2){return {reformulation:'Montrer un atelier.',direction:'Fond sombre et texte lisible.',audio:'Silence.',scenes:[{title:'Ouverture',description:'Un titre apparaît.',motion:'Apparition progressive.',duration,screenText:'Notre atelier',audio:'Silence.',sourceIds:[]}]};}
function harness(){
 const root=path.resolve('C:/assistant-main-qa'),files=new Map(),events=[],calls=[];
 const disk={existsSync:file=>files.has(file),readFileSync:file=>{if(!files.has(file))throw Error('Missing fixture '+file);return files.get(file);},
  copyFileSync:(from,to)=>files.set(to,files.get(from)),mkdirSync(){},readdirSync:dir=>[...files.keys()].filter(file=>path.dirname(file)===dir).map(file=>path.basename(file)),unlinkSync:file=>files.delete(file)};
 const atomic=(file,value)=>files.set(file,JSON.stringify(value));
 const module={exports:{}};
 vm.runInNewContext(storeSource,{module,exports:module.exports,structuredClone,require(name){
  const allowed={'node:fs':disk,'node:path':path,'node:crypto':crypto,'./core.cjs':{atomic},'./timing.cjs':Timing};
  assert.ok(Object.hasOwn(allowed,name),'Blocked Store import: '+name);return allowed[name];
 }},{filename:'storyboard.cjs',timeout:10000});
 const storyboards=new module.exports.Storyboards(root),project=core.initial();project.brief='Présenter notre atelier';project.revision=7;project.modules=['quality'];
 const hardware={scan:async()=>({profile:{}})},assistant={job:null,active:null,run(...args){calls.push(args);return this.job={state:'running'};},cancel(){this.job={state:'cancelled'};}};
 const connections={settings:{selected:'claude'},ready:async provider=>({provider})};
 const globals={project,root,fs:disk,path,crypto,structuredClone,AbortController,assistant,connections,assistantPreparation:null,documentPageTask:null,hardware,storyboards,intake:null,documents:{get:id=>({id}),list:()=>[],context:ids=>ids.map(id=>({id,name:'brief.txt',text:'Notre identité est orange.'}))},selectedRoute:()=>({required:['quality'],optional:[]}),
  store:{get(){throw Error('No media in fixture');}},validate:core.validate,validateMedia:core.validateMedia,validateDocuments:core.validateDocuments,Timing,atomic,send:event=>events.push(clone(event)),
  catalog:()=>[{id:'quality',name:'Qualité'}],skillCatalog:{root:path.join(root,'skills'),file:s=>path.join(root,s.id,'SKILL.md')},resources:()=>root,
  plan:()=>({}),HardwareProfile:{context:()=>({})},studio:{assistantOptions:data=>({...data,onArtifact:async()=>{throw Error('Unexpected render');}})},
  require(name){assert.equal(name,'./storyboard.cjs');return module.exports;}
 };
 vm.runInNewContext(section('function importBusy(', '\nfunction selectedRoute(')+'\n'+section('function save(', '\nfunction render(')+'\n'+section('async function dispatchAction(', '\nasync function serve(')+'\n;globalThis.qa={action:dispatchAction,save,project:()=>project};',globals,{filename:'main.cjs (isolated dispatcher)',timeout:10000});
 return {root,files,events,calls,hardware,assistant,connections,storyboards,setDocumentPageTask:task=>{globals.documentPageTask=task;},project:()=>clone(globals.qa.project()),action:globals.qa.action,save:globals.qa.save};
}

test('main assistant waits for document page insertion before planning or generation',async()=>{
 const h=harness();let scans=0;h.hardware.scan=async()=>{scans++;return {};};
 h.setDocumentPageTask({job:{state:'running'}});
 for(const name of ['assistant-plan','assistant-run'])await assert.rejects(h.action(name,{revision:7}),/import est en cours/);
 assert.equal(scans,0);assert.equal(h.calls.length,0);
 h.setDocumentPageTask(null);await h.action('assistant-plan',{revision:7});
 assert.equal(scans,1);assert.equal(h.calls.length,1);
});

test('main assistant: stale launch fails before hardware or CLI and selected skills use a detached snapshot',async()=>{
 const h=harness();let scans=0;h.hardware.scan=async()=>{scans++;return {};};
 await assert.rejects(h.action('assistant-run',{revision:6}),/projet a changé/);assert.equal(scans,0);assert.equal(h.calls.length,0);
 await h.action('assistant-run',{revision:7,provider:'codex',mode:'edit'});
 const [snapshot,,skills,save,,options]=h.calls[0];assert.deepEqual(clone(snapshot),h.project());
 assert.deepEqual(clone(skills),[{id:'quality',name:'Qualité',file:path.join(h.root,'quality','SKILL.md')}]);assert.equal(options.provider,'codex');
 snapshot.name='Generated';save(snapshot,7);assert.equal(h.project().revision,8);
 assert.throws(()=>save(snapshot,7),/changé/);assert.equal(h.project().revision,8);
 const file=path.join(h.root,'project.json'),before=h.files.get(file);
 assert.throws(()=>save({...h.project(),scenes:[]},8),/invalide/i);assert.equal(h.files.get(file),before);
});

test('main assistant: project change during hardware preparation prevents CLI launch',async()=>{
 const h=harness(),gate=deferred();h.hardware.scan=()=>gate.promise;
 const pending=h.action('assistant-run',{revision:7});
 h.save({...h.project(),name:'Changed during preparation'},7);gate.resolve({});
 await assert.rejects(pending,/projet a changé/);assert.equal(h.calls.length,0);assert.equal(h.project().revision,8);
});

test('main storyboard: planning forwards medium context and persists only through its callback',async()=>{
 const h=harness(),before=h.project();
 await h.action('assistant-plan',{revision:7,provider:'codex',mode:'html',effort:'high',feedback:'Moins de texte',settings:{seconds:2}});
 const [snapshot,,,,,options]=h.calls[0];assert.equal(options.mode,'storyboard');assert.equal(options.effort,'medium');assert.equal(options.provider,'codex');
 assert.deepEqual(clone(options.planContext),{previous:null,feedback:'Moins de texte',settings:{seconds:2},creationMode:'html'});
 assert.equal(h.storyboards.get(before).draft,null);
 const receipt=await options.onStoryboard(proposal(),snapshot,new AbortController().signal);
 assert.equal(typeof receipt.storyboardId,'string');assert.equal(receipt.storyboardVersion,1);assert.deepEqual(h.project(),before);
 assert.equal(h.files.has(path.join(h.root,'project.json')),false);
});

test('main storyboard: cancelled or stale callbacks cannot persist proposals or mutate the montage',async()=>{
 const h=harness();await h.action('assistant-plan',{revision:7,mode:'html'});const [snapshot,,,,,options]=h.calls[0];
 const controller=new AbortController();controller.abort();await assert.rejects(options.onStoryboard(proposal(),snapshot,controller.signal),/annulée/);
 h.save({...h.project(),name:'Concurrent edit'},7);
 await assert.rejects(options.onStoryboard(proposal(),snapshot,new AbortController().signal),/projet a changé/);
 assert.equal(h.storyboards.get(h.project()).draft,null);assert.equal(h.project().name,'Concurrent edit');
});

test('main storyboard: stale plan version fails before preparation; approved content reaches creation unchanged',async()=>{
 const h=harness(),p=h.project(),draft=h.storyboards.create(proposal(),p,p,{mode:'html',provider:'codex'});
 await assert.rejects(h.action('assistant-run',{storyboardId:draft.id,storyboardVersion:0,revision:7}),/scénario a changé/);
 assert.equal(h.calls.length,0);
 await h.action('assistant-run',{storyboardId:draft.id,storyboardVersion:1,revision:7});
 assert.deepEqual(clone(h.calls[0][5].approvedStoryboard),proposal());assert.equal(h.calls[0][5].provider,'codex');assert.equal(h.calls[0][5].settings.seconds,2);
});

test('main storyboard: plan changed during hardware preparation cannot launch an outdated approved version',async()=>{
 const h=harness(),p=h.project(),draft=h.storyboards.create(proposal(),p,p,{mode:'html'}),gate=deferred();h.hardware.scan=()=>gate.promise;
 const pending=h.action('assistant-run',{storyboardId:draft.id,storyboardVersion:1,revision:7});
 h.storyboards.save({id:draft.id,version:1,revision:7,content:proposal(3)},p);gate.resolve({});
 await assert.rejects(pending,/scénario a changé|modifié|version/i);assert.equal(h.calls.length,0);
});

test('storyboard Store: an accepted minimum-duration scene remains approvable at 24 fps',()=>{
 const h=harness(),p=h.project();p.fps=24;
 const content=proposal();content.scenes.push({...content.scenes[0],title:'Transition',duration:0.1});
 const draft=h.storyboards.create(content,p,p);
 assert.doesNotThrow(()=>h.storyboards.approve({storyboardId:draft.id,storyboardVersion:1,revision:7},p));
});

test('main assistant forwards only the selected reference documents to the model',async()=>{
 const h=harness(),p=h.project();p.documents=['a'.repeat(64)];h.save(p,p.revision);
 await h.action('assistant-plan',{revision:h.project().revision,provider:'codex'});
 assert.deepEqual(clone(h.calls[0][5].documentsContext),[{id:'a'.repeat(64),name:'brief.txt',text:'Notre identité est orange.'}]);
});


test('account readiness is required and a provider can change after storyboard preparation',async()=>{
 const h=harness(),p=h.project(),draft=h.storyboards.create(proposal(),p,p,{provider:'claude',mode:'edit',effort:'high'});
 h.connections.ready=async provider=>{assert.equal(provider,'codex');return {provider};};
 await h.action('assistant-run',{revision:p.revision,storyboardId:draft.id,storyboardVersion:draft.version,provider:'codex'});
 assert.equal(h.calls[0][5].provider,'codex');assert.deepEqual(clone(h.calls[0][5].approvedStoryboard),proposal());assert.deepEqual(h.project(),p);
});

test('disconnected account never starts generation and local selection carries its explicit model',async()=>{
 const h=harness(),p=h.project();h.connections.ready=async()=>{throw Error('Connectez votre compte');};
 await assert.rejects(h.action('assistant-plan',{revision:p.revision,provider:'claude'}),/Connectez/);assert.equal(h.calls.length,0);assert.deepEqual(h.project(),p);
 h.connections.settings.selected='local';h.connections.ready=async provider=>({provider,localConfig:{engine:'ollama',url:'http://127.0.0.1:11434',model:'fixture'}});
 await h.action('assistant-plan',{revision:p.revision});assert.equal(h.calls[0][5].provider,'local');assert.equal(h.calls[0][5].localConfig.model,'fixture');
});
