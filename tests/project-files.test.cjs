'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {initial,sceneFromMedia,validate}=require('../core.cjs');
const {ProjectFiles,prepareProject,boardsFor,cleared,fileName}=require('../projects.cjs');
const {request}=require('../local-worker.cjs');
const {EventEmitter}=require('node:events');
const id='a'.repeat(64),other='b'.repeat(64);
const temp=t=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'motion-project-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:5}));return dir;};
test('clear by role only, including shared IDs, preserving the edit timing and text',()=>{
 const p=initial();p.media=[id];p.contextMedia=[id];p.documents=[other];p.compositionDocuments=[other];
 p.scenes=[{...sceneFromMedia({id,kind:'image'}),title:'Titre',duration:7}];
 p.audio=[{id:'a',sourceId:id,start:0,in:0,duration:1}];
 const layer={id:'title',type:'text',start:0,duration:3,x:0,y:0,size:1,text:'Titre',color:'#ffffff'};
 p.layers=[layer,{...layer,type:'image',id:'logo',sourceId:id}];p.moduleOverrides={brand:false};
 const original=structuredClone(p);
 const media=cleared(p,'media'),references=cleared(p,'context'),both=cleared(p,'all');
 assert.deepEqual(media.contextMedia,[id]);assert.deepEqual(media.documents,[other]);
 assert.deepEqual(references.media,[id]);assert.deepEqual(references.compositionDocuments,[other]);
 assert.equal(references.scenes[0].sourceId,id);assert.equal(references.layers.length,2);
 for(const key of ['media','audio','contextMedia','documents','compositionDocuments'])assert.deepEqual(both[key],[]);
 assert.equal(both.scenes[0].title,'Titre');assert.equal(both.scenes[0].duration,7);
 assert.equal(both.scenes[0].sourceId,undefined);assert.deepEqual(both.layers,[layer]);
 assert.deepEqual(both.moduleOverrides,p.moduleOverrides);assert.deepEqual(p,original);
 assert.throws(()=>cleared(p,'unknown'));
});
test('local save remembers only explicit paths, checks conflicts and roundtrips the matching storyboard',async t=>{
 const root=temp(t),files=new ProjectFiles(),file=path.join(root,'Film.motion');
 const {value,boards}=prepareProject(root,initial());
 const content={reformulation:'Résumé',direction:'Papier',audio:'',scenes:[{title:'Plan',description:'Papier',motion:'Pliage',duration:4,screenText:'',audio:'',sourceIds:[]}]};
 boards.create(content,value,value,{provider:'local'});
 const check=()=>{},ask=async()=>({filePath:file}),unexpected=()=>assert.fail('unexpected dialog');
 assert.equal(await files.write(value,boards,async()=>({canceled:true}),false,check),null);
 assert.equal(await files.write(value,boards,ask,false,check),'Film.motion');
 const copy=prepareProject(root,JSON.parse(fs.readFileSync(file)));
 assert.notEqual(copy.value.studioId,value.studioId);
 assert.deepEqual(boardsFor(root,copy.value).get(copy.value).draft.content,content);
 assert.equal(boardsFor(root,initial()).get(initial()).draft,null);
 value.name='Autre';await files.write(value,boards,unexpected,false,check);
 const reloaded=JSON.parse(fs.readFileSync(file));assert.equal(reloaded.name,'Autre');assert.equal(reloaded.savedScenario.stale,true);assert.equal(prepareProject(root,reloaded).boards.items[0].fingerprint,'stale');
 fs.writeFileSync(file,'external');await assert.rejects(files.write(value,boards,unexpected,false,check),/Enregistrer sous/);
 await assert.rejects(files.write(value,boards,ask,true,()=>{throw Error('conflict')}),/conflict/);
 assert.equal(fs.readFileSync(file,'utf8'),'external');
 assert.throws(()=>validate({}));assert.equal(fileName('CON'),'Projet.motion');
});
test('local assistant child crash, cancellation and late packets settle once without ending the host',async()=>{
 for(const mode of ['exit','error','cancel','done']){
  const child=new EventEmitter(),ctrl=new AbortController();let kills=0;
  child.postMessage=data=>assert.deepEqual(data,{context:'test'});child.kill=()=>{kills++};
  const job=request({signal:ctrl.signal,context:'test'},()=>child);
  if(mode==='cancel')ctrl.abort();else if(mode==='done')child.emit('message',{result:{ok:true}});else child.emit(mode,9);
  child.emit('message',{result:{late:true}});child.emit('exit',0);
  if(mode==='done')assert.deepEqual(await job,{ok:true});else await assert.rejects(job,/local/);
  assert.equal(kills,1);
 }
});
